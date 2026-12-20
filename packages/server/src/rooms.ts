// Game rooms over WebSocket.
//
// The server is the only source of truth. Every action is a message the server
// checks against the sender's role, applies, and then sends on: each client gets
// its own view, so players never receive unexplored cells, hidden tokens, traps,
// chest contents or DM notes. Dice are rolled here with the platform's CSPRNG.

import { WebSocket, WebSocketServer } from "ws";
import type { IncomingMessage } from "node:http";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  advance, availableEdges, buildSheet, cellsApart, createCharacter, cryptoRng, generateMap, itemDef, resolve as resolveRule, roll, rollCheck, rollLoot, rollNamed, startQuest, testFlags, visibleCells,
  type Character, type Chest, type LoreEntry, type MapDoc, type MapObject, type Npc, type NpcTopic, type QuestLine, type Ruleset, type Token, type World,
} from "@tta/engine";
import { dmPrompt, type Llm } from "./adapters/llm.ts";
import type { Line } from "./adapters/ollama.ts";
import type { Frame, Parley, Session } from "./adapters/parley.ts";
import type { Assets } from "./assets.ts";
import { heroSubject } from "./campaign/folder.ts";
import { slug, type Library } from "./campaign/library.ts";
import { makeSave, type SaveFile } from "./campaign/saves.ts";
import { newId, type Store } from "./db.ts";
import type { Jobs } from "./jobs.ts";
import { persona, spoken, worldBrief, type NpcService } from "./npcs.ts";
import { Play, checkOpen, type FightState, type PlayCtx } from "./play.ts";
import type { Resources } from "./resources.ts";
import { Triggers } from "./triggers.ts";
import { isBreeze } from "./voices.ts";

export interface Member { id: string; name: string; role: "dm" | "player" | "spectator"; color: string; online: boolean; lastSeen: number }
export interface LogEntry {
  id: string; at: number;
  type: "roll" | "resolution" | "chat" | "loot" | "npc" | "narration" | "system" | "quest" | "dm";
  by: string; text: string; data?: unknown; private?: boolean; to?: string[]; audio?: { url: string; duration: number }[];
}
export interface RoomDoc {
  id: string;
  worldId: string;
  name: string;
  mode: "party" | "solo-dm" | "solo-player";
  dmKey: string;
  pin: string;
  mapId?: string;
  members: Member[];
  log: LogEntry[];
  initiative: { entries: { id: string; name: string; value: number; tokenId?: string }[]; turn: number; round: number };
  npcChats: Record<string, number>;
  /** Which Parley those chats are in. */
  chatsAt?: string;
  activeNpcId?: string;
  scene: string;
  vision: number;
  /** The fight going on, if any: the server runs the monsters. */
  fight?: FightState;
  /** Times the party has lost each scene's fight. */
  losses?: Record<string, number>;
  /** Everybody is still getting their hero ready: the story hasn't begun. */
  lobby?: boolean;
  /** Came back from a save: its players sit down again by name. */
  restored?: boolean;
  created: number;
  updated: number;
}

interface Client { ws: WebSocket; roomId: string; memberId: string; role: Member["role"]; alive: boolean }
type Msg = { t: string; [k: string]: unknown };

const COLORS = ["#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231", "#911eb4", "#46f0f0", "#f032e6", "#bcf60c", "#fabebe", "#008080", "#e6beff"];
const LOG_MAX = 400;

class Problem extends Error {}

export class Hub {
  private wss: WebSocketServer;
  private clients = new Set<Client>();
  private maps = new Map<string, MapDoc>();
  private mapSave = new Map<string, NodeJS.Timeout>();
  private roomSave = new Map<string, NodeJS.Timeout>();
  private rooms = new Map<string, RoomDoc>();
  private talks = new Map<string, Session>();
  private talkChain = new Map<string, Promise<void>>();
  private audioDir: string;
  readonly play: Play;
  readonly triggers: Triggers;
  private store: Store; private parley: Parley; private llm: Llm; private npcs: NpcService; private resources: Resources; private jobs: Jobs; private assets: Assets; private library: Library;

