// A player without a screen: joins a table over the WebSocket, sees only what
// the server sends a player, and plays with simple tactics.

import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { buildSheet, cellsApart, checkAction, checkTarget, clearLine, levelPlan, moveField, type Character, type Fighter, type MapDoc, type Npc, type QuestLine, type Ruleset, type SheetAction, type TurnState } from "@tta/engine";
import { buildSamples } from "./bundles.ts";

const ROOT = resolve(import.meta.dirname, "../../..");

export class TestServer {
  port = 18000 + Math.floor(Math.random() * 20000);
  dir = mkdtempSync(join(tmpdir(), "tta-test-"));
  private proc!: ChildProcess;
  out = "";
  get url() { return `http://127.0.0.1:${this.port}`; }
  get bundles() { return join(this.dir, "bundles"); }
  async start(env: Record<string, string> = {}, samples = true): Promise<this> {
    if (samples) await buildSamples(this.bundles);
    this.proc = spawn("node", [join(ROOT, "packages/server/src/main.ts")], { cwd: ROOT, env: { ...process.env, TTA_PORT: String(this.port), TTA_HOST: "127.0.0.1", TTA_DATA_DIR: this.dir, TTA_BUNDLES_DIR: this.bundles, TTA_PARLEY_ENABLED: "0", TTA_FORGE_MODE: "mock", TTA_PACE: "0", ...env } });
    this.proc.stdout!.on("data", (d) => { this.out += d; });
    this.proc.stderr!.on("data", (d) => { this.out += d; });
    for (let i = 0; i < 150; i++) {
      try { if ((await fetch(`${this.url}/api/health`)).ok) return this; } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the server didn't start:\n${this.out}`);
  }
  private async quit(): Promise<void> {
    const gone = new Promise((r) => this.proc.once("exit", r));
    this.proc.kill("SIGTERM");
    await gone;
  }
  /** Off and on again, with everything it had stored. */
  async restart(env: Record<string, string> = {}): Promise<this> { await this.quit(); return this.start(env, false); }
  async stop(): Promise<void> {
    await this.quit();
    rmSync(this.dir, { recursive: true, force: true });
  }
  async api<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
    const r = await fetch(this.url + path, body === undefined ? {} : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json() as T & { error?: string };
    if (!r.ok) throw new Error(`${path}: ${j.error ?? r.status}`);
    return j;
  }
}

type View = Npc & { ask: { key: string; ask: string; done: boolean; reveals: boolean }[]; stand?: { stage: string; trust: number; trustNeeded: number; need?: string; task?: string; give?: string; canGive?: boolean }; here: boolean };
type QuestView = QuestLine & { options: { from: string; to: string; label: string }[] };

export class Bot {
  ws!: WebSocket;
  you!: { id: string };
  worldId = "";
  room!: { mapId?: string; fight: { title: string; turn: TurnState | null } | null; safe: boolean; activeNpcId?: string | null; lobby?: boolean; members: { id: string; name: string; online: boolean }[]; initiative: { round: number; entries: { name: string }[] }; clocks?: { label: string; left: number }[]; retry?: { id: string; title: string }[] };
  ruleset!: Ruleset; map!: MapDoc; npcs: View[] = []; quests: QuestView[] = []; party: Character[] = []; log: { type: string; by: string; text: string; audio?: { url: string; duration: number }[] }[] = [];
  errors: string[] = []; prompt: { id: string; options: { key: string }[] } | null = null;
  /** Everything the server ever sent, to look for leaks. */
  raw: string[] = [];
  file: unknown;
  private tick = 0;
  /** Which kind of message each of `errors` answers. */
  private refs: string[] = [];
  private pings = 0;
  private ponged = 0;
  private waiters: (() => void)[] = [];

