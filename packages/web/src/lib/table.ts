// The live connection to a game room. It keeps the client's view of the table
// (which the server has already filtered for this player) and reconnects on
// its own after a drop.

import type { Character, LoreEntry, MapDoc, Ruleset, Token, World } from "@tta/engine";
import { downloadJson } from "./api.ts";
import { audio } from "./audio.ts";
import { backend } from "./backend.ts";
import { Signal, toast } from "./store.ts";
import type { Fx, Job, LogEntry, MapSummary, Member, NpcView, QuestView, ReactPrompt, ResourceState, RoomView } from "./types.ts";

export interface LiveLine { npcId: string; messageId: unknown; speaker: string; chunks: string[]; done: boolean; at: number }

export interface TableState {
  status: "connecting" | "open" | "closed" | "refused";
  problem: string | null;
  you: Member | null;
  room: RoomView | null;
  world: World | null;
  ruleset: Ruleset | null;
  lore: LoreEntry[];
  npcs: NpcView[];
  quests: QuestView[];
  /** Every character in this world, in the party or waiting to be picked. */
  party: Character[];
  prompt: ReactPrompt | null;
  fx: Fx[];
  map: MapDoc | null;
  maps: MapSummary[];
  log: LogEntry[];
  resources: ResourceState | null;
  jobs: Job[];
  /** Character id -> how their newest picture is coming along. */
  painting: Record<string, { status: string; error?: string }>;
  live: LiveLine | null;
  thinking: { npcId: string; speaker?: string } | null;
}

const EMPTY: TableState = {
  status: "connecting", painting: {}, problem: null, you: null, room: null, world: null, ruleset: null, lore: [], npcs: [], quests: [],
  party: [], prompt: null, fx: [], map: null, maps: [], log: [], resources: null, jobs: [], live: null, thinking: null,
};

export type Send = (m: { t: string; [k: string]: unknown }) => void;

export interface JoinInfo { room: string; name: string; dmKey?: string; pin?: string; spectator?: boolean }

export class TableClient {
  state = new Signal<TableState>({ ...EMPTY });
  private ws: WebSocket | null = null;
  private join: JoinInfo;
  private closed = false;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private fxId = 0;
  private ping: ReturnType<typeof setInterval> | null = null;

  constructor(join: JoinInfo) {
    this.join = join;
    this.open();
  }

  private memberKey() { return `tta.member.${this.join.room.toUpperCase()}`; }

