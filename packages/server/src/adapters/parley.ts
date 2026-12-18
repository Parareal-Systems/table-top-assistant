// Parley: the self-hosted talking-character server (LLM + XTTS voices).
//
// We are an ordinary Parley client (docs/PROTOCOL.md in the parley repo):
// - one control WebSocket for character and voice calls;
// - one WebSocket per NPC conversation, as an audio client, whose reply chunks
//   we pass on to everyone in the room;
// - REST for scenarios, the GPU hold (to lend the GPU to the forge) and audio.
//
// The server never sees a browser Origin from us, so its cross-site guard does
// not get in the way, and players' browsers never talk to Parley directly. Only
// where the app runs inside a page does Parley have to be told to let that in.

import WebSocket from "ws";
import { isBreeze, level } from "../voices.ts";

export interface ParleyCfg { enabled: boolean; url: string; voiceUrl: string; llmUrl: string; token: string; narratorVoice: string; clientName: string }

/** `status`: "loaded", "loading", "failed" or "none". `items`: all it has. Hosted ones run at a company, so they always count as loaded. */
export interface ParleyModel {
  current: string | null; status: string; progress: number | null; error?: string | null; selected?: string | null;
  items?: { id: string; status: string; size_gb?: number | null; hosted?: boolean; provider?: string }[];
}

export interface ParleyStatus {
  up: boolean;
  error?: string;
  model: ParleyModel | null;
  hold: { held: boolean; by: string | null; reason: string | null } | null;
  voice: { up: boolean; held?: boolean; breeze?: boolean };
}

export type Frame = { type: string; [k: string]: unknown };

const VERSION = "0.1.0";
/** Parley turns away a client that asks for another one. 2 calls a binding's `atom` its `target`. */
const PROTOCOL = 2;

export class Parley {
  cfg: ParleyCfg;
  private controlConn: Conn | null = null;
  private voicesCache: { at: number; items: string[] } | null = null;

  constructor(cfg: ParleyCfg) { this.cfg = cfg; }

  private headers(json = false): Record<string, string> {
    const h: Record<string, string> = {};
    if (this.cfg.token) h.Authorization = `Bearer ${this.cfg.token}`;
    if (json) h["Content-Type"] = "application/json";
    return h;
  }

  /** Switched off means off: nothing here may reach a Parley that happens to be running. */
  private need(): void { if (!this.cfg.enabled) throw new Error("no Parley is connected"); }