  async join(url: string, room: string, name = "Robin"): Promise<this> {
    this.ws = new WebSocket(`${url.replace("http", "ws")}/ws`);
    await new Promise((ok, no) => { this.ws.once("open", ok); this.ws.once("error", no); });
    this.ws.on("message", (d) => this.on(String(d)));
    this.send({ t: "hello", room, name });
    await this.until(() => !!this.you, "welcome");
    return this;
  }
  send(m: Record<string, unknown>): void { this.ws.send(JSON.stringify(m)); }
  private on(s: string): void {
    this.raw.push(s);
    const m = JSON.parse(s);
    this.tick++;
    if (m.t === "welcome") { this.worldId = m.world.id; this.you = m.you; this.room = m.room; this.ruleset = m.ruleset; this.map = m.map; this.npcs = m.npcs; this.quests = m.quests; this.party = m.party; this.log = m.log; }
    if (m.t === "room") Object.assign(this.room, m.room);
    if (m.t === "map") this.map = m.map;
    if (m.t === "party") this.party = m.characters;
    if (m.t === "world") for (const k of ["npcs", "quests", "ruleset"] as const) if (m[k]) (this as Record<string, unknown>)[k] = m[k];
    if (m.t === "log") this.log.push(m.entry);
    if (m.t === "error") { this.errors.push(m.text); this.refs.push(m.ref); }
    if (m.t === "pong") this.ponged = m.at;
    if (m.t === "prompt") { this.prompt = m.prompt; if (m.prompt) this.send({ t: "pc.react", id: m.prompt.id, key: m.prompt.options[0].key }); }
    if (m.t === "party.file") this.file = m.file;
    for (const w of this.waiters.splice(0)) w();
  }
  async until(ok: () => boolean, what: string, ms = 8000): Promise<void> {
    const end = Date.now() + ms;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`waited too long for ${what}; last: ${this.errors.slice(-2).join(" / ")} | ${this.log.slice(-4).map((l) => l.text).join(" / ")}`);
      await new Promise<void>((r) => { const t = setTimeout(r, 100); this.waiters.push(() => { clearTimeout(t); r(); }); });
    }
  }
  /** Sends and waits for the answer to settle. Returns this action's error, if any. */
  async do(m: Record<string, unknown>): Promise<string | null> {
    const e = this.errors.length, at = ++this.pings;
    this.send(m);
    // the server takes messages in order, so once it answers the ping it has started on this one, however slow it is
    this.send({ t: "ping", at });
    await this.until(() => this.ponged >= at, `the server to take ${m.t}`);
    // some actions go on a little longer: wait until it's quiet
    let last = -1;
    const end = Date.now() + 3000;
    while (Date.now() < end) { await new Promise((r) => setTimeout(r, 15)); if (this.tick === last) break; last = this.tick; }
    // an earlier action's error can still come in now, and isn't this one's
    return this.errors.find((_, i) => i >= e && this.refs[i] === m.t) ?? null;
  }
  get mine(): Character[] { return this.party.filter((c) => c.inParty); }
  npc(name: string): View { const n = this.npcs.find((x) => x.name.startsWith(name)); if (!n) throw new Error(`${name} isn't known yet`); return n; }
  get here(): string { return this.quests[0]!.state.current[0]!; }
  get node() { return this.quests[0]!.nodes.find((n) => n.id === this.here)!; }

  async go(to: string): Promise<void> {
    const e = await this.do({ t: "quest.advance", questId: this.quests[0]!.id, to });
    if (e) throw new Error(`can't go to ${to} from ${this.here}: ${e}; open: ${this.quests[0]!.options.map((o) => o.to).join()}`);
    await this.until(() => this.here === to, `arriving at ${to}`);
  }
  async tryChecks(): Promise<void> {
    for (let i = 0; i < 12; i++) {
      const k = (this.node.checks ?? []).find((c) => this.mine.some((p) => !(c as unknown as { tried: string[] }).tried.includes(p.id)));
      if (!k) return;
      const who = this.mine.find((p) => !(k as unknown as { tried: string[] }).tried.includes(p.id))!;
      const e = await this.do({ t: "node.check", nodeId: this.here, checkId: k.id, charId: who.id });
      if (e) throw new Error(`${k.id}: ${e}`);
    }
  }
  /** Goes up every level on offer, taking the recommended picks. */
  async levelUp(): Promise<number> {
    let n = 0;
    for (const c of this.mine) for (let i = 0; i < 4; i++) {
      const ch = this.party.find((x) => x.id === c.id)!;
      if (!buildSheet(this.ruleset, ch).canLevel) break;
      const plan = levelPlan(this.ruleset, ch);
      const picks: Record<string, string[]> = {};
      for (const k of plan.choices) picks[k.key] = recommended(k);
      const e = await this.do({ t: "pc.level", charId: ch.id, picks });
      if (e) throw new Error(`${ch.name}: ${e} ${JSON.stringify(picks)}`);
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- fighting

  private fighters(): Fighter[] {
    return this.map.tokens.filter((t) => t.charId || (t.monster && !t.idle)).map((t) => {
      const ch = t.charId ? this.party.find((c) => c.id === t.charId) : undefined;
      const monster = t.monster ? this.ruleset.bestiary!.find((b) => b.key === t.monster) : undefined;
      return { id: t.id, name: t.name, side: ch || t.side === "friend" ? "party" : "foe", x: t.x, y: t.y, size: t.size, hp: t.hp ?? 0, maxHp: t.maxHp ?? 0, tempHp: 0, effects: t.effects ?? [], conditions: t.conditions ?? [], ch, monster } as Fighter;
    });
  }

  /** Fights until it's over. Returns true for a win. */
  async fight(): Promise<boolean> {
    const e = await this.do({ t: "fight.start", nodeId: this.here });
    if (e) throw new Error(`fight.start: ${e}`);
    const node = this.here;
    await this.finish();
    return !this.node.encounter && this.here === node;
  }
  /** Plays whatever fight is on to its end. */
  async finish(): Promise<void> {
    for (let i = 0; i < 400 && this.room.fight; i++) {
      await this.until(() => !this.room.fight || !!this.room.fight.turn, "a turn", 15000);
      const turn = this.room.fight?.turn;
      if (!turn) break;
      await this.playTurn(turn);
    }
    if (this.room.fight) throw new Error("the fight never ended");
    await this.do({ t: "ping" });
  }
  said(text: string | RegExp): boolean { return this.log.some((l) => (typeof text === "string" ? l.text.includes(text) : text.test(l.text))); }

  private async playTurn(turn: TurnState): Promise<void> {
    const rs = this.ruleset, id = turn.charId!;
    if (turn.deathSave === "pending") { await this.do({ t: "pc.deathsave", charId: id }); return; }
    for (let step = 0; step < 8; step++) {
      const now = this.room.fight?.turn;
      if (!now || now.charId !== id) return;
      const all = this.fighters(), f = all.find((x) => x.ch?.id === id)!;
      if (f.hp <= 0) break;
      const sheet = buildSheet(rs, f.ch!), foes = all.filter((x) => x.side === "foe" && x.hp > 0), hurt = all.filter((x) => x.side === "party" && x.hp < x.maxHp * 0.45).sort((a, b) => a.hp - b.hp);
      const usable = sheet.actions.filter((a) => checkAction(rs, f, a, now, sheet, { foes, seen: true }).ok);
      const can = (a: SheetAction, t: Fighter) => checkTarget(rs, f, a, t, { clear: clearLine(this.map, f, t) }).ok;
      const heal = hurt.length ? usable.find((a) => a.effect.heal && (a.target === "self" ? f.hp < f.maxHp * 0.45 : a.target === "ally" && can(a, hurt[0]!))) : undefined;
      const hits = usable.filter((a) => a.target === "foe" && (a.effect.damage || a.effect.attack || a.weapon)).sort((a, b) => worth(b) - worth(a));
      let sent = false;
      if (heal) { sent = !(await this.do({ t: "pc.act", charId: id, action: heal.key, targets: heal.target === "self" ? [] : [hurt[0]!.id] })); }
      if (!sent) for (const a of hits) {
        const ts = foes.filter((t) => can(a, t)).sort((x, y) => x.hp - y.hp).slice(0, a.targets ?? 1);
        if (ts.length) { sent = !(await this.do({ t: "pc.act", charId: id, action: a.key, targets: ts.map((t) => t.id) })); if (sent) break; }
      }
      if (sent) continue;
      // nothing in reach: walk to the nearest foe
      const cell = rs.grid.cellDistance, budget = Math.floor(now.move / cell);
      if (!foes.length || budget <= 0 || !hits.length) break;
      const at = (p: { x: number; y: number }) => p.y * this.map.width + p.x;
      const blocked = new Set(all.filter((x) => x !== f && x.hp > 0).map(at));
      const near = moveField(this.map, f, budget, blocked);
      const target = foes.sort((a, b) => cellsApart(f.grid, a, f) - cellsApart(f.grid, b, f))[0]!;
      const back = moveField(this.map, target, 80, new Set([...blocked].filter((k) => k !== at(target))));
      const best = [...near.cost.keys()].filter((k) => !blocked.has(k)).sort((a, b) => (back.cost.get(a) ?? 999) - (back.cost.get(b) ?? 999))[0];
      if (best === undefined || best === at(f) || (back.cost.get(best) ?? 999) >= (back.cost.get(at(f)) ?? 999)) break;
      if (await this.do({ t: "pc.move", charId: id, x: best % this.map.width, y: Math.floor(best / this.map.width) })) break;
    }
    if (this.room.fight?.turn?.charId === id && this.room.fight.turn.deathSave !== "pending") await this.do({ t: "turn.end" });
  }

  /** Fights, and after a defeat rests and tries again, as a player would. */
  async win(tries = 6): Promise<number> {
    for (let i = 1; i <= tries; i++) {
      if (await this.fight()) return i;
      await this.do({ t: "party.rest", kind: this.room.safe ? "long" : "short" });
    }
    throw new Error(`lost ${this.node.title} ${tries} times`);
  }
  close(): void { this.ws.close(); }
}

const worth = (a: SheetAction) => (a.level ? 2 : 0) + (a.slot === "bonus" || a.slot === "order" || a.slot === "quick" ? 5 : 0) + (a.weapon ? 3 : 1) + (a.effect.perSlot ? 1 : 0);

export function recommended(k: { pick: number; recommended?: string[]; options: { key: string }[] }): string[] {
  const keys = k.options.map((o) => o.key), first = (k.recommended ?? []).filter((x) => keys.includes(x));
  return [...new Set([...first, ...keys])].slice(0, k.pick);
}

// ---------------------------------------------------------------- things a player does at the start of every campaign

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

/** Picks a ready-made hero, changes nothing, and starts the story. */
export async function hero(bot: Bot, name: string): Promise<void> {
  const ch = bot.party.find((c) => c.name.includes(name))!;
  for (const m of [{ t: "pc.claim", charId: ch.id }, { t: "pc.ready", charId: ch.id }, ...(bot.room.lobby ? [{ t: "lobby.begin" }] : [])]) { const e = await bot.do(m); if (e) throw new Error(`${m.t}: ${e}`); }
  await bot.until(() => bot.quests[0]?.state.status === "active" && !!bot.node, "the story to begin");
}
/** Talks to the recruit until the need comes out, checking it never leaks early. */
export async function findNeed(bot: Bot, name: string, secret: RegExp): Promise<void> {
  await bot.do({ t: "npc.open", npcId: bot.npc(name).id });
  for (let i = 0; i < 12 && bot.npc(name).stand!.stage !== "needs"; i++) {
    const n = bot.npc(name);
    if (!n.ask.find((a) => a.reveals) && bot.raw.some((r) => secret.test(r))) throw new Error(`${name}'s need leaked before it was found out`);
    const next = n.ask.find((a) => a.reveals) ?? n.ask.find((a) => !a.done);
    await bot.do(next ? { t: "npc.ask", npcId: n.id, key: next.key } : { t: "npc.say", npcId: n.id, text: "You can take your time, we are happy to sit here with you" });
  }
  const s = bot.npc(name).stand!;
  if (s.stage !== "needs" || !s.task) throw new Error(`${name} never said what they need (${s.stage})`);
}
export async function recruit(bot: Bot, name: string): Promise<void> {
  const n = bot.npc(name);
  if (!n.stand!.canGive) throw new Error(`${name}'s need can't be met yet`);
  for (const t of ["recruit.give", "recruit.join"]) { const e = await bot.do({ t, npcId: n.id }); if (e) throw new Error(`${t}: ${e}`); }
  if (bot.npc(name).stand!.stage !== "joined" || !bot.mine.some((c) => c.kind === "companion" && c.name.startsWith(name))) throw new Error(`${name} didn't join`);
}