  constructor(store: Store, parley: Parley, llm: Llm, npcs: NpcService, resources: Resources, jobs: Jobs, assets: Assets, library: Library, dataDir: string) {
    this.assets = assets; this.library = library;
    this.store = store; this.parley = parley; this.llm = llm; this.npcs = npcs; this.resources = resources; this.jobs = jobs;
    this.play = new Play(this, store, dataDir);
    this.triggers = new Triggers(this, store);
    this.audioDir = join(dataDir, "audio");
    mkdirSync(this.audioDir, { recursive: true });
    this.sweepAudio();
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
    this.wss.on("connection", (ws: WebSocket) => this.connect(ws));
    setInterval(() => {
      for (const c of this.clients) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        try { c.ws.ping(); } catch { /* closing */ }
      }
      if (this.paintsAlone() && this.jobs.pending().length) void this.paintNow();
      else void this.restForge();
    }, 20_000);
    resources.onChange((s) => this.broadcastAll({ t: "resources", state: s }));
    jobs.onChange((list) => {
      this.broadcastAll({ t: "jobs", jobs: list }, (c) => c.role === "dm");
      for (const r of this.rooms.values()) if (r.members.some((m) => m.online)) this.broadcastRoom(r, { t: "painting", painting: this.painting(r, list) });
    });
    jobs.onApplied = (worldId, what) => {
      if (what.charId) for (const r of this.rooms.values()) if (r.worldId === worldId) this.play.refresh(r);
      if (what.npcId || what.monster) this.repaint(worldId);
      this.worldChanged(worldId, what.npcId ? ["npcs"] : ["world"]);
    };
  }

  /** Where each hero's newest picture has got to. */
  private painting(r: RoomDoc, list = this.jobs.list()): Record<string, { status: string; error?: string }> {
    return Object.fromEntries(list.filter((j) => j.worldId === r.worldId && j.input.charId && j.status !== "cancelled").map((j) => [j.input.charId!, { status: j.status, error: j.error }]));
  }

  upgrade(req: IncomingMessage, socket: import("node:stream").Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit("connection", ws, req));
  }

  audioPath(file: string): string | null {
    if (!/^[\w.-]+\.wav$/.test(file)) return null;
    const p = join(this.audioDir, file);
    return existsSync(p) ? p : null;
  }

  // ---------------------------------------------------------------- rooms

  createRoom(o: { worldId: string; name?: string; mode?: RoomDoc["mode"]; pin?: string; mapId?: string }): RoomDoc {
    const world = this.store.get<World>("world", o.worldId);
    if (!world) throw new Problem("no such world");
    let code = "";
    do code = Array.from({ length: 5 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[cryptoRng().int(0, 31)]).join("");
    while (this.store.get("room", code));
    const maps = this.store.list<MapDoc>("map", world.id);
    const room: RoomDoc = {
      id: code, worldId: world.id, name: o.name || `${world.name} session`, mode: o.mode ?? "party",
      dmKey: newId("dm"), pin: o.pin ?? "", mapId: o.mapId ?? maps[0]?.id, members: [], log: [],
      initiative: { entries: [], turn: 0, round: 1 }, npcChats: {}, scene: "", vision: 8, created: Date.now(), updated: 0,
    };
    const rs = this.store.get<Ruleset>("ruleset", world.rulesetId);
    if (rs?.classes?.length && !this.store.list<QuestLine>("quest", world.id).some((q) => q.state.status === "active")) room.lobby = true;
    this.store.put("room", room);
    this.rooms.set(code, room);
    return room;
  }

  /** A table as it was saved. Everyone's seat waits for them under their name. */
  restoreRoom(world: World, was: Omit<SaveFile["room"], "id"> & { id?: string }): RoomDoc {
    const room = this.createRoom({ worldId: world.id, name: String(was.name || world.name).slice(0, 80), mode: was.mode, pin: was.pin, mapId: was.mapId });
    Object.assign(room, {
      members: was.members.slice(0, 40).map((m) => ({ ...m, online: false })), log: was.log.slice(-LOG_MAX), scene: String(was.scene ?? ""), vision: Number(was.vision) || 8,
      ...(was.initiative?.entries ? { initiative: was.initiative } : {}), npcChats: was.npcChats ?? {}, chatsAt: was.chatsAt, fight: was.fight, losses: was.losses, lobby: was.lobby || undefined, restored: true,
    });
    this.addLog(room, { type: "system", by: "", text: "The saved game is back on the table, just as you left it." });
    this.store.put("room", room);
    return room;
  }

  /** Writes the campaign as it stands to a file beside its package. */
  saveGame(r: RoomDoc, label: string): string {
    const world = this.store.get<World>("world", r.worldId);
    if (!world) throw new Problem("no such world");
    for (const id of [...this.mapSave.keys()]) this.flushMap(id);
    const q = this.store.list<QuestLine>("quest", world.id).find((x) => x.state.status === "active");
    const name = label.trim().slice(0, 60) || q?.nodes.find((n) => q.state.current.includes(n.id))?.title || "Saved game";
    const key = world.campaign?.key || slug(world.name) || "world";
    const file = this.library.writeSave(key, name, makeSave(this.store, this.assets, r, name));
    this.addLog(r, { type: "system", by: "", text: `Saved as "${name}". You can pick it up again from the start page.` });
    return file;
  }

  room(code: string): RoomDoc | undefined {
    const c = code.toUpperCase();
    let r = this.rooms.get(c);
    if (!r) {
      r = this.store.get<RoomDoc>("room", c);
      if (r) {
        // nobody is connected to a room we're only now loading
        for (const m of r.members) m.online = false;
        this.rooms.set(c, r);
      }
    }
    return r;
  }

  listRooms(): RoomDoc[] {
    return this.store.list<RoomDoc>("room").map((r) => this.rooms.get(r.id) ?? { ...r, members: r.members.map((m) => ({ ...m, online: false })) });
  }

  deleteRoom(code: string): void {
    for (const c of [...this.clients]) if (c.roomId === code) c.ws.close(4000, "room closed");
    for (const [k, s] of this.talks) if (k.startsWith(`${code}/`)) { s.close(); this.talks.delete(k); }
    clearTimeout(this.roomSave.get(code));
    this.roomSave.delete(code);
    this.rooms.delete(code);
    this.store.delete("room", code);
  }

  saveRoom(r: RoomDoc): void {
    clearTimeout(this.roomSave.get(r.id));
    this.roomSave.set(r.id, setTimeout(() => {
      this.roomSave.delete(r.id);
      if (this.rooms.get(r.id) === r) this.store.put("room", r); // not if it was deleted meanwhile
    }, 800));
  }

  // ---------------------------------------------------------------- maps

  getMap(id: string | undefined): MapDoc | undefined {
    if (!id) return undefined;
    let m = this.maps.get(id);
    if (!m) { m = this.store.get<MapDoc>("map", id); if (m) this.maps.set(id, m); }
    return m;
  }

  /** Every map of a world, as it is right now. */
  mapsOf(worldId: string): MapDoc[] { return this.store.list<MapDoc>("map", worldId).map((m) => this.getMap(m.id)!); }
  /** People and creatures already on a map get their newest picture. */
  repaint(worldId: string): void {
    const art = this.store.get<World>("world", worldId)?.art?.monsters ?? {}, npcs = new Map(this.store.list<Npc>("npc", worldId).map((n) => [n.id, n.token]));
    for (const m of this.mapsOf(worldId)) {
      let changed = false;
      for (const t of m.tokens) {
        const now = t.monster ? art[t.monster]?.token : t.npcId && !t.charId ? npcs.get(t.npcId) : undefined;
        if (now && now !== t.image) { t.image = now; changed = true; }
      }
      if (!changed) continue;
      this.saveMap(m);
      for (const r of this.rooms.values()) if (r.mapId === m.id) this.sendMapToRoom(r);
    }
  }
  /** Tables with somebody at them. */
  openRooms(): RoomDoc[] { return [...this.rooms.values()].filter((r) => r.members.some((m) => m.online)); }

  saveMap(m: MapDoc): void {
    clearTimeout(this.mapSave.get(m.id));
    this.mapSave.set(m.id, setTimeout(() => { this.store.put("map", m); this.mapSave.delete(m.id); }, 1500));
  }

  /** The workshop changed a map: drop our copy and resend it. */
  mapChanged(id: string, deleted = false): void {
    clearTimeout(this.mapSave.get(id));
    this.maps.delete(id);
    for (const r of this.rooms.values()) {
      if (r.mapId !== id) continue;
      if (deleted) r.mapId = undefined;
      this.sendMapToRoom(r);
    }
  }

  /** Flushes pending map edits so REST reads see them. */
  flushMap(id: string): void {
    const t = this.mapSave.get(id);
    const m = this.maps.get(id);
    if (t && m) { clearTimeout(t); this.mapSave.delete(id); this.store.put("map", m); }
  }

  flushAll(): void {
    this.play.flush();
    for (const id of [...this.mapSave.keys()]) this.flushMap(id);
    for (const [id, t] of this.roomSave) { clearTimeout(t); const r = this.rooms.get(id); if (r) this.store.put("room", r); }
  }

  /** A party file was read in from the workshop. */
  partyChanged(worldId: string): void { for (const r of this.rooms.values()) if (r.worldId === worldId && !r.fight) this.play.refresh(r); }

  /** The workshop changed a world's documents: resend them to its rooms. */
  worldChanged(worldId: string, parts: ("world" | "lore" | "npcs" | "quests" | "ruleset")[]): void {
    const talking = parts.includes("world") ? [...this.talks].filter(([k, s]) => s.open && this.rooms.get(k.split("/")[0]!)?.worldId === worldId) : [];
    if (talking.length) { const w = this.store.get<World>("world", worldId), news = w && this.play.campNews(w); if (news) for (const [, s] of talking) s.context("tta.camp", news); }
    for (const c of this.clients) {
      const r = this.rooms.get(c.roomId);
      if (!r || r.worldId !== worldId) continue;
      this.send(c, { t: "world", ...this.worldPayload(r, c, parts) });
    }
    for (const r of this.openRooms()) if (r.worldId === worldId) this.triggers.stir(r);
  }

  // ---------------------------------------------------------------- connections

  private connect(ws: WebSocket): void {
    let client: Client | null = null;
    ws.on("pong", () => { if (client) client.alive = true; });
    ws.on("message", (raw) => {
      let m: Msg;
      try { m = JSON.parse(String(raw)) as Msg; } catch { return; }
      if (!m || typeof m.t !== "string") return;
      if (m.t === "ping") { ws.send(JSON.stringify({ t: "pong", at: m.at })); return; }
      try {
        if (!client) {
          if (m.t !== "hello") throw new Problem("say hello first");
          client = this.hello(ws, m);
          return;
        }
        client.alive = true;
        void this.handle(client, m).catch((e) => this.send(client!, { t: "error", ref: m.t, text: (e as Error).message }));
      } catch (e) {
        ws.send(JSON.stringify({ t: "error", ref: m.t, text: (e as Error).message }));
        if (!client) ws.close(4001, "hello refused");
      }
    });
    ws.on("close", () => {
      if (!client) return;
      this.clients.delete(client);
      const r = this.rooms.get(client.roomId);
      if (r) {
        const mem = r.members.find((x) => x.id === client!.memberId);
        if (mem && ![...this.clients].some((c) => c.memberId === mem.id)) { mem.online = false; mem.lastSeen = Date.now(); }
        this.broadcastRoom(r, { t: "members", members: r.members });
        this.saveRoom(r);
      }
    });
  }

  private hello(ws: WebSocket, m: Msg): Client {
    const r = this.room(String(m.room ?? ""));
    if (!r) throw new Problem("There is no room with that code");
    const name = String(m.name ?? "").trim().slice(0, 40) || "Adventurer";
    const isDm = typeof m.dmKey === "string" && m.dmKey === r.dmKey;
    if (!isDm && r.pin && String(m.pin ?? "") !== r.pin) throw new Problem("Wrong room PIN");
    let mem = typeof m.memberId === "string" ? r.members.find((x) => x.id === m.memberId) : undefined;
    if (!mem && r.restored && !m.spectator) mem = r.members.find((x) => !x.online && x.role !== "spectator" && x.name.toLowerCase() === name.toLowerCase());
    if (mem) {
      mem.name = name;
      if (isDm) mem.role = "dm";
      else if (mem.role === "dm") mem.role = "player"; // a DM seat needs the key
    } else {
      mem = {
        id: newId("mb"), name, role: isDm ? "dm" : m.spectator ? "spectator" : "player",
        color: COLORS[r.members.length % COLORS.length]!, online: true, lastSeen: Date.now(),
      };
      r.members.push(mem);
    }
    mem.online = true;
    mem.lastSeen = Date.now();
    const c: Client = { ws, roomId: r.id, memberId: mem.id, role: mem.role, alive: true };
    this.clients.add(c);
    const world = this.store.get<World>("world", r.worldId)!;
    this.send(c, {
      t: "welcome",
      you: mem,
      room: this.roomPayload(r, c),
      ...this.worldPayload(r, c, ["world", "ruleset", "lore", "npcs", "quests"]),
      map: this.viewMap(this.getMap(r.mapId), c),
      maps: this.store.list<MapDoc>("map", world.id).map((x) => ({ id: x.id, name: x.name, kind: x.kind })),
      log: this.visibleLog(r, c),
      party: this.play.characters(world.id),
      resources: this.resources.state,
      jobs: c.role === "dm" ? this.jobs.list() : [],
      painting: this.painting(r),
    });
    this.broadcastRoom(r, { t: "members", members: r.members });
    this.saveRoom(r);
    this.play.resume(r, mem);
    this.triggers.stir(r);
    return c;
  }

  private roomPayload(r: RoomDoc, c: Client) {
    return {
      id: r.id, name: r.name, mode: r.mode, worldId: r.worldId, mapId: r.mapId, members: r.members, initiative: r.initiative,
      fight: r.fight ? { title: r.fight.title, turn: r.fight.turn } : null, lead: this.leads(r, c), lobby: !!r.lobby, safe: this.play.safe(this.store.get<World>("world", r.worldId)!),
      clocks: this.triggers.clocks(this.store.get<World>("world", r.worldId)), retry: this.triggers.retries(r, this.store.get<World>("world", r.worldId)),
      scene: r.scene, activeNpcId: r.activeNpcId, vision: r.vision, pin: c.role === "dm" ? r.pin : undefined, dmKey: c.role === "dm" ? r.dmKey : undefined,
    };
  }

  private worldPayload(r: RoomDoc, c: Client, parts: string[]) {
    const out: Record<string, unknown> = {};
    const dm = c.role === "dm";
    const world = this.store.get<World>("world", r.worldId);
    if (!world) return out;
    if (parts.includes("world")) out.world = dm ? world : { ...world, flags: [], seed: "", triggers: undefined, story: undefined };
    if (parts.includes("ruleset")) out.ruleset = this.store.get<Ruleset>("ruleset", world.rulesetId);
    if (parts.includes("lore")) out.lore = this.store.list<LoreEntry>("lore", world.id).filter((l) => dm || l.visibility === "public");
    if (parts.includes("npcs")) {
      const npcs = this.store.list<Npc>("npc", world.id);
      const here = new Set(this.hereNow(world));
      out.npcs = (dm ? npcs : npcs.filter((n) => n.known || r.activeNpcId === n.id)).map((n) => ({ ...(dm ? n : publicNpc(n)), ...this.standing(world, n), here: here.has(n.id) }));
    }
    if (parts.includes("quests")) {
      const qs = this.store.list<QuestLine>("quest", world.id);
      out.quests = dm ? qs : qs.filter((q) => q.state.status !== "draft" || this.leads(r, c)).map((q) => publicQuest(q, world.flags));
      out.safe = this.play.safe(world);
    }
    return out;
  }

  private send(c: Client, m: unknown): void {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(m));
  }
  broadcastRoom(r: RoomDoc, m: unknown, filter: (c: Client) => boolean = () => true): void {
    for (const c of this.clients) if (c.roomId === r.id && filter(c)) this.send(c, m);
  }
  sendTo(r: RoomDoc, memberId: string, m: unknown): void { this.broadcastRoom(r, m, (c) => c.memberId === memberId); }
  private broadcastAll(m: unknown, filter: (c: Client) => boolean = () => true): void {
    for (const c of this.clients) if (filter(c)) this.send(c, m);
  }
  sendMapToRoom(r: RoomDoc): void {
    this.triggers.stir(r);
    const m = this.getMap(r.mapId);
    for (const c of this.clients) if (c.roomId === r.id) this.send(c, { t: "map", map: this.viewMap(m, c) });
  }

  addLog(r: RoomDoc, e: Omit<LogEntry, "id" | "at">): LogEntry {
    const entry: LogEntry = { ...e, id: newId("lg"), at: Date.now() };
    r.log.push(entry);
    if (r.log.length > LOG_MAX) r.log.splice(0, r.log.length - LOG_MAX);
    for (const c of this.clients) if (c.roomId === r.id && this.canSee(entry, c)) this.send(c, { t: "log", entry });
    this.saveRoom(r);
    return entry;
  }
  private canSee(e: LogEntry, c: Client): boolean {
    if (!e.private) return true;
    return c.role === "dm" || (e.to ?? []).includes(c.memberId);
  }
  private visibleLog(r: RoomDoc, c: Client): LogEntry[] { return r.log.filter((e) => this.canSee(e, c)).slice(-200); }

  // ---------------------------------------------------------------- views

  /** What one client may see of a map. */
  viewMap(m: MapDoc | undefined, c: Client): MapDoc | null {
    if (!m) return null;
    if (c.role === "dm") return m;
    const fog = m.fog.enabled;
    const seen = (x: number, y: number) => !fog || m.fog.revealed[y * m.width + x] === 1;
    return {
      ...m,
      cells: fog ? m.cells.map((v, i) => (m.fog.revealed[i] ? v : 0)) : m.cells,
      objects: m.objects.filter((o) => !o.hidden && o.type !== "trap" && seen(o.x, o.y)).map((o) => publicObject(o)),
      tokens: m.tokens.filter((t) => t.owner === c.memberId || (!t.hidden && seen(t.x, t.y))).map((t) => ({ ...t, stats: t.owner === c.memberId ? t.stats : undefined, group: undefined, watch: undefined, home: undefined, calm: undefined })),
      rooms: m.rooms.filter((rm) => {
        if (rm.drawn) return false; // a DM's own marks would give things away
        if (!fog) return true;
        for (let y = rm.y; y < rm.y + rm.h; y++) for (let x = rm.x; x < rm.x + rm.w; x++) if (seen(x, y)) return true;
        return false;
      }),
      notes: "",
      params: undefined,
      seed: "",
    };
  }

  // ---------------------------------------------------------------- messages

  private async handle(c: Client, m: Msg): Promise<void> {
    const r = this.room(c.roomId);
    if (!r) throw new Problem("the room is gone");
    const world = this.store.get<World>("world", r.worldId)!;
    const rs = this.store.get<Ruleset>("ruleset", world.rulesetId);
    const me = r.members.find((x) => x.id === c.memberId)!;
    const dm = c.role === "dm";
    // without a DM at the table the players move the story along themselves
    const lead = this.leads(r, c);
    const needDm = () => { if (!dm) throw new Problem("Only the DM can do that"); };
    const ctx: PlayCtx | null = rs ? { r, me, dm, world, rs } : null;
    const map = this.getMap(r.mapId);
    const needMap = () => { if (!map) throw new Problem("No map is on the table"); return map; };
    const str = (k: string, max = 2000) => String(m[k] ?? "").slice(0, max);

    if (ctx && await this.play.handle(ctx, m)) return;

    switch (m.t) {
      case "chat": {
        const text = str("text", 1000).trim();
        if (text) this.addLog(r, { type: "chat", by: me.name, text, data: { color: me.color } });
        return;
      }
      case "roll": {
        const notation = str("notation", 200).trim();
        const res = roll(notation, { rng: cryptoRng() });
        const hidden = m.visibility === "dm";
        this.addLog(r, { type: "roll", by: me.name, text: str("label", 100) || notation, data: { result: res, color: me.color }, private: hidden, to: [me.id] });
        return;
      }
      case "resolve": {
        if (!rs) throw new Problem("the world has no rule set");
        const def = rs.resolutions.find((x) => x.key === m.key);
        if (!def) throw new Problem(`the rule set has no "${String(m.key)}" resolution`);
        const out = resolveRule(def, (m.input ?? {}) as Record<string, unknown>, cryptoRng());
        this.addLog(r, {
          type: "resolution", by: me.name, text: `${str("label", 100) || def.name}: ${out.summary}`,
          data: { kind: def.kind, steps: out.steps, outcome: out.outcome, color: me.color }, private: m.visibility === "dm", to: [me.id],
        });
        return;
      }
      case "map.select": {
        if (!lead) needDm();
        if (r.fight) throw new Problem("Finish the fight first");
        const id = str("mapId", 100);
        const target = this.getMap(id);
        if (!target || target.worldId !== r.worldId) throw new Problem("no such map in this world");
        const moved = r.mapId !== id;
        r.mapId = id;
        r.initiative = { entries: [], turn: 0, round: 1 };
        this.saveRoom(r);
        this.broadcastRoom(r, { t: "room", room: { mapId: id, initiative: r.initiative } });
        if (rs) this.play.placeParty(r, target, world, rs); else this.sendMapToRoom(r);
        this.addLog(r, { type: "system", by: "", text: `The table moves to ${target.name}.` });
        if (rs && moved) this.play.road(r, rs, world, { moved });
        return;
      }
      case "map.generate": {
        needDm();
        const kind = str("kind", 20) as MapDoc["kind"];
        const gen = generateMap(kind, { grid: this.store.get<Ruleset>("ruleset", world.rulesetId)?.grid.type, seed: str("seed", 60) || `${world.seed}/${Date.now()}`, name: str("name", 80) || undefined, worldId: world.id, width: Number(m.width) || undefined, height: Number(m.height) || undefined });
        gen.id = newId("mp");
        this.store.put("map", gen);
        r.mapId = gen.id;
        this.saveRoom(r);
        this.broadcastRoom(r, { t: "maps", maps: this.store.list<MapDoc>("map", world.id).map((x) => ({ id: x.id, name: x.name, kind: x.kind })) });
        this.broadcastRoom(r, { t: "room", room: { mapId: gen.id } });
        this.sendMapToRoom(r);
        if (rs) this.play.road(r, rs, world, { moved: true });
        return;
      }
      case "map.paint": {
        needDm();
        const mp = needMap();
        const changes = Array.isArray(m.changes) ? (m.changes as [number, number][]).slice(0, 20000) : [];
        for (const [i, code] of changes) if (i >= 0 && i < mp.cells.length && mp.terrain.some((t) => t.code === code)) mp.cells[i] = code;
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "map.object": {
        needDm();
        const mp = needMap();
        const o = m.object as MapObject;
        if (!o || typeof o.x !== "number") throw new Problem("bad object");
        o.id ||= newId("ob");
        o.props ??= {};
        if (o.type === "chest" && !o.props.seed) o.props.seed = `${world.seed}/${o.id}`;
        const i = mp.objects.findIndex((x) => x.id === o.id);
        if (i >= 0) mp.objects[i] = o; else mp.objects.push(o);
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "map.object.remove": {
        needDm();
        const mp = needMap();
        mp.objects = mp.objects.filter((o) => o.id !== m.id);
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "map.token": {
        const mp = needMap();
        const t = m.token as Token;
        if (!t || typeof t.x !== "number") throw new Problem("bad token");
        const existing = mp.tokens.find((x) => x.id === t.id);
        if (!dm) {
          if (existing && existing.owner !== me.id) throw new Problem("That is not your token");
          t.owner = me.id;
          t.kind = "pc";
          t.hidden = false;
        }
        t.id ||= newId("tk");
        t.size ||= 1;
        if (existing) Object.assign(existing, t); else mp.tokens.push(t);
        if (t.kind === "pc") this.revealAround(mp, t);
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "map.token.move": {
        const mp = needMap();
        const t = mp.tokens.find((x) => x.id === m.id);
        if (!t) throw new Problem("no such token");
        if (!dm && t.charId) { await this.play.handle(ctx!, { t: "pc.move", charId: t.charId, x: m.x, y: m.y }); return; }
        if (!dm && t.owner !== me.id) throw new Problem("That is not your token");
        const x = Math.round(Number(m.x)), y = Math.round(Number(m.y));
        if (!(x >= 0 && y >= 0 && x < mp.width && y < mp.height)) throw new Problem("off the map");
        if (!dm) {
          const terr = mp.terrain.find((tt) => tt.code === mp.cells[y * mp.width + x]);
          if (terr?.blocksMove) throw new Problem(`You can't move into ${terr.name.toLowerCase()}`);
          const door = mp.objects.find((o) => o.type === "door" && o.x === x && o.y === y);
          if (door && !door.props.open) throw new Problem("The door is closed");
          if (mp.fog.enabled && !mp.fog.revealed[y * mp.width + x]) throw new Problem("You can't see there yet");
        }
        t.x = x; t.y = y;
        const revealed = t.kind === "pc" && this.revealAround(mp, t);
        this.saveMap(mp);
        if (revealed) this.sendMapToRoom(r);
        else for (const cl of this.clients) if (cl.roomId === r.id) {
          const v = this.viewMap(mp, cl)!;
          const vt = v.tokens.find((x2) => x2.id === t.id);
          this.send(cl, vt ? { t: "token", token: vt } : { t: "token.gone", id: t.id });
        }
        return;
      }
      case "map.token.remove": {
        const mp = needMap();
        const t = mp.tokens.find((x) => x.id === m.id);
        if (!t) return;
        if (!dm && t.owner !== me.id) throw new Problem("That is not your token");
        mp.tokens = mp.tokens.filter((x) => x.id !== t.id);
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "map.fog": {
        needDm();
        const mp = needMap();
        if (typeof m.enabled === "boolean") mp.fog.enabled = m.enabled;
        if (m.all === true || m.all === false) mp.fog.revealed = mp.fog.revealed.map(() => (m.all ? 1 : 0));
        if (Array.isArray(m.cells)) for (const i of m.cells as number[]) if (i >= 0 && i < mp.fog.revealed.length) mp.fog.revealed[i] = m.reveal === false ? 0 : 1;
        if (typeof m.vision === "number") r.vision = Math.max(1, Math.min(40, m.vision));
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "door.toggle": {
        const mp = needMap();
        const d = mp.objects.find((o) => o.id === m.id && o.type === "door");
        if (!d) throw new Problem("no such door");
        if (!dm) {
          if (r.fight && r.fight.turn && !this.play.nearby(ctx!, d)) throw new Problem("Move next to the door first");
          this.needAdjacent(mp, me.id, d, ctx);
          if (d.props.locked) { this.addLog(r, { type: "system", by: "", text: `${me.name} tries the door: it's locked.` }); return; }
        }
        d.props.open = !d.props.open;
        for (const t of mp.tokens) if (t.kind === "pc") this.revealAround(mp, t);
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "chest.open":
      case "chest.unlock":
      case "chest.reroll":
      case "chest.reset": {
        const mp = needMap();
        const o = mp.objects.find((x) => x.id === m.id && x.type === "chest");
        if (!o) throw new Problem("no such chest");
        const chest = o.props as unknown as Chest;
        if (m.t === "chest.reroll" || m.t === "chest.reset") {
          needDm();
          chest.rerolls = (chest.rerolls ?? 0) + (m.t === "chest.reroll" ? 1 : 0);
          chest.opened = false;
          chest.contents = undefined;
          if (m.t === "chest.reroll") {
            chest.contents = rollLoot(rs!, chest.lootTable || "chest-common", `${chest.seed}#${chest.rerolls}`);
            this.addLog(r, { type: "loot", by: "DM", text: `New contents for ${o.name ?? "the chest"}: ${lootText(chest.contents)}`, private: true, data: chest.contents });
          }
          this.saveMap(mp);
          this.sendMapToRoom(r);
          return;
        }
        if (!dm) this.needAdjacent(mp, me.id, o, ctx);
        if (r.fight) throw new Problem("Not in the middle of a fight");
        const who = ctx ? this.play.nearby(ctx, o) ?? (dm ? this.play.carrier(world.id) : undefined) : undefined;
        if (m.t === "chest.unlock") {
          const def = rs?.resolutions.find((x) => x.kind === "d20-check" || x.kind === "band-check" || x.kind === "d100-under");
          const mod = Number(m.modifier) || 0;
          let ok = true, text = "";
          const skill = rs?.skills.find((x) => /sleight|tech|nimble|trick/i.test(`${x.key} ${x.name}`))?.key;
          if (who && rs && (skill || rs.style === "narrative")) {
            const sheet = buildSheet(rs, who);
            const out = rollCheck(rs, sheet, skill ?? (rs.abilities.find((x) => x.key === "wits") ?? rs.abilities[0]!).key, rs.style === "rpg" ? chest.lockDc ?? 12 : 8, who.effects);
            ok = out.success;
            this.addLog(r, { type: "resolution", by: who.name, text: `${who.name} works at the lock: ${out.text}`, data: { kind: out.kind, steps: out.steps, tone: ok ? "good" : "bad" } });
            if (ok) chest.locked = false;
            this.addLog(r, { type: "system", by: "", text: ok ? "It clicks open." : "It holds. You can try again." });
            this.saveMap(mp);
            this.sendMapToRoom(r);
            return;
          }
          if (def) {
            const out = resolveRule(def, { modifier: mod, dc: chest.lockDc ?? 12, skill: mod, label: "Pick the lock" }, cryptoRng());
            ok = !!(out.outcome.success ?? (out.outcome.tone === "success" || out.outcome.tone === "crit"));
            text = out.summary;
          }
          if (ok) chest.locked = false;
          this.addLog(r, { type: "roll", by: me.name, text: `Picks the lock of ${o.name ?? "the chest"}: ${text} ${ok ? "- it clicks open." : "- it holds."}` });
          this.saveMap(mp);
          this.sendMapToRoom(r);
          return;
        }
        if (chest.opened) throw new Problem("It's already open and empty");
        if (chest.locked && !dm) throw new Problem(`It's locked${chest.lockDc ? ` (DC ${chest.lockDc})` : ""}. Pick the lock first.`);
        if (chest.trapped) {
          chest.trapped = false;
          if (who && rs) this.addLog(r, { type: "system", by: "", text: `A needle springs from the lock! ${this.play.harm(r, rs, who, rs.style === "rpg" ? "1d6[poison]" : "1[poison]")}`, data: { tone: "bad" } });
          else { const dmg = roll("2d6[poison]", { rng: cryptoRng() }); this.addLog(r, { type: "system", by: "", text: `A needle springs from the lock! ${me.name} takes ${dmg.total} poison damage (${dmg.text}).` }); }
        }
        const table = rs?.lootTables.some((t) => t.key === chest.lootTable) ? chest.lootTable : "chest-common";
        chest.contents ??= rollLoot(rs!, table, chest.rerolls ? `${chest.seed}#${chest.rerolls}` : chest.seed);
        chest.opened = true;
        const bag = rs ? this.play.loot(r, rs, world, chest.contents, who) : null;
        this.addLog(r, { type: "loot", by: bag ?? me.name, text: `${bag ?? me.name} opens ${o.name ?? "the chest"}: ${lootText(chest.contents)}`, data: chest.contents });
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "token.hp": {
        const mp = needMap();
        const t = mp.tokens.find((x) => x.id === m.id);
        if (!t) throw new Problem("no such token");
        if (!dm && t.owner !== me.id) throw new Problem("That is not your token");
        const amount = Math.round(Number(m.amount) || 0);
        const before = t.hp ?? 0;
        t.hp = Math.max(0, Math.min(t.maxHp ?? Infinity, before - amount));
        this.saveMap(mp);
        this.sendMapToRoom(r);
        this.addLog(r, { type: "system", by: "", text: amount >= 0 ? `${t.name} takes ${amount} damage (${before} → ${t.hp}).` : `${t.name} heals ${-amount} (${before} → ${t.hp}).`, private: !!t.hidden });
        return;
      }
      case "token.conditions": {
        const mp = needMap();
        const t = mp.tokens.find((x) => x.id === m.id);
        if (!t) throw new Problem("no such token");
        if (!dm && t.owner !== me.id) throw new Problem("That is not your token");
        t.conditions = Array.isArray(m.conditions) ? (m.conditions as string[]).map(String).slice(0, 20) : [];
        this.saveMap(mp);
        this.sendMapToRoom(r);
        return;
      }
      case "init.roll": {
        needDm();
        const mp = needMap();
        const entries = mp.tokens.filter((t) => t.kind !== "marker").map((t) => {
          const dex = Number(t.stats?.dex ?? 10);
          let value: number;
          try { value = rs?.dice.initiative ? rollNamed(rs, "initiative", { dex_mod: Math.floor((dex - 10) / 2), ...t.stats }).total : roll("1d20").total; }
          catch { value = roll("1d20").total; }
          return { id: newId("in"), name: t.name, value, tokenId: t.id };
        }).sort((a, b) => b.value - a.value);
        r.initiative = { entries, turn: 0, round: 1 };
        this.broadcastRoom(r, { t: "room", room: { initiative: r.initiative } });
        this.addLog(r, { type: "system", by: "", text: `Initiative: ${entries.map((e) => `${e.name} ${e.value}`).join(", ")}` });
        this.saveRoom(r);
        return;
      }
      case "init.next":
      case "init.prev":
      case "init.clear":
      case "init.set": {
        needDm();
        const it = r.initiative;
        if (m.t === "init.clear") r.initiative = { entries: [], turn: 0, round: 1 };
        else if (m.t === "init.set" && Array.isArray(m.entries)) r.initiative = { ...it, entries: (m.entries as RoomDoc["initiative"]["entries"]).slice(0, 60) };
        else if (it.entries.length) {
          const dir = m.t === "init.next" ? 1 : -1;
          let turn = it.turn + dir, round = it.round;
          if (turn >= it.entries.length) { turn = 0; round++; }
          if (turn < 0) { turn = it.entries.length - 1; round = Math.max(1, round - 1); }
          r.initiative = { ...it, turn, round };
        }
        this.broadcastRoom(r, { t: "room", room: { initiative: r.initiative } });
        this.saveRoom(r);
        return;
      }
      case "scene.set": {
        if (!lead) needDm();
        r.scene = str("text", 2000);
        this.broadcastRoom(r, { t: "room", room: { scene: r.scene } });
        for (const [k, s] of this.talks) if (k.startsWith(`${r.id}/`)) s.context("tta.scene", sceneText(r, this.getMap(r.mapId)));
        this.saveRoom(r);
        return;
      }
      case "npc.say": {
        const npcId = str("npcId", 100);
        const text = str("text", 1500).trim();
        if (!text) return;
        const npc = this.needNpc(r, npcId);
        this.addLog(r, { type: "chat", by: this.speakerName(r, me), text: `(to ${npc.name}) ${text}`, data: { color: me.color, npcId } });
        if (this.writes()) { await this.converse(r, npc, text); return; }
        let s: Session;
        try { s = await this.talk(r, npcId); } catch (e) {
          if (!npc.topics?.length && !npc.recruit) throw e;
          await this.scripted(r, npcId, text);
          return;
        }
        this.lastSaid.set(`${r.id}/${npcId}`, text);
        s.say(`${this.speakerName(r, me)}: ${text}`);
        return;
      }
      case "npc.ask": {
        const npc = this.needNpc(r, str("npcId", 100));
        const topic = this.openTopics(world, npc).find((x) => x.key === m.key);
        if (!topic) throw new Problem("There's nothing to ask about that");
        this.addLog(r, { type: "chat", by: this.speakerName(r, me), text: `(to ${npc.name}) ${topic.ask}`, data: { color: me.color, npcId: npc.id } });
        await this.askTopic(r, npc, topic);
        return;
      }
      case "npc.topic": {
        needDm();
        if (this.writes()) { await this.converse(r, this.needNpc(r, str("npcId", 100)), "", str("topic", 500)); return; }
        const s = await this.talk(r, str("npcId", 100));
        s.sayTopic(str("topic", 500));
        return;
      }
      case "npc.open": {
        const npc = this.needNpc(r, str("npcId", 100));
        if (!dm && !lead && !npc.known) needDm();
        await this.meet(r, npc);
        return;
      }
      case "npc.interrupt": {
        this.cutIn(r);
        for (const [k, s] of this.talks) if (k.startsWith(`${r.id}/`)) s.interrupt();
        return;
      }
      case "npc.close": {
        const key = `${r.id}/${str("npcId", 100)}`;
        this.cutIn(r);
        this.talks.get(key)?.close();
        this.talks.delete(key);
        if (r.activeNpcId === m.npcId) r.activeNpcId = undefined;
        this.broadcastRoom(r, { t: "room", room: { activeNpcId: r.activeNpcId ?? null } });
        this.saveRoom(r);
        return;
      }
      case "narrate": {
        needDm();
        await this.narrate(r, str("text", 600), m.exact !== false);
        return;
      }
      case "dm.ask": {
        if (!lead) throw new Problem("Your DM is at the table: ask them");
        if (r.fight) throw new Problem("Finish the fight first");
        await this.aiDm(r, world, me, str("text", 800));
        return;
      }
      case "quest.start":
      case "quest.advance": {
        if (!lead) needDm();
        if (r.fight) throw new Problem("Finish the fight first");
        this.leaveLobby(r);
        const q = this.store.get<QuestLine>("quest", str("questId", 100));
        if (!q || q.worldId !== world.id) throw new Problem("no such quest");
        if (m.t === "quest.start") {
          const started = startQuest(q);
          this.store.put("quest", started);
          const node = started.nodes.find((n) => n.id === started.state.current[0]);
          this.addLog(r, { type: "quest", by: "", text: `Quest begins: ${q.title}. ${q.summary}`, data: { questId: q.id } });
          if (node) await this.applyNode(r, world, rs, q, node.id, true);
        } else {
          if (!dm) {
            const open = availableEdges(q, world.flags).some((a) => a.open && a.edge.to === m.to);
            if (!open) throw new Problem("That path isn't open");
          }
          await this.applyNode(r, world, rs, q, str("to", 100), m.force === true && dm, str("from", 100) || undefined);
        }
        this.worldChanged(world.id, ["quests", "world", "lore", "npcs"]);
        return;
      }
      case "flags.set": {
        needDm();
        const w = this.store.get<World>("world", world.id)!;
        w.flags = Array.isArray(m.flags) ? [...new Set((m.flags as string[]).map(String))] : w.flags;
        this.store.put("world", w);
        this.worldChanged(w.id, ["world", "quests"]);
        return;
      }
      case "npc.reveal": {
        needDm();
        const npc = this.store.get<Npc>("npc", str("npcId", 100));
        if (!npc) throw new Problem("no such NPC");
        npc.known = m.known !== false;
        this.store.put("npc", npc);
        this.worldChanged(world.id, ["npcs"]);
        return;
      }
      case "lore.reveal": {
        needDm();
        const l = this.store.get<LoreEntry>("lore", str("loreId", 100));
        if (!l) throw new Problem("no such lore");
        l.visibility = m.reveal === false ? "dm" : "public";
        this.store.put("lore", l);
        this.worldChanged(world.id, ["lore"]);
        if (l.visibility === "public") this.addLog(r, { type: "system", by: "", text: `New lore: ${l.title}` });
        return;
      }
      case "resources.mode": {
        needDm();
        const target = m.mode === "forge" ? "forge" : "table";
        void this.resources.switchTo(target, str("reason", 200) || `requested by ${me.name}`).then(() => { if (target === "forge") return this.runForge(); });
        return;
      }
      case "trigger.fire": needDm(); await this.triggers.fire(r, str("id", 100)); return;
      case "trigger.set": needDm(); this.triggers.set(r, str("id", 100), m.on !== false); return;
      case "trigger.reset": needDm(); this.triggers.reset(r); return;
      case "trigger.retry": if (!this.play.party(world.id).length) throw new Problem("Pick a hero first"); await this.triggers.retry(r, str("id", 100)); return;
      case "lobby.begin": {
        if (!lead) needDm();
        if (!r.lobby) return;
        if (!dm && !this.play.party(world.id).length) throw new Problem("Somebody has to be ready first");
        this.addLog(r, { type: "system", by: "", text: "Everyone's ready. The story begins." });
        await this.begin(r);
        return;
      }
      case "jobs.run": {
        if (!lead) needDm();
        this.needPainter();
        void this.resources.switchTo("forge", "running the forge queue").then(() => this.runForge());
        return;
      }
      case "pc.paint": {
        const ch = this.play.characters(world.id).find((x) => x.id === m.charId);
        if (!ch || (!lead && ch.playedBy !== me.id)) throw new Problem("That isn't your character");
        this.needPainter();
        const worn = ch.inventory.filter((i) => i.equipped && rs && /^(weapon|armour|shield)$/.test(itemDef(rs, i)?.slot ?? "")).map((i) => i.name.toLowerCase()).slice(0, 3);
        const note = str("note", 200).trim();
        const input = { charId: ch.id, subject: `${heroSubject(ch, rs)}${worn.length ? ` Equipped with ${worn.join(", ")}.` : ""}${note ? ` ${note}` : ""}` };
        const waiting = this.jobs.pending().find((j) => j.input.charId === ch.id);
        if (waiting) this.jobs.cancel(waiting.id); // the newest description is the one that counts
        this.jobs.add({ worldId: world.id, kind: "portrait", title: `Hero: ${ch.name}`, input });
        if (this.paintsAlone()) void this.paintNow();
        else if (r.lobby && this.lobbyForge) {
          this.forgeForLobby = true;
          void this.lightForge();
        } else if (this.resources.state.mode !== "forge") this.sendTo(r, me.id, { t: "toast", text: lead ? `${ch.name}'s picture is in the queue. "Paint now" lights the forge; the voices rest while it burns.` : `${ch.name}'s picture is in the queue. It'll be painted the next time the forge is lit.` });
        return;
      }
      case "game.save": {
        if (!lead) needDm();
        const file = this.saveGame(r, str("label", 60));
        this.sendTo(r, me.id, { t: "game.saved", file, key: world.campaign?.key ?? file.split(".")[0] });
        return;
      }
      case "members.kick": {
        needDm();
        const id = str("memberId", 100);
        for (const cl of [...this.clients]) if (cl.roomId === r.id && cl.memberId === id) cl.ws.close(4002, "removed by the DM");
        r.members = r.members.filter((x) => x.id !== id);
        this.broadcastRoom(r, { t: "members", members: r.members });
        this.saveRoom(r);
        return;
      }
      default:
        throw new Problem(`unknown message "${m.t}"`);
    }
  }

  /** ComfyUI on a machine of its own: painting takes nothing from the voices or the storyteller, so it needn't wait. */
  private paintsAlone(): boolean { const s = this.resources.state.shares; return !s.llm && !s.voice; }
  private async paintNow(): Promise<void> {
    if (this.resources.busy) return; // the tick tries again
    if (this.resources.state.mode !== "forge") await this.resources.switchTo("forge", "a new picture");
    if (!this.resources.state.error) await this.runForge();
  }

  /** Nothing is queued for a ComfyUI that isn't there: it would wait for good. */
  private needPainter(): void {
    if (!this.resources.state.services.forge?.ready) throw new Problem("New pictures can't be painted here: no ComfyUI is connected");
  }

  /** Runs the forge queue, then goes back to table mode if configured. */
  async runForge(): Promise<void> {
    if (this.resources.state.mode !== "forge") return;
    await this.jobs.work();
    if (this.forgeForLobby) { await this.restForge(); return; }
    if (this.resources.state.mode === "forge" && !this.jobs.pending().length && this.returnToTable) {
      await this.resources.switchTo("table", "the forge queue is done");
    }
  }
  returnToTable = true;
  /** Players getting ready may light the forge for their pictures. */
  lobbyForge = true;

  /** Runs the story: the DM, or the players when no DM is at the table. */
  private leads(r: RoomDoc, c: { role: Member["role"] }): boolean {
    if (c.role === "dm" || r.mode === "solo-player") return c.role !== "spectator";
    return c.role === "player" && r.mode === "party" && !r.members.some((x) => x.role === "dm" && x.online);
  }

  private needAdjacent(mp: MapDoc, memberId: string, o: { x: number; y: number }, ctx: PlayCtx | null = null): void {
    if (ctx && this.play.nearby(ctx, o)) return;
    const near = mp.tokens.some((t) => t.owner === memberId && cellsApart(mp.grid, t, o) <= 1);
    if (!near) throw new Problem("Move next to it first");
  }

  revealAround(mp: MapDoc, t: Token): boolean {
    if (!mp.fog.enabled) return false;
    const room = [...this.rooms.values()].find((r) => r.mapId === mp.id);
    let changed = false;
    for (const i of visibleCells(mp, t.x, t.y, room?.vision ?? 8)) if (!mp.fog.revealed[i]) { mp.fog.revealed[i] = 1; changed = true; }
    return changed;
  }

  // ---------------------------------------------------------------- NPC talk

  private gateVoices(): void {
    const s = this.resources.state;
    if (s.transition) throw new Problem("The table is switching modes; the voices will be back shortly");
    if (s.resting.voice) throw new Problem("The voices rest while the forge burns. Switch back to table mode to talk to NPCs.");
  }

  /** Out loud with a Breeze voice, or else in writing: never with another one. */
  private voiced(): boolean {
    const s = this.resources.state, v = s.services.parley?.voice;
    return !s.resting.voice && !s.transition && !!v?.up && !!v.breeze;
  }

  private opening = new Map<string, Promise<Session>>();
  /** The conversation with somebody, opened if it isn't yet. */
  private async talk(r: RoomDoc, npcId: string): Promise<Session> {
    this.gateVoices();
    const key = `${r.id}/${npcId}`, open = this.talks.get(key);
    if (open?.open) return open;
    const soon = this.opening.get(key) ?? this.openTalk(r, npcId, key).finally(() => this.opening.delete(key));
    this.opening.set(key, soon);
    return soon;
  }
  private async openTalk(r: RoomDoc, npcId: string, key: string): Promise<Session> {
    let npc = this.store.get<Npc>("npc", npcId);
    if (!npc || npc.worldId !== r.worldId) throw new Problem("no such NPC in this world");
    npc = await this.npcs.sync(npc);
    // a chat's number in another Parley is somebody else's chat
    const home = await this.npcs.home();
    if (r.chatsAt && r.chatsAt !== home) r.npcChats = {};
    r.chatsAt = home;
    // one conversation at a time per room keeps the GPU and the table focused
    for (const [k, s] of this.talks) if (k.startsWith(`${r.id}/`) && k !== key) { s.close(); this.talks.delete(k); }
    const s = await this.parley.session({
      characterId: npc.parleyId!, chatId: r.npcChats[npcId], scenarioId: npc.parleyScenarioId, target: `tta:npc:${npcId}`,
      onFrame: (f) => this.onNpcFrame(r, npcId, f),
    });
    r.npcChats[npcId] = s.chatId;
    r.activeNpcId = npcId;
    s.context("tta.scene", sceneText(r, this.getMap(r.mapId)));
    const party = this.play.party(r.worldId).filter((x) => x.npcId !== npcId);
    s.context("tta.party", party.length ? `Talking to you: ${party.map((x) => `${x.name} (${[x.ancestry, x.classKey.replace(/-/g, " ")].filter(Boolean).join(" ")})`).join(", ")}.` : `Present at the table: ${r.members.filter((x) => x.online && x.role !== "spectator").map((x) => x.name).join(", ")}.`);
    s.context("tta.heart", this.mind(npc));
    const news = this.play.campNews(this.store.get<World>("world", r.worldId)!);
    if (news) s.context("tta.camp", news);
    this.talks.set(key, s);
    const now = this.store.get<Npc>("npc", npcId)!;
    if (!now.known) { now.known = true; this.store.put("npc", now); this.worldChanged(r.worldId, ["npcs"]); }
    this.broadcastRoom(r, { t: "room", room: { activeNpcId: npcId } });
    this.saveRoom(r);
    return s;
  }

  /** Parley is about to be another one, or none: everybody's conversation ends here. */
  hangUp(): void {
    for (const a of this.answering.values()) a.abort();
    for (const s of this.talks.values()) s.close();
    this.talks.clear();
  }

  /** Ollama answers for people when it's there and Parley has nobody who could. */
  private writes(): boolean {
    const p = this.resources.state.services.parley, m = p?.model?.status;
    return this.llm.written().ok && !(p?.ready && !this.resources.state.resting.llm && !p.hold?.held && (m === "loaded" || m === "loading"));
  }

  /** The answer Ollama is working on at each table. */
  private answering = new Map<string, AbortController>();
  private cutIn(r: RoomDoc): void { this.answering.get(r.id)?.abort(); }

  /** Somebody answers in their own words, by way of Ollama. Out loud if there are voices. */
  private async converse(r: RoomDoc, given: Npc, text: string, nudge = ""): Promise<void> {
    this.cutIn(r);
    const turn = new AbortController(), key = `${r.id}/${given.id}`;
    this.answering.set(r.id, turn);
    this.broadcastRoom(r, { t: "npc.state", npcId: given.id, state: "thinking", speaker: given.name });
    try {
      const npc = this.needNpc(r, given.id), world = this.store.get<World>("world", r.worldId)!;
      const past = r.log.filter((e) => (e.data as { npcId?: string } | undefined)?.npcId === npc.id && (e.type === "npc" || e.type === "chat")).slice(-16);
      const lines: Line[] = [];
      for (const e of past) {
        const role = e.type === "npc" ? "assistant" : "user", content = role === "user" ? `${e.by}: ${e.text.replace(/^\(to [^)]*\)\s*/, "")}` : e.text, last = lines.at(-1);
        if (last?.role === role) last.content += `\n${content}`; else lines.push({ role, content });
      }
      if (nudge) lines.push({ role: "user", content: `(Nobody said anything. ${npc.name} brings this up unasked: ${nudge})` });
      const party = this.play.party(r.worldId).filter((x) => x.npcId !== npc.id);
      const now = [sceneText(r, this.getMap(r.mapId)), party.length ? `Talking to {{char}}: ${party.map((x) => `${x.name} (${[x.ancestry, x.classKey.replace(/-/g, " ")].filter(Boolean).join(" ")})`).join(", ")}.` : "", this.mind(npc), this.play.campNews(world) ?? ""];
      const system = persona(npc, world, this.store.list<LoreEntry>("lore", world.id), lines.slice(-4).map((l) => l.content).join("\n"), now);
      const answer = spoken(await this.llm.reply([{ role: "system", content: system }, ...lines], turn.signal), npc.name);
      turn.signal.throwIfAborted();
      if (!answer) throw new Error("it had nothing to say");
      await this.npcSays(r, npc, answer);
      if (text) { this.lastSaid.set(key, text); void this.weigh(r, npc.id, answer).catch(() => undefined); }
    } catch (e) {
      if (turn.signal.aborted) return;
      this.broadcastRoom(r, { t: "toast", level: "error", text: `No answer from Ollama: ${(e as Error).message}` }, (c) => c.role === "dm");
      // what's written on their card still does
      if (text) await this.scripted(r, given.id, text);
    } finally {
      if (this.answering.get(r.id) === turn) {
        this.answering.delete(r.id);
        this.broadcastRoom(r, { t: "npc.state", npcId: given.id, state: "idle" });
      }
    }
  }

  private onNpcFrame(r: RoomDoc, npcId: string, f: Frame): void {
    // Keep frames in order while we fetch each chunk's audio.
    const prev = this.talkChain.get(npcId) ?? Promise.resolve();
    const next = prev.then(async () => {
      // Parley says a character's first line whenever a chat opens; meet() has already said it
      const line = `${npcId}/${String(f.message_id)}`;
      if (f.type === "reply.start" && f.kind === "greeting") this.unheard.add(line);
      if (f.message_id !== undefined && this.unheard.has(line)) { if (f.type === "reply.end" || f.type === "reply.cancel") this.unheard.delete(line); return; }
      switch (f.type) {
        case "reply.start":
          this.broadcastRoom(r, { t: "npc", phase: "start", npcId, messageId: f.message_id, speaker: f.speaker, kind: f.kind });
          break;
        case "reply.chunk": {
          let url: string | null = null;
          if (typeof f.audio === "string" && this.voiced()) url = await this.cacheAudio(f.audio).catch(() => null);
          this.broadcastRoom(r, { t: "npc", phase: "chunk", npcId, messageId: f.message_id, index: f.index, text: f.text, emotion: f.emotion, audio: url, duration: f.duration });
          const pend = this.pendingAudio.get(`${npcId}/${String(f.message_id)}`) ?? [];
          if (url) pend.push({ url, duration: Number(f.duration) || 0 });
          this.pendingAudio.set(`${npcId}/${String(f.message_id)}`, pend);
          break;
        }
        case "reply.end": {
          const audio = this.pendingAudio.get(`${npcId}/${String(f.message_id)}`) ?? [];
          this.pendingAudio.delete(`${npcId}/${String(f.message_id)}`);
          const text = String(f.text ?? "").trim();
          if (text) this.addLog(r, { type: f.speaker === "Narrator" ? "narration" : "npc", by: String(f.speaker ?? ""), text, data: { npcId }, audio });
          if (text && f.speaker !== "Narrator") void this.weigh(r, npcId, text).catch(() => undefined);
          this.broadcastRoom(r, { t: "npc", phase: "end", npcId, messageId: f.message_id });
          break;
        }
        case "reply.cancel":
          this.broadcastRoom(r, { t: "npc", phase: "cancel", npcId, messageId: f.message_id });
          break;
        case "state":
          this.broadcastRoom(r, { t: "npc.state", npcId, state: f.state, speaker: f.speaker });
          break;
        case "notice":
        case "error":
          this.broadcastRoom(r, { t: "toast", level: f.type === "error" ? "error" : "info", text: `Parley: ${String(f.text ?? f.code ?? "")}` }, (c) => c.role === "dm");
          break;
        case "closed":
          this.talks.delete(`${r.id}/${npcId}`);
          if (r.activeNpcId === npcId) { r.activeNpcId = undefined; this.broadcastRoom(r, { t: "room", room: { activeNpcId: null } }); }
          break;
      }
    });
    this.talkChain.set(npcId, next.catch(() => undefined));
  }

  // ---------------------------------------------------------------- what NPCs say and share

  private lastSaid = new Map<string, string>();

  private needNpc(r: RoomDoc, id: string): Npc {
    const n = this.store.get<Npc>("npc", id);
    if (!n || n.worldId !== r.worldId) throw new Problem("no such NPC in this world");
    return n;
  }

  /** Players speak as their character. */
  private speakerName(r: RoomDoc, me: Member): string {
    return this.play.party(r.worldId).find((c) => c.playedBy === me.id && c.kind === "pc")?.name ?? me.name;
  }

  /** NPC ids in the scenes the party is in right now. */
  hereNow(world: World): string[] {
    return this.store.list<QuestLine>("quest", world.id).filter((q) => q.state.status === "active" || q.state.status === "complete").flatMap((q) => q.nodes.filter((n) => q.state.current.includes(n.id)).flatMap((n) => n.npcIds));
  }

  private openTopics(world: World, n: Npc): NpcTopic[] {
    return (n.topics ?? []).filter((t) => {
      if ((t.needs ?? 0) > (n.bond?.trust ?? 0)) return false;
      if (t.reveals && n.bond?.discovered) return false;
      try { return !t.when || testFlags(t.when, world.flags); } catch { return false; }
    });
  }

  /** What players may know about how things stand with an NPC. The need itself
   *  stays here until they have found it out. */
  private standing(world: World, n: Npc) {
    const b = n.bond, d = n.recruit;
    const ask = this.openTopics(world, n).map((t) => ({ key: t.key, ask: t.ask, done: !!b?.asked?.includes(t.key), reveals: !!t.reveals }));
    if (!d) return { ask, stand: undefined };
    const stage = b?.recruited ? "joined" : b?.met ? "willing" : b?.discovered ? "needs" : (b?.trust ?? 0) >= d.trust ? "opening" : (b?.trust ?? 0) > 0 ? "warming" : "stranger";
    return { ask, stand: { stage, trust: Math.min(b?.trust ?? 0, d.trust), trustNeeded: d.trust, ...(b?.discovered ? { need: d.need, task: d.task, give: d.give, canGive: this.play.canMeet(world, n) } : {}) } };
  }

  /** What the voice model is told about the NPC's hidden need. It only learns
   *  the need once the NPC would share it, so it can't give it away early. */
  private mind(n: Npc): string {
    const d = n.recruit, b = n.bond;
    if (!d) return "";
    if (b?.recruited) return `${n.name} has joined these people and travels with them. ${d.need} They made that right, and ${n.name} won't forget it.`;
    if (b?.met) return `${d.need} These people have just put it right. ${n.name} is moved, and ready to go with them if they ask.`;
    if (b?.discovered) return `${n.name} has told these people: ${d.need} ${n.name} is waiting to hear if it can be done, and can't leave before then.`;
    if ((b?.trust ?? 0) >= d.trust) return `${n.name} has decided to trust these people. If they ask what's wrong, or offer help, ${n.name} tells them plainly: ${d.need}`;
    const hint = d.hints[Math.min(d.hints.length - 1, b?.trust ?? 0)];
    return `Something weighs on ${n.name}, who won't say what to strangers. If pressed, ${n.name} changes the subject, but may let slip: "${hint}" ${n.name} warms to people who are patient, honest or kind.`;
  }

  /** Walking up to somebody: the picture pops up and they greet you. */
  private async meet(r: RoomDoc, npc: Npc): Promise<void> {
    const first = !npc.bond?.asked && !npc.bond?.talked && !r.log.some((e) => (e.data as { npcId?: string } | undefined)?.npcId === npc.id);
    if (!npc.known || !npc.bond?.talked) { npc.known = true; npc.bond = { trust: 0, ...npc.bond, talked: true }; this.store.put("npc", npc); }
    r.activeNpcId = npc.id;
    this.broadcastRoom(r, { t: "room", room: { activeNpcId: npc.id } });
    this.worldChanged(r.worldId, ["npcs"]);
    this.saveRoom(r);
    if (first) await this.npcSays(r, npc, npc.greeting || "Yes?");
    // open the real conversation in the background, so the first answer is quick
    if (!this.writes()) void this.talk(r, npc.id).catch(() => undefined);
  }

  /** A written line, in the NPC's own voice when the voices are awake. */
  async npcSays(r: RoomDoc, npc: Npc, text: string, show = true): Promise<void> {
    const messageId = `line-${newId("ln")}`;
    if (show) { // their picture pops up; not in the middle of a fight, where it would be in the way
      r.activeNpcId = npc.id;
      this.broadcastRoom(r, { t: "room", room: { activeNpcId: npc.id } });
    }
    this.broadcastRoom(r, { t: "npc", phase: "start", npcId: npc.id, messageId, speaker: npc.name });
    const audio: { url: string; duration: number }[] = [];
    const parts = text.match(/[^.!?]+[.!?]+["']?\s*|[^.!?]+$/g) ?? [text];
    const chunks: string[] = [];
    for (const p of parts) if (chunks.length && chunks.at(-1)!.length + p.length < 220) chunks[chunks.length - 1] += p; else chunks.push(p);
    let voice = this.voiced();
    if (voice) try {
      await this.npcs.home(); // it may have taken back their number
      npc = { ...npc, parleyId: this.store.get<Npc>("npc", npc.id)?.parleyId };
      if (!npc.parleyId || !isBreeze(npc.voice)) npc = await this.npcs.sync(npc);
    } catch { voice = false; }
    for (const [index, c] of chunks.entries()) {
      let url: string | null = null, duration = 0;
      if (voice) {
        try { const s = await this.parley.speak(c.trim(), npc.parleyId); url = await this.cacheAudio(s.audio); duration = s.duration; audio.push({ url, duration }); } catch { voice = false; }
      }
      this.broadcastRoom(r, { t: "npc", phase: "chunk", npcId: npc.id, messageId, index, text: c, audio: url, duration });
    }
    this.addLog(r, { type: "npc", by: npc.name, text, data: { npcId: npc.id }, audio });
    this.broadcastRoom(r, { t: "npc", phase: "end", npcId: npc.id, messageId });
    this.talks.get(`${r.id}/${npc.id}`)?.note(`${npc.name} said: ${text}`);
  }

  private async askTopic(r: RoomDoc, npc: Npc, topic: NpcTopic): Promise<void> {
    const asked = npc.bond?.asked ?? [], fresh = !asked.includes(topic.key);
    npc.bond = { ...(npc.bond ?? { trust: 0 }), trust: (npc.bond?.trust ?? 0) + (fresh ? topic.trust ?? 0 : 0), asked: fresh ? [...asked, topic.key] : asked };
    this.store.put("npc", npc);
    if (topic.setFlags?.length) { const w = this.store.get<World>("world", npc.worldId)!; w.flags = [...new Set([...w.flags, ...topic.setFlags])]; this.store.put("world", w); }
    await this.npcSays(r, npc, topic.reply);
    if (topic.reveals) this.discover(r, npc.id);
    else this.bondChanged(r, npc.id);
  }

  private bondChanged(r: RoomDoc, npcId: string): void {
    const npc = this.store.get<Npc>("npc", npcId);
    if (npc) this.talks.get(`${r.id}/${npcId}`)?.context("tta.heart", this.mind(npc));
    this.worldChanged(r.worldId, ["npcs", "quests"]);
  }

  private discover(r: RoomDoc, npcId: string): void {
    const npc = this.store.get<Npc>("npc", npcId);
    if (!npc?.recruit || npc.bond?.discovered) return;
    npc.bond = { ...(npc.bond ?? { trust: 0 }), discovered: true };
    this.store.put("npc", npc);
    // scenes, topics and triggers can wait for it: "when": "learned.pell"
    const w = this.store.get<World>("world", npc.worldId);
    if (w) { w.flags = [...new Set([...w.flags, `learned.${npc.name.toLowerCase().split(" ")[0]}`])]; this.store.put("world", w); }
    this.addLog(r, { type: "quest", by: "", text: `You've learned what ${npc.name} needs. ${npc.recruit.task}`, data: { npcId, tone: "good", need: true } });
    this.bondChanged(r, npcId);
  }

  /** After each free answer: did that win any trust, and did the need come out?
   *  The model judges; without it, plain words do. */
  private async weigh(r: RoomDoc, npcId: string, reply: string): Promise<void> {
    const key = `${r.id}/${npcId}`, said = this.lastSaid.get(key);
    let npc = this.store.get<Npc>("npc", npcId);
    if (!said || !npc?.recruit || npc.bond?.discovered) return;
    this.lastSaid.delete(key);
    const d = npc.recruit, open = (npc.bond?.trust ?? 0) >= d.trust;
    const words = d.revealWords.filter((w) => reply.toLowerCase().includes(w.toLowerCase())).length;
    let gain = said.split(/\s+/).length >= 4 ? 1 : 0, revealed = words >= 2;
    try {
      const j = await this.llm.json<{ trust?: number; told?: boolean }>(`A player is talking to ${npc.name} (${npc.role}) in a tabletop game.
Player: ${said}
${npc.name}: ${reply}

1. "trust": how the player's line would change ${npc.name}'s trust: -1 if rude, threatening or dishonest; 0 if neutral; 1 if friendly, patient or curious about them; 2 if truly kind or offering help.
2. "told": true only if ${npc.name}'s answer plainly tells the player this: ${d.need}`, { maxTokens: 40, temperature: 0.1 });
      gain = Math.max(-1, Math.min(2, Math.round(Number(j.trust) || 0)));
      revealed = (j.told === true && (open || words >= 1)) || words >= 2;
    } catch { /* keep the plain reading */ }
    npc = this.store.get<Npc>("npc", npcId)!; // it may have changed while the model was thinking
    npc.bond = { ...(npc.bond ?? { trust: 0 }), trust: Math.max(0, (npc.bond?.trust ?? 0) + gain) };
    this.store.put("npc", npc);
    if (revealed) this.discover(r, npcId); else this.bondChanged(r, npcId);
  }

  /** The voices are asleep: answer from what's written on the card. */
  private async scripted(r: RoomDoc, npcId: string, text: string): Promise<void> {
    const npc = this.needNpc(r, npcId), world = this.store.get<World>("world", r.worldId)!;
    const words = new Set((text.toLowerCase().match(/[a-z']{4,}/g) ?? []).filter((w) => !COMMON.has(w)));
    const best = this.openTopics(world, npc)
      .map((t) => ({ t, score: [...new Set(`${t.key} ${t.ask}`.toLowerCase().match(/[a-z']{4,}/g) ?? [])].filter((w) => words.has(w)).length * 2 + [...new Set(t.reply.toLowerCase().match(/[a-z']{5,}/g) ?? [])].filter((w) => words.has(w)).length }))
      .sort((a, b) => b.score - a.score)[0];
    if (best && best.score >= 2) { await this.askTopic(r, npc, best.t); return; }
    const d = npc.recruit, b = npc.bond ?? { trust: 0 };
    if (d && !b.discovered) {
      const hint = d.hints[Math.min(d.hints.length - 1, b.trust)]!;
      npc.bond = { ...b, trust: b.trust + (words.size >= 2 ? 1 : 0) };
      this.store.put("npc", npc);
      await this.npcSays(r, npc, hint);
      this.bondChanged(r, npcId);
      return;
    }
    await this.npcSays(r, npc, npc.disposition === "hostile" ? "I've said all I'm going to say." : "I wouldn't know about that. Ask me something else.");
  }

  private pendingAudio = new Map<string, { url: string; duration: number }[]>();
  private unheard = new Set<string>();

  private async cacheAudio(path: string): Promise<string> {
    const file = path.split("/").pop()!;
    const dest = join(this.audioDir, file);
    if (!existsSync(dest)) writeFileSync(dest, await this.parley.fetchAudio(path));
    return `/media/audio/${file}`;
  }

  private sweepAudio(): void {
    const cutoff = Date.now() - 14 * 24 * 3600_000;
    for (const f of readdirSync(this.audioDir)) {
      const p = join(this.audioDir, f);
      try { if (statSync(p).mtimeMs < cutoff) unlinkSync(p); } catch { /* gone */ }
    }
  }

  /** The narrator reads it to everybody, word for word or put into prose first. */
  private async narrate(r: RoomDoc, text: string, exact: boolean): Promise<void> {
    if (!text.trim()) return;
    const active = r.activeNpcId ? this.talks.get(`${r.id}/${r.activeNpcId}`) : undefined;
    let line = text;
    if (!exact) {
      try { line = (await this.llm.complete(`Narrate this moment of a tabletop game in one or two vivid sentences, second person, present tense, no dialogue:\n${text}`, { maxTokens: 120 })).trim(); }
      catch { /* fall back to the text as written */ }
    }
    await this.speakNarration(r, line);
    if (active?.open) active.note(`The narrator said: ${line}`); // whoever is talking heard it too
  }

  /** Narration comes out in the order it was asked for, however long each takes to speak. */
  private telling = new Map<string, Promise<void>>();
  speakNarration(r: RoomDoc, text: string, extra: Partial<LogEntry> = {}): Promise<void> {
    const next = (this.telling.get(r.id) ?? Promise.resolve()).then(() => this.speakNow(r, text, extra)).catch((e) => console.warn("[narration]", (e as Error).message));
    this.telling.set(r.id, next);
    return next;
  }
  private async speakNow(r: RoomDoc, text: string, extra: Partial<LogEntry>): Promise<void> {
    let audio: LogEntry["audio"] = [];
    try {
      this.gateVoices();
      const s = await this.npcs.tell(text);
      audio = [{ url: await this.cacheAudio(s.audio), duration: s.duration }];
    } catch { /* text only */ }
    this.addLog(r, { type: "narration", by: "Narrator", text, audio, ...extra });
  }

  // ---------------------------------------------------------------- AI DM and quests

  private async aiDm(r: RoomDoc, world: World, me: Member, action: string): Promise<void> {
    if (!action.trim()) return;
    this.addLog(r, { type: "chat", by: me.name, text: action, data: { color: me.color } });
    const recent = r.log.filter((e) => e.type !== "system" || e.text.length < 200).slice(-14).map((e) => `${e.by ? `${e.by}: ` : ""}${e.text}`);
    const players = r.members.filter((x) => x.role !== "spectator").map((x) => x.name);
    this.broadcastRoom(r, { t: "npc.state", npcId: "dm", state: "thinking", speaker: "Game master" });
    try {
      const out = await this.llm.json<{ narration?: string; roll?: { what: string; dc?: number } | null; options?: string[]; flags?: string[] }>(
        dmPrompt(worldBrief(this.store, world), this.storyNow(r, world), recent, action, this.play.party(world.id).filter((x) => !x.dead).map((x) => x.name).concat(this.play.party(world.id).length ? [] : players)), { maxTokens: 500 },
      );
      const narration = String(out.narration ?? "").trim() || "The world holds its breath.";
      const options = Array.isArray(out.options) ? out.options.map(String).slice(0, 4) : [];
      if (Array.isArray(out.flags) && out.flags.length) {
        const w = this.store.get<World>("world", world.id)!;
        w.flags = [...new Set([...w.flags, ...out.flags.map((f) => `ai.${String(f).replace(/[^\w]/g, "_").slice(0, 40)}`).slice(0, 5)])];
        this.store.put("world", w);
      }
      await this.speakNarration(r, narration, { data: { options, roll: out.roll ?? null } });
    } catch (e) {
      this.addLog(r, { type: "system", by: "", text: `The game master is lost in thought (${(e as Error).message}).` });
    } finally {
      this.broadcastRoom(r, { t: "npc.state", npcId: "dm", state: "idle" });
    }
  }

  /** A campaign starts by itself once somebody has picked a hero. */
  async begin(r: RoomDoc): Promise<void> {
    this.leaveLobby(r);
    const world = this.store.get<World>("world", r.worldId);
    if (!world?.campaign && !world?.testOf) return;
    const rs = this.store.get<Ruleset>("ruleset", world.rulesetId);
    const qs = this.store.list<QuestLine>("quest", world.id), q = qs.find((x) => x.state.status === "draft");
    if (!q || qs.some((x) => x.state.status === "active")) return;
    const started = startQuest(q);
    this.store.put("quest", started);
    this.addLog(r, { type: "quest", by: "", text: `${q.title}. ${q.summary}`, data: { questId: q.id } });
    await this.applyNode(r, world, rs, started, started.state.current[0]!, true);
    this.worldChanged(world.id, ["quests", "world", "lore", "npcs"]);
  }

  /** Trying a campaign out: somebody to play, and straight into the story. */
  async beginTest(r: RoomDoc, scene?: string): Promise<void> {
    const world = this.store.get<World>("world", r.worldId)!, rs = this.store.get<Ruleset>("ruleset", world.rulesetId);
    if (rs?.classes?.length) {
      const ch = this.play.characters(world.id)[0] ?? createCharacter(rs, { worldId: world.id, name: "Tester", classKey: rs.classes[0]!.key, kind: "pc" }, newId("ch"));
      this.store.put("character", { ...ch, inParty: true });
      const map = this.getMap(r.mapId);
      if (map) this.play.placeParty(r, map, world, rs);
    }
    await this.begin(r);
    if (scene) await this.goToScene(r, scene);
  }

  private leaveLobby(r: RoomDoc): void {
    if (!r.lobby) return;
    r.lobby = false;
    this.broadcastRoom(r, { t: "room", room: { lobby: false } });
    this.saveRoom(r);
    void this.restForge();
  }
  /** While people get their heroes ready the forge stays lit, so a repaint takes
   *  seconds. Once no table needs that any more, the voices get the GPU back. */
  private forgeForLobby = false;
  private lobbyWaiting(): boolean { return [...this.rooms.values()].some((r) => r.lobby && r.members.some((m) => m.online)); }
  private async lightForge(): Promise<void> {
    if (this.resources.state.mode === "forge" || this.resources.busy) return; // the queue runs by itself, or the tick tries again
    await this.resources.switchTo("forge", "painting heroes");
    if (this.resources.state.error) { this.forgeForLobby = false; return; } // it says why on everyone's screen
    await this.runForge();
  }
  async restForge(): Promise<void> {
    if (this.forgeForLobby && this.lobbyWaiting() && this.jobs.pending().some((j) => j.input.charId)) { await this.lightForge(); return; }
    if (!this.forgeForLobby || this.lobbyWaiting() || this.resources.busy) return;
    if (this.resources.state.mode !== "forge") { this.forgeForLobby = false; return; }
    if (this.jobs.pending().length || this.jobs.list().some((j) => j.status === "running")) return; // the tick comes back to it
    this.forgeForLobby = false;
    await this.resources.switchTo("table", "everyone is ready");
  }

  /** The scene as the AI game master should see it, secrets included. */
  private storyNow(r: RoomDoc, world: World): string {
    const nodes = this.store.list<QuestLine>("quest", world.id).filter((q) => q.state.status === "active").flatMap((q) => q.nodes.filter((n) => q.state.current.includes(n.id)).map((n) => `${n.title}: ${n.text}${n.dmNotes ? ` (Only you know: ${n.dmNotes})` : ""}${n.checks?.length ? ` Rolls on offer: ${n.checks.map((k) => k.label).join(", ")}.` : ""}${n.encounter && !world.flags.includes(`won.${n.id}`) ? ` A fight waits here (${n.encounter.title}); the players start it with a button, so never play it out yourself.` : ""}`));
    const party = this.play.party(world.id).map((c) => `${c.name}, ${c.ancestry} ${c.classKey.replace(/-/g, " ")}`).join("; ");
    return [sceneText(r, this.getMap(r.mapId)), this.play.campNews(world), ...nodes, party ? `The party: ${party}.` : "", "Don't hand out items or money, and don't kill anyone: the game's own rules do that."].filter(Boolean).join("\n");
  }

  /** Puts the table on another map. */
  goToMap(r: RoomDoc, map: MapDoc, at?: string): void {
    const world = this.store.get<World>("world", r.worldId), rs = world && this.store.get<Ruleset>("ruleset", world.rulesetId);
    if (!world || !rs || r.fight) return;
    const moved = r.mapId !== map.id;
    r.mapId = map.id;
    if (moved) { r.initiative = { entries: [], turn: 0, round: 1 }; this.broadcastRoom(r, { t: "room", room: { mapId: map.id, initiative: r.initiative } }); this.addLog(r, { type: "system", by: "", text: `The party comes to ${map.name}.` }); }
    this.play.placeParty(r, map, world, rs, at, moved || !!at);
    this.saveRoom(r);
    if (moved) this.play.road(r, rs, world, { moved });
  }
  /** Takes the story to a scene, whatever leads there. `travel`: they get there by the road, so it takes what a journey takes. */
  async goToScene(r: RoomDoc, nodeId: string, travel = false): Promise<void> {
    const world = this.store.get<World>("world", r.worldId), rs = world && this.store.get<Ruleset>("ruleset", world.rulesetId);
    const q = world && this.store.list<QuestLine>("quest", world.id).find((x) => x.nodes.some((n) => n.id === nodeId));
    if (!world || !q || r.fight) return;
    const been = q.state.visited.includes(nodeId);
    this.store.put("quest", { ...q, state: { ...q.state, current: [], status: q.state.status === "draft" ? "active" : q.state.status } });
    await this.applyNode(r, world, rs, q, nodeId, true, undefined, been, travel);
    this.worldChanged(world.id, ["quests", "world", "lore", "npcs"]);
  }

  private async applyNode(r: RoomDoc, world: World, rs: Ruleset | undefined, q: QuestLine, to: string, force: boolean, from?: string, been = false, travel = !force): Promise<void> {
    const fresh = this.store.get<World>("world", world.id)!;
    const before = this.store.get<QuestLine>("quest", q.id) ?? q;
    // rewards are for the first visit; a quest that just started hasn't given its start node's yet
    const again = been || (before.state.visited.includes(to) && !force);
    const res = advance(before, to, fresh.flags, { force, from });
    if (again) { res.lootTable = undefined; res.xp = 0; res.narrate = undefined; }
    const fx = again ? undefined : res.entered.onEnter;
    this.store.put("quest", res.quest);
    fresh.flags = res.flags;
    this.store.put("world", fresh);
    if (rs) this.play.road(r, rs, fresh, { journey: travel ? res.entered.onEnter?.journey : undefined, moved: !!res.entered.mapId && res.entered.mapId !== r.mapId });
    this.addLog(r, { type: "quest", by: "", text: `${res.entered.title}${res.entered.text ? `. ${res.entered.text}` : ""}`, data: { questId: q.id, nodeId: to } });
    if (r.activeNpcId && !res.entered.npcIds.includes(r.activeNpcId)) {
      this.talks.get(`${r.id}/${r.activeNpcId}`)?.close();
      this.talks.delete(`${r.id}/${r.activeNpcId}`);
      r.activeNpcId = undefined;
      this.broadcastRoom(r, { t: "room", room: { activeNpcId: null } });
    }
    for (const id of res.entered.npcIds) { const n = this.store.get<Npc>("npc", id); if (n && !n.known) { n.known = true; this.store.put("npc", n); } }
    const mp = this.getMap(res.entered.mapId ?? r.mapId);
    if (mp && rs && (mp.id !== r.mapId || res.entered.arriveAt)) {
      r.mapId = mp.id;
      this.broadcastRoom(r, { t: "room", room: { mapId: mp.id } });
      this.play.placeParty(r, mp, fresh, rs, res.entered.arriveAt, true);
    } else if (mp && rs) this.play.placeParty(r, mp, fresh, rs);
    this.broadcastRoom(r, { t: "room", room: { safe: this.play.safe(fresh) } });
    this.saveRoom(r);
    for (const id of res.revealLore) {
      const l = this.store.get<LoreEntry>("lore", id);
      if (l && l.visibility !== "public") { l.visibility = "public"; this.store.put("lore", l); this.addLog(r, { type: "system", by: "", text: `New lore: ${l.title}` }); }
    }
    if (fx?.items?.length && rs) this.play.reward(r, rs, world, fx.items);
    if (fx?.stock && rs) this.play.stock(r, rs, world.id, fx.stock);
    if (res.lootTable && rs) {
      const loot = rollLoot(rs, res.lootTable, `${q.id}/${to}`);
      const bag = this.play.loot(r, rs, world, loot);
      this.addLog(r, { type: "loot", by: "", text: `${bag ? `${bag} takes the reward` : "Reward"}: ${lootText(loot)}`, data: loot });
    }
    if (res.xp && rs && this.play.party(world.id).length) this.play.award(r, rs, world, res.xp);
    else if (res.xp) this.addLog(r, { type: "system", by: "", text: `Each character earns ${res.xp} XP.` });
    if (res.narrate) await this.speakNarration(r, res.narrate);
  }
}

// ---------------------------------------------------------------- helpers

function publicNpc(n: Npc): Partial<Npc> {
  return { id: n.id, worldId: n.worldId, name: n.name, role: n.role, ancestry: n.ancestry, appearance: n.appearance, portrait: n.portrait, mesh: n.mesh, faction: n.faction, location: n.location, known: n.known, disposition: n.disposition, tags: n.tags, sprite: n.sprite, token: n.token, shop: n.shop };
}

/** A quest as the players see it: where they've been, what they can try here
 *  and where they can go from here. */
function publicQuest(q: QuestLine, flags: string[]): QuestLine & { options: { from: string; to: string; label: string }[] } {
  const visited = new Set(q.state.visited), current = new Set(q.state.current);
  return {
    ...q,
    nodes: q.nodes.filter((n) => visited.has(n.id)).map((n) => ({
      ...n, dmNotes: "", onEnter: {},
      checks: current.has(n.id) ? n.checks?.filter((k) => checkOpen(k, flags)).map((k) => ({ id: k.id, label: k.label, skill: k.skill, dc: k.dc, hint: k.hint, success: { text: "" }, failure: { text: "" }, tried: flags.filter((f) => f.startsWith(`tried.${k.id}.`)).map((f) => f.slice(`tried.${k.id}.`.length)) })) : undefined,
      encounter: current.has(n.id) && n.encounter && !flags.includes(`won.${n.id}`) ? { title: n.encounter.title, intro: "", victory: "", monsters: [] } : undefined,
    })),
    edges: [],
    options: q.state.status === "active" ? availableEdges(q, flags).filter((a) => a.open).map(({ edge }) => ({ from: edge.from, to: edge.to, label: edge.label })) : [],
  };
}

/** Too common to tell one topic from another. */
const COMMON = new Set("what that this with from have your about there where when they them know tell could would should want like just been more some very here were does think".split(" "));

function publicObject(o: MapObject): MapObject {
  if (o.type !== "chest") return o;
  const p = o.props as unknown as Chest;
  return { ...o, props: { opened: p.opened, locked: p.locked, contents: p.opened ? p.contents : undefined } };
}

export function lootText(l: { lines: { name: string; qty: number }[]; coins: Record<string, number> }): string {
  const parts = [
    ...Object.entries(l.coins).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${k}`),
    ...l.lines.map((x) => (x.qty > 1 ? `${x.qty}× ${x.name}` : x.name)),
  ];
  return parts.length ? parts.join(", ") : "nothing but dust";
}

function sceneText(r: RoomDoc, m: MapDoc | undefined): string {
  return [`Location: ${m?.name ?? "somewhere"}.`, r.scene].filter(Boolean).join(" ");
}