  private open(): void {
    const ws = backend().socket();
    this.ws = ws;
    this.patch({ status: "connecting" });
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: "hello", ...this.join, memberId: localStorage.getItem(this.memberKey()) ?? undefined }));
      this.ping = setInterval(() => this.send({ t: "ping", at: Date.now() }), 25_000);
    };
    ws.onmessage = (ev) => {
      let m: { t: string; [k: string]: unknown };
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      this.onMessage(m);
    };
    ws.onclose = (ev) => {
      if (this.ping) clearInterval(this.ping);
      this.ws = null;
      if (this.closed) return;
      if (ev.code === 4001 || ev.code === 4002 || ev.code === 4000) {
        this.patch({ status: "refused", problem: ev.code === 4002 ? "The DM removed you from this table." : ev.code === 4000 ? "This table was closed." : this.state.get().problem ?? ev.reason });
        return;
      }
      this.patch({ status: "closed" });
      const wait = Math.min(15_000, 600 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.open(), wait);
    };
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.ping) clearInterval(this.ping);
    this.ws?.close();
  }

  send(m: { t: string; [k: string]: unknown }): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else toast("Not connected to the table right now", "error");
  }

  private patch(p: Partial<TableState>): void { this.state.update((s) => ({ ...s, ...p })); }

  private onMessage(m: { t: string; [k: string]: unknown }): void {
    const s = this.state.get();
    switch (m.t) {
      case "welcome": {
        const you = m.you as Member;
        localStorage.setItem(this.memberKey(), you.id);
        this.patch({
          status: "open", problem: null, you, room: m.room as RoomView, world: m.world as World, ruleset: m.ruleset as Ruleset,
          lore: (m.lore as LoreEntry[]) ?? [], npcs: (m.npcs as NpcView[]) ?? [], quests: (m.quests as QuestView[]) ?? [],
          map: (m.map as MapDoc) ?? null, maps: (m.maps as MapSummary[]) ?? [], log: (m.log as LogEntry[]) ?? [],
          resources: m.resources as ResourceState, jobs: (m.jobs as Job[]) ?? [], painting: (m.painting as TableState["painting"]) ?? {}, party: (m.party as Character[]) ?? [], prompt: null,
        });
        return;
      }
      case "room": {
        const part = m.room as Partial<RoomView>;
        this.patch({ room: s.room ? { ...s.room, ...part } : s.room });
        return;
      }
      case "members": {
        const members = m.members as Member[];
        const you = s.you ? members.find((x) => x.id === s.you!.id) ?? s.you : s.you;
        this.patch({ room: s.room ? { ...s.room, members } : s.room, you });
        return;
      }
      case "painting": this.patch({ painting: m.painting as TableState["painting"] }); return;
      case "game.saved": toast(`Saved beside the campaign: ${String(m.file)}`, "good", 8000); return;
      case "party": this.patch({ party: m.characters as Character[] }); return;
      case "prompt": this.patch({ prompt: (m.prompt as ReactPrompt) ?? null }); return;
      case "fx": {
        const now = Date.now();
        this.patch({ fx: [...s.fx.filter((f) => now - f.at < 2000), { id: ++this.fxId, tokenId: String(m.tokenId), amount: Number(m.amount), at: now }] });
        return;
      }
      case "party.file": downloadJson(`${slug(s.world?.name ?? "party")}.party.json`, m.file); toast("The party file is saved: every player, level, skill and item.", "good"); return;
      case "map": this.patch({ map: (m.map as MapDoc) ?? null }); return;
      case "maps": this.patch({ maps: m.maps as MapSummary[] }); return;
      case "token": {
        if (!s.map) return;
        const t = m.token as Token;
        const has = s.map.tokens.some((x) => x.id === t.id);
        this.patch({ map: { ...s.map, tokens: has ? s.map.tokens.map((x) => (x.id === t.id ? t : x)) : [...s.map.tokens, t] } });
        return;
      }
      case "token.gone":
        if (s.map) this.patch({ map: { ...s.map, tokens: s.map.tokens.filter((x) => x.id !== m.id) } });
        return;
      case "log": {
        const e = m.entry as LogEntry;
        this.patch({ log: [...s.log.slice(-299), e] });
        // Narration said outside an NPC chat arrives as one finished clip.
        if (e.type === "narration" && !e.data?.npcId) for (const a of e.audio ?? []) audio.play(a.url, "Narrator");
        return;
      }
      case "world": {
        const p: Partial<TableState> = {};
        for (const k of ["world", "ruleset", "lore", "npcs", "quests"] as const) if (k in m) (p as Record<string, unknown>)[k] = m[k];
        if (typeof m.safe === "boolean" && s.room) p.room = { ...s.room, safe: m.safe };
        this.patch(p);
        return;
      }
      case "resources": this.patch({ resources: m.state as ResourceState }); return;
      case "jobs": this.patch({ jobs: m.jobs as Job[] }); return;
      case "npc": {
        const npcId = String(m.npcId);
        if (m.phase === "start") {
          this.patch({ live: { npcId, messageId: m.messageId, speaker: String(m.speaker ?? ""), chunks: [], done: false, at: Date.now() }, thinking: null });
        } else if (m.phase === "chunk") {
          const live = s.live && s.live.messageId === m.messageId ? s.live : { npcId, messageId: m.messageId, speaker: "", chunks: [], done: false, at: Date.now() };
          this.patch({ live: { ...live, chunks: [...live.chunks, String(m.text ?? "")] } });
          if (typeof m.audio === "string") audio.play(m.audio, live.speaker || "NPC");
        } else if (m.phase === "end" || m.phase === "cancel") {
          if (s.live && s.live.messageId === m.messageId) this.patch({ live: { ...s.live, done: true } });
        }
        return;
      }
      case "npc.state": {
        const st = String(m.state);
        this.patch({ thinking: st === "thinking" ? { npcId: String(m.npcId), speaker: m.speaker as string | undefined } : null });
        return;
      }
      case "toast": toast(String(m.text), m.level === "error" ? "error" : "info"); return;
      case "error": {
        const text = String(m.text ?? "Something went wrong");
        if (m.ref === "hello") { this.patch({ status: "refused", problem: text }); this.closed = true; }
        else toast(text, "error");
        return;
      }
    }
  }
}

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "party";