  async rest<T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number; base?: string } = {}): Promise<T> {
    this.need();
    const res = await fetch(`${init.base ?? this.cfg.url}${path}`, {
      method: init.method ?? "GET",
      headers: this.headers(init.body !== undefined),
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? 8000),
    });
    const text = await res.text();
    let data: unknown = text;
    try { data = JSON.parse(text); } catch { /* plain text */ }
    if (!res.ok) {
      const msg = (data as { error?: string })?.error ?? `HTTP ${res.status}`;
      throw Object.assign(new Error(`Parley ${path}: ${msg}`), { status: res.status });
    }
    return data as T;
  }

  private heard = 0;
  async status(): Promise<ParleyStatus> {
    if (!this.cfg.enabled) return { up: false, error: "no Parley is connected", model: null, hold: null, voice: { up: false } };
    try {
      const [models, hold] = await Promise.all([
        this.rest<ParleyModel>("/api/models", { timeoutMs: 3000 }),
        this.rest<{ held: boolean; by: string | null; reason: string | null }>("/api/gpu", { timeoutMs: 3000 }).catch(() => null),
      ]);
      let voiceUp = false, breeze = false;
      try { breeze = (await this.voices(true)).some(isBreeze); voiceUp = true; this.heard = Date.now(); } catch (e) {
        // behind a proxy (Parley on a Mac, say) its voices are at /voice of its own address, not on a port of their own
        const through = `${new URL(this.cfg.url).origin}/voice`;
        if ((e as Error).name !== "TimeoutError" && this.cfg.voiceUrl !== through) {
          const was = this.cfg.voiceUrl;
          this.cfg.voiceUrl = through;
          try { breeze = (await this.voices(true)).some(isBreeze); voiceUp = true; this.heard = Date.now(); return { up: true, model: models, hold, voice: { up: voiceUp, breeze } }; } catch { this.cfg.voiceUrl = was; }
        }
        // it answers late while it speaks or loads a voice: that's busy, not gone
        if ((e as Error).name === "TimeoutError" && Date.now() - this.heard < 90_000) { voiceUp = true; breeze = !!this.voicesCache?.items.some(isBreeze); }
      }
      return { up: true, model: models, hold, voice: { up: voiceUp, breeze } };
    } catch (e) {
      return { up: false, error: (e as Error).message, model: null, hold: null, voice: { up: false } };
    }
  }

  /** Another address: nothing heard from the last one counts any more. */
  moved(): void {
    this.controlConn?.close();
    this.controlConn = this.voicesCache = null;
    this.heard = 0;
  }

  /** Puts one of its models in use, for everybody on this Parley. It answers right away: loading goes on behind it. */
  selectModel(model: string): Promise<ParleyModel> {
    return this.rest<ParleyModel>("/api/models/select", { method: "POST", body: { model }, timeoutMs: 30000 });
  }

  // ---------------------------------------------------------------- GPU lending

  gpuHold(reason: string, ttl: number) {
    return this.rest<{ held: boolean; unloaded: string | null; warning?: string }>("/api/gpu/hold", { method: "POST", body: { by: this.cfg.clientName.slice(0, 40), reason, ttl }, timeoutMs: 120000 });
  }
  gpuRelease() {
    return this.rest<{ held: boolean; reloading: string | null }>("/api/gpu/release", { method: "POST", body: {}, timeoutMs: 15000 });
  }
  /** The voice service's own hold unloads its speech models. It only answers
   *  callers on its own machine, which we are when Parley runs here. */
  voiceHold(reason: string, ttl: number) {
    return this.rest<unknown>("/api/gpu/hold", { base: this.cfg.voiceUrl, method: "POST", body: { by: this.cfg.clientName.slice(0, 40), reason, ttl }, timeoutMs: 60000 });
  }
  voiceRelease() {
    return this.rest<unknown>("/api/gpu/release", { base: this.cfg.voiceUrl, method: "POST", body: {}, timeoutMs: 15000 });
  }

  // ---------------------------------------------------------------- voices

  /** Voice names from the voice service. */
  async voices(fresh = false): Promise<string[]> {
    this.need();
    if (!fresh && this.voicesCache && Date.now() - this.voicesCache.at < 10 * 60_000) return this.voicesCache.items;
    const res = await fetch(`${this.cfg.voiceUrl}/voices`, { headers: this.headers(), signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`voice service: HTTP ${res.status}`);
    const text = await res.text();
    let items: string[];
    try {
      const j = JSON.parse(text) as unknown;
      items = Array.isArray(j) ? j.map(String) : Array.isArray((j as { voices?: unknown[] }).voices) ? (j as { voices: unknown[] }).voices.map(String) : [];
    } catch {
      items = text.split("\n").map((l) => l.trim()).filter(Boolean);
    }
    this.voicesCache = { at: Date.now(), items };
    return items;
  }

  /** Fetches a reply's audio (Parley keeps it only a few hours). */
  async fetchAudio(path: string): Promise<Buffer> {
    this.need();
    if (!/^\/audio\/[\w.-]+\.wav$/.test(path)) throw new Error("bad audio path");
    const res = await fetch(`${this.cfg.url}${path}`, { headers: this.headers(), signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`audio: HTTP ${res.status}`);
    return level(Buffer.from(await res.arrayBuffer()));
  }

  // ---------------------------------------------------------------- characters and scenarios

  private async control(): Promise<Conn> {
    this.need();
    if (this.controlConn?.open) return this.controlConn;
    this.controlConn = await Conn.open(this.cfg, false);
    return this.controlConn;
  }

  /** Creates or updates a character; returns its Parley id. */
  async upsertCharacter(id: number | undefined, fields: Record<string, unknown>): Promise<number> {
    const c = await this.control();
    if (id) {
      const f = await c.request({ type: "character.update", id, fields }, (m) => (m.type === "character" && (m.character as { id: number }).id === id) || (m.type === "error" && m.ref === "character.update"));
      if (f.type !== "error") return id;
      if (f.code !== "not_found") throw new Error(String(f.text));
      // deleted in Parley meanwhile: make it again
    }
    const f = await c.request({ type: "character.create", fields }, (m) => (m.type === "character" && (m.character as { name: string }).name === fields.name) || (m.type === "error" && m.ref === "character.create"));
    if (f.type === "error") throw new Error(String(f.text));
    return (f.character as { id: number }).id;
  }

  /** Everybody and every scene in this Parley, ours or not. */
  async everyone(): Promise<{ characters: { id: number; name: string; tags?: string[] }[]; scenarios: { id: number; name: string }[] }> {
    const [c, s] = await Promise.all([
      this.rest<{ characters?: { id: number; name: string; tags?: string[] }[] }>("/api/characters"),
      this.rest<{ scenarios?: { id: number; name: string }[] }>("/api/scenarios"),
    ]);
    return { characters: c.characters ?? [], scenarios: s.scenarios ?? [] };
  }

  /** False when it's still there, because Parley is asleep or switched off. */
  async forget(kind: "characters" | "scenarios", id: number): Promise<boolean> {
    try { await this.rest(`/api/${kind}/${id}`, { method: "DELETE" }); return true; }
    catch (e) { return (e as { status?: number }).status === 404; }
  }

  async upsertScenario(id: number | undefined, fields: Record<string, unknown>): Promise<number> {
    if (id) {
      try {
        await this.rest(`/api/scenarios/${id}`, { method: "PATCH", body: fields });
        return id;
      } catch (e) {
        if ((e as { status?: number }).status !== 404) throw e;
      }
    }
    const s = await this.rest<{ id: number }>("/api/scenarios", { method: "POST", body: fields });
    return s.id;
  }

  /** Opens a conversation with one character as an audio client. */
  async session(opts: { characterId: number; chatId?: number; scenarioId?: number; target: string; onFrame: (f: Frame) => void }): Promise<Session> {
    this.need();
    const conn = await Conn.open(this.cfg, true);
    const s = new Session(conn, opts.onFrame);
    try {
      await s.start(opts.characterId, opts.chatId, opts.scenarioId, opts.target);
    } catch (e) {
      conn.close();
      throw e;
    }
    return s;
  }

  /** Speaks one line outside any chat (narration), in a character's voice or
   *  the server's default. */
  async speak(text: string, characterId?: number): Promise<{ audio: string; duration: number; text: string }> {
    const c = await this.control();
    const ref = `tts-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const f = await c.request({ type: "tts", text: text.slice(0, 500), character_id: characterId, ref }, (m) => (m.type === "tts.audio" || m.type === "error") && m.ref === ref, 60000);
    if (f.type === "error") throw new Error(String(f.text));
    return { audio: f.audio as string, duration: f.duration as number, text: f.text as string };
  }

  close(): void { this.controlConn?.close(); }
}

/** One WebSocket to Parley, with hello, keep-alive and request matching. */
class Conn {
  ws: WebSocket;
  open = false;
  private waiters: { match: (f: Frame) => boolean; ok: (f: Frame) => void; fail: (e: Error) => void; timer: NodeJS.Timeout }[] = [];
  private listeners: ((f: Frame) => void)[] = [];
  private ping: NodeJS.Timeout | null = null;

  private constructor(ws: WebSocket) { this.ws = ws; }

  static open(cfg: ParleyCfg, audio: boolean): Promise<Conn> {
    const url = `${cfg.url.replace(/^http/, "ws")}/ws${cfg.token ? `?token=${encodeURIComponent(cfg.token)}` : ""}`;
    const ws = new WebSocket(url, { headers: cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {} });
    const conn = new Conn(ws);
    return new Promise((ok, fail) => {
      const t = setTimeout(() => { ws.terminate(); fail(new Error("Parley did not answer")); }, 8000);
      ws.on("error", (e) => { clearTimeout(t); fail(new Error(`Parley: ${e.message}`)); });
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "hello", client: cfg.clientName, version: VERSION, protocol: PROTOCOL, capabilities: { audio: audio ? "wav-http" : false, mic: false } }));
      });
      ws.on("message", (raw) => {
        let f: Frame;
        try { f = JSON.parse(String(raw)) as Frame; } catch { return; }
        if (f.type === "welcome" && !conn.open) {
          conn.open = true;
          clearTimeout(t);
          conn.ping = setInterval(() => conn.send({ type: "ping", t: Date.now() }), 10_000);
          ok(conn);
        }
        if (f.type === "error" && f.code === "unsupported_protocol") { clearTimeout(t); fail(new Error(`Parley protocol mismatch: ${f.text}`)); }
        for (const w of [...conn.waiters]) {
          if (w.match(f)) { clearTimeout(w.timer); conn.waiters.splice(conn.waiters.indexOf(w), 1); w.ok(f); }
        }
        for (const l of conn.listeners) l(f);
      });
      ws.on("close", () => {
        conn.open = false;
        if (conn.ping) clearInterval(conn.ping);
        for (const w of conn.waiters) { clearTimeout(w.timer); w.fail(new Error("Parley closed the connection")); }
        conn.waiters = [];
        for (const l of conn.listeners) l({ type: "closed" });
      });
    });
  }

  send(f: Frame): void { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(f)); }
  on(l: (f: Frame) => void): void { this.listeners.push(l); }
  request(f: Frame, match: (f: Frame) => boolean, timeoutMs = 15000): Promise<Frame> {
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer);
        fail(new Error(`Parley did not answer ${f.type}`));
      }, timeoutMs);
      this.waiters.push({ match, ok, fail, timer });
      this.send(f);
    });
  }
  close(): void { try { this.ws.close(); } catch { /* gone */ } }
}

/** A conversation with one NPC. Reply chunks go to onFrame; we report playback
 *  ourselves, timed by each chunk's duration, because the room's clients play
 *  the audio in step with each other and Parley only needs to know the turn's
 *  timing. */
export class Session {
  chatId = 0;
  private conn: Conn;
  private playhead = 0;
  private timers = new Set<NodeJS.Timeout>();

  constructor(conn: Conn, onFrame: (f: Frame) => void) {
    this.conn = conn;
    conn.on((f) => {
      if (f.type === "reply.chunk" && f.audio) this.schedulePlayback(f.message_id as number, f.index as number, (f.duration as number) ?? 1);
      if (f.type === "reply.cancel") this.clearTimers();
      onFrame(f);
    });
  }

  get open(): boolean { return this.conn.open; }

  async start(characterId: number, chatId: number | undefined, scenarioId: number | undefined, target: string): Promise<void> {
    const ask = (chat: number | "new") => this.conn.request(
      { type: "session.start", chat_id: chat, bindings: [{ role: "main", character_id: characterId, target }], ...(chat === "new" && scenarioId ? { scenario_id: scenarioId } : {}) },
      (m) => m.type === "session.started" || (m.type === "error" && (m.ref === "session.start" || m.code === "not_found")),
    );
    let f = await ask(chatId ?? "new");
    if (f.type === "error" && chatId) f = await ask("new");
    if (f.type === "error") throw new Error(String(f.text));
    this.chatId = f.chat_id as number;
  }

  private schedulePlayback(messageId: number, chunk: number, duration: number): void {
    const now = Date.now();
    const start = Math.max(now + 150, this.playhead);
    const end = start + duration * 1000;
    this.playhead = end;
    const t1 = setTimeout(() => { this.timers.delete(t1); this.conn.send({ type: "playback", message_id: messageId, chunk, state: "started" }); }, start - now);
    const t2 = setTimeout(() => { this.timers.delete(t2); this.conn.send({ type: "playback", message_id: messageId, chunk, state: "finished" }); }, end - now);
    this.timers.add(t1); this.timers.add(t2);
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.playhead = 0;
  }

  say(text: string): void { this.clearTimers(); this.conn.send({ type: "say", text: text.slice(0, 4000) }); }
  sayTopic(topic: string): void { this.conn.send({ type: "event", route: "say", text: topic }); }
  context(key: string, text: string, position: "tail" | "system" = "system"): void { this.conn.send({ type: "context.set", key, text, position }); }
  note(text: string): void { this.conn.send({ type: "event", route: "note", text }); }
  interrupt(): void { this.clearTimers(); this.conn.send({ type: "interrupt" }); }
  close(): void { this.clearTimers(); this.conn.send({ type: "session.stop" }); this.conn.close(); }
}
