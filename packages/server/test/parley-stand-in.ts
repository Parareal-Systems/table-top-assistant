// A stand-in for Parley: the same frames, no models.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import type { ParleyModel } from "../src/adapters/parley.ts";

/** Parley, as far as this app uses it. */
export class ParleyStandIn {
  characters = new Map<number, string>();
  scenarios = new Map<number, string>();
  asleep = false;
  spoken: string[] = [];
  voices = ["Claribel Dervla", "clone: Warm_Low.wav", "trained: Somebody", "breeze: Somebody", "breeze: Irish_Deep", "breeze: Low_Storyteller", "breeze: Scottish_Lilting", "breeze: Warm_Friendly", "breeze: Wren"];
  /** What each character was given to speak with, and who was asked to read a line. */
  parts = new Map<number, { voice: string | null; fx: string | null }>();
  read: { text: string; by: number }[] = [];
  /** What its language model is asked, and what it says, one answer after another. */
  asked: string[] = [];
  answers: string[] = [];
  /** What each character in a chat is called by the app. */
  targets: string[] = [];
  /** Its language models. One that's picked loads for as many questions as `slow`, and one in `broken` never does. */
  model: ParleyModel = { current: "stand-in", status: "loaded", progress: null, error: null, items: [{ id: "stand-in", status: "loaded", size_gb: 5.3 }] };
  slow = 1;
  broken = new Set<string>();
  picked: string[] = [];
  private left = 0;
  private models(): ParleyModel {
    const m = this.model, it = m.items!.find((i) => i.id === m.current);
    if (m.status === "loading" && it && --this.left < 0) { const bad = this.broken.has(it.id); it.status = m.status = bad ? "failed" : "loaded"; m.progress = null; m.error = bad ? `could not load '${it.id}'` : null; }
    return m;
  }
  /** The last number it gave out. */
  n = 100;
  /** Tags of each character, as its card says. */
  tags = new Map<number, string[]>();
  url = "";
  private open: { http: Server; wss: WebSocketServer }[] = [];
  private token: string;
  constructor(token = "") { this.token = token; }
  private listener(): Server {
    return createServer((req, res) => {
      const say = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const path = req.url ?? "", one = /^\/api\/(characters|scenarios)\/(\d+)$/.exec(path);
      let text = "";
      req.on("data", (d) => { text += d; });
      req.on("end", () => {
        if (this.asleep) return say(503, { error: "asleep" });
        if (this.token && req.headers.authorization !== `Bearer ${this.token}`) return say(401, { error: "This needs the token" });
        if (path === "/api/characters") return say(200, { characters: [...this.characters].map(([id, name]) => ({ id, name, tags: this.tags.get(id) ?? [] })) });
        if (path === "/api/scenarios" && req.method === "GET") return say(200, { scenarios: [...this.scenarios].map(([id, name]) => ({ id, name })) });
        if (path === "/v1/chat/completions") { this.asked.push((JSON.parse(text) as { messages: { content: string }[] }).messages[0]!.content); return say(200, { choices: [{ message: { content: this.answers.shift() ?? "" } }] }); }
        if (path === "/voices") return say(200, this.voices);
        if (path === "/api/models") return say(200, this.models());
        if (path === "/api/models/select") {
          const id = (JSON.parse(text) as { model: string }).model, m = this.model, it = m.items!.find((i) => i.id === id);
          if (!it) return say(404, { error: `There is no model '${id}'.`, code: "not_found" });
          this.picked.push(id);
          if (it.status !== "loaded") { for (const i of m.items!) if (!i.hosted) i.status = "unloaded"; it.status = "loading"; this.left = this.slow; }
          Object.assign(m, { current: id, status: it.status, progress: null, error: null });
          return say(200, m);
        }
        if (path === "/api/gpu") return say(200, { held: false, by: null, reason: null });
        if (path === "/api/scenarios" && req.method === "POST") { const id = ++this.n; this.scenarios.set(id, (JSON.parse(text) as { name: string }).name); return say(200, { id }); }
        if (one) {
          const all = this[one[1] as "characters" | "scenarios"], id = Number(one[2]);
          if (!all.has(id)) return say(404, { error: `There is no ${one[1]!.slice(0, -1)} ${id}.`, code: "not_found" });
          if (req.method === "DELETE") all.delete(id);
          return say(200, { ok: true });
        }
        if (path.startsWith("/audio/")) { res.writeHead(200, { "content-type": "audio/wav" }); return res.end(Buffer.alloc(44)); }
        say(404, { error: "Not Found" });
      });
    });
  }
  private frame(ws: WebSocket, f: Record<string, unknown>): void {
    const send = (m: unknown) => ws.send(JSON.stringify(m));
    const line = (kind: string, text: string) => {
      const message_id = ++this.n;
      this.spoken.push(text);
      send({ type: "reply.start", message_id, kind, speaker: "them" });
      send({ type: "reply.chunk", message_id, index: 0, text, audio: `/audio/${message_id}.wav`, duration: 0.1 });
      send({ type: "reply.end", message_id, text, speaker: "them" });
    };
    if (f.type === "hello") send(f.protocol === 2 ? { type: "welcome", protocol: 2 } : { type: "error", code: "unsupported_protocol", text: `This server speaks Parley protocol 2; the client asked for ${String(f.protocol)}.`, ref: "hello" });
    if (f.type === "tts") { this.read.push({ text: String(f.text), by: Number(f.character_id) }); send({ type: "tts.audio", ref: f.ref, audio: `/audio/${++this.n}.wav`, duration: 0.1, text: f.text }); }
    if (f.type === "character.create") { const id = ++this.n, { name, tags, voice } = f.fields as { name: string; tags?: string[]; voice: { voice: string | null; fx: string | null } }; this.characters.set(id, name); this.tags.set(id, tags ?? []); this.parts.set(id, voice); send({ type: "character", character: { id, name } }); }
    if (f.type === "character.update" && this.characters.has(Number(f.id))) this.parts.set(Number(f.id), (f.fields as { voice: { voice: string | null; fx: string | null } }).voice);
    if (f.type === "character.update") send(this.characters.has(Number(f.id)) ? { type: "character", character: { id: f.id, name: this.characters.get(Number(f.id)) } } : { type: "error", code: "not_found", text: `There is no character ${String(f.id)}.`, ref: "character.update" });
    if (f.type === "session.start") { this.targets.push(...(f.bindings as { target?: string }[]).map((b) => b.target ?? "")); send({ type: "session.started", chat_id: ++this.n }); if (f.chat_id === "new") line("greeting", "The first line of the card."); }
    if (f.type === "say") line("reply", "That's a good question, that is.");
  }
  /** Each test that moves between Parleys has them on loopback addresses of their
   *  own: the voices are looked for on the same host, where a real one may be. */
  async start(host = "127.0.0.1"): Promise<string> {
    const http = this.listener(), wss = new WebSocketServer({ server: http });
    wss.on("connection", (ws) => ws.on("message", (raw) => this.frame(ws, JSON.parse(String(raw)) as Record<string, unknown>)));
    this.open.push({ http, wss });
    await new Promise<void>((ok) => http.listen(0, host, ok));
    const at = `http://${host}:${(http.address() as AddressInfo).port}`;
    return (this.url ||= at) && at;
  }
  stop(): void { for (const { http, wss } of this.open) { for (const c of wss.clients) c.terminate(); wss.close(); http.close(); http.closeAllConnections(); } }
}
