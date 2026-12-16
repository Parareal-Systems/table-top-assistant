// Talks to a stand-in for Parley: the same frames, no models. It covers what
// the other tests can't, because they play with the voices switched off.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { Npc } from "@tta/engine";
import { WebSocketServer, type WebSocket } from "ws";
import { Parley } from "../src/adapters/parley.ts";
import { loadConfig, parleyAt } from "../src/config.ts";
import { level } from "../src/voices.ts";
import { Bot, TestServer, hero } from "./bot.ts";

/** Parley, as far as this app uses it. */
class StandIn {
  characters = new Map<number, string>();
  scenarios = new Map<number, string>();
  asleep = false;
  spoken: string[] = [];
  voices = ["Claribel Dervla", "clone: Warm_Low.wav", "trained: Somebody", "breeze: Somebody", "breeze: Irish_Deep", "breeze: Low_Storyteller", "breeze: Scottish_Lilting", "breeze: Warm_Friendly", "breeze: Wren"];
  /** What each character was given to speak with, and who was asked to read a line. */
  parts = new Map<number, { voice: string | null; fx: string | null }>();
  read: { text: string; by: number }[] = [];
  private n = 100;
  private http: Server;
  private wss: WebSocketServer;
  constructor() {
    this.http = createServer((req, res) => {
      const say = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      const path = req.url ?? "", one = /^\/api\/(characters|scenarios)\/(\d+)$/.exec(path);
      let text = "";
      req.on("data", (d) => { text += d; });
      req.on("end", () => {
        if (this.asleep) return say(503, { error: "asleep" });
        if (path === "/voices") return say(200, this.voices);
        if (path === "/api/models") return say(200, { current: "stand-in", status: "loaded", progress: null });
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
    this.wss = new WebSocketServer({ server: this.http });
    this.wss.on("connection", (ws) => ws.on("message", (raw) => this.frame(ws, JSON.parse(String(raw)) as Record<string, unknown>)));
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
    if (f.type === "hello") send({ type: "welcome" });
    if (f.type === "tts") { this.read.push({ text: String(f.text), by: Number(f.character_id) }); send({ type: "tts.audio", ref: f.ref, audio: `/audio/${++this.n}.wav`, duration: 0.1, text: f.text }); }
    if (f.type === "character.create") { const id = ++this.n, { name, voice } = f.fields as { name: string; voice: { voice: string | null; fx: string | null } }; this.characters.set(id, name); this.parts.set(id, voice); send({ type: "character", character: { id, name } }); }
    if (f.type === "character.update" && this.characters.has(Number(f.id))) this.parts.set(Number(f.id), (f.fields as { voice: { voice: string | null; fx: string | null } }).voice);
    if (f.type === "character.update") send(this.characters.has(Number(f.id)) ? { type: "character", character: { id: f.id, name: this.characters.get(Number(f.id)) } } : { type: "error", code: "not_found", text: `There is no character ${String(f.id)}.`, ref: "character.update" });
    if (f.type === "session.start") { send({ type: "session.started", chat_id: ++this.n }); if (f.chat_id === "new") line("greeting", "The first line of the card."); }
    if (f.type === "say") line("reply", "That's a good question, that is.");
  }
  async start(): Promise<string> { await new Promise<void>((ok) => this.http.listen(0, "127.0.0.1", ok)); return `http://127.0.0.1:${(this.http.address() as AddressInfo).port}`; }
  stop(): void { for (const c of this.wss.clients) c.terminate(); this.wss.close(); this.http.close(); this.http.closeAllConnections(); }
}

const parley = new StandIn(), server = new TestServer();
before(async () => { const url = await parley.start(); await server.start({ TTA_PARLEY_ENABLED: "1", TTA_PARLEY_URL: url, TTA_PARLEY_VOICE_URL: url, TTA_PARLEY_LLM_URL: `${url}/v1` }); });
after(async () => { await server.stop(); parley.stop(); });

const wait = async (ok: () => boolean | Promise<boolean>, what: string) => { for (let i = 0; i < 80; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`never happened: ${what}`); };
const del = (path: string) => fetch(server.url + path, { method: "DELETE" });

test("people talk through Parley, and leave it when they're deleted", { timeout: 60_000 }, async () => {
  await wait(async () => (await server.api<{ resources?: unknown }>("/api/health")) && server.out.includes("Parley: up"), "Parley is found");
  const t = await server.api<{ room: string; worldId: string }>("/api/campaigns/drowned-bell/play", {});
  const bot = await new Bot().join(server.url, t.room);
  await hero(bot, "Kestrel");
  const people = () => server.api<Npc[]>(`/api/worlds/${t.worldId}/npcs`), marta = async () => (await people()).find((n) => n.name.startsWith("Marta"))!;
  const lines = () => bot.log.filter((l) => l.type === "npc").map((l) => l.text);

  // one greeting, though Parley says the card's first line as well
  await bot.do({ t: "npc.open", npcId: bot.npc("Marta").id });
  await wait(() => parley.spoken.includes("The first line of the card."), "the chat is open");
  await bot.do({ t: "npc.say", npcId: bot.npc("Marta").id, text: "What's under the floor?" });
  await wait(() => lines().includes("That's a good question, that is."), "an answer");
  assert.equal(lines().length, 2, lines().join(" | "));
  assert.ok(!bot.raw.some((m) => m.includes("The first line of the card.")), "the second greeting isn't played either");

  // somebody deleted inside Parley is made again
  const first = (await marta()).parleyId!;
  assert.ok(parley.characters.has(first));
  parley.characters.delete(first); parley.scenarios.delete((await marta()).parleyScenarioId!);
  const again = await server.api<Npc>(`/api/npcs/${(await marta()).id}/sync`, {});
  assert.notEqual(again.parleyId, first);
  assert.ok(parley.characters.has(again.parleyId!) && parley.scenarios.has(again.parleyScenarioId!));

  // deleting the world while Parley sleeps: it's tidied up the next time somebody speaks
  bot.close();
  parley.asleep = true;
  assert.equal((await del(`/api/worlds/${t.worldId}`)).status, 204);
  assert.ok(parley.characters.has(again.parleyId!));
  parley.asleep = false;
  const t2 = await server.api<{ room: string; worldId: string }>("/api/campaigns/drowned-bell/play", {});
  const dagny = (await server.api<Npc[]>(`/api/worlds/${t2.worldId}/npcs`)).find((n) => n.name.startsWith("Dagny"))!;
  await server.api(`/api/npcs/${dagny.id}/sync`, {});
  await wait(() => !parley.characters.has(again.parleyId!) && !parley.scenarios.has(again.parleyScenarioId!), "the leftovers are gone");
  assert.deepEqual([...parley.characters.values()].filter((n) => n !== "Table Narrator"), [dagny.name]);

  // and at once when it's awake
  await del(`/api/worlds/${t2.worldId}`);
  await wait(() => [...parley.characters.values()].every((n) => n === "Table Narrator") && !parley.scenarios.size, "nobody but the narrator is left in Parley");
});

test("asking for somebody twice at once still makes them once", { timeout: 60_000 }, async () => {
  const t = await server.api<{ room: string; worldId: string }>("/api/campaigns/drowned-bell/play", {});
  const bot = await new Bot().join(server.url, t.room);
  await hero(bot, "Kestrel");
  const marta = bot.npc("Marta").id, named = () => [...parley.characters.values()].filter((n) => n.startsWith("Marta")).length, before = parley.spoken.length;
  await Promise.all([bot.do({ t: "npc.open", npcId: marta }), bot.do({ t: "npc.say", npcId: marta, text: "Evening, Marta." }), server.api(`/api/npcs/${marta}/sync`, {}), server.api(`/api/npcs/${marta}/sync`, {})]);
  await wait(() => bot.log.some((l) => l.type === "npc" && l.text === "That's a good question, that is."), "an answer");
  assert.equal(named(), 1);
  assert.equal(parley.scenarios.size, 1);
  assert.equal(parley.spoken.slice(before).filter((x) => x === "The first line of the card.").length, 1, "one conversation, not two");

  // deleted while Parley is still making somebody: they don't come back
  const dagny = (await server.api<Npc[]>(`/api/worlds/${t.worldId}/npcs`)).find((n) => n.name.startsWith("Dagny"))!.id, making = server.api(`/api/npcs/${dagny}/sync`, {}).catch(() => "gone");
  await del(`/api/worlds/${t.worldId}`);
  await making;
  bot.close();
  await wait(() => [...parley.characters.values()].every((n) => n === "Table Narrator") && !parley.scenarios.size, "nobody is left in Parley");
});

test("only Breeze voices are used, with effects for those who aren't quite people", { timeout: 60_000 }, async () => {
  const t = await server.api<{ room: string; worldId: string }>("/api/campaigns/lantern-road/play", {});
  const npcs = () => server.api<Npc[]>(`/api/worlds/${t.worldId}/npcs`), sync = (id: string) => server.api<Npc>(`/api/npcs/${id}/sync`, {});
  const find = async (name: string) => (await npcs()).find((n) => n.name.startsWith(name))!;
  const part = (n: Npc) => parley.parts.get(n.parleyId!);

  // the campaign says who sounds like what
  assert.deepEqual(part(await sync((await find("Pip")).id)), { voice: "breeze: Wren", fx: "tiny" });
  // Bracken's voice isn't in this Parley: another woman's is found, and she stays big and old
  assert.deepEqual(part(await sync((await find("Old Mother")).id)), { voice: "breeze: Warm_Friendly", fx: "bigger+elder" });

  // somebody new is cast by what they are, and never with a voice that's somebody's own recording
  const make = (n: Partial<Npc>) => server.api<Npc>(`/api/worlds/${t.worldId}/npcs`, n);
  assert.deepEqual(part(await sync((await make({ name: "Skrit", ancestry: "giant rat", casting: { sex: "man", age: 30 } })).id)), { voice: "breeze: Scottish_Lilting", fx: "tiny" });
  const og = await sync((await make({ name: "Og", ancestry: "hill giant", casting: { sex: "man", age: 60 } })).id);
  assert.deepEqual(part(og), { voice: "breeze: Irish_Deep", fx: "bigger+deeper" }, "he shares the heron's voice, but not his effect, and 'giant' would swallow the words");
  // a game from before has voices of another kind: the same recording's Breeze voice, or a new one
  assert.equal(part(await sync((await make({ name: "Old save", voice: "clone: Somebody.wav" })).id))?.voice, "breeze: Somebody");
  assert.equal(part(await sync((await make({ name: "Her", appearance: "She is tall.", voice: "Claribel Dervla" })).id))?.voice?.startsWith("breeze: W"), true);

  // the DM's own choice goes straight to Parley
  await fetch(`${server.url}/api/npcs/${og.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ voice: "breeze: Somebody", fx: "none" }) });
  await wait(() => part(og)?.voice === "breeze: Somebody" && part(og)?.fx === null, "the choice arrives");

  // the story is read by the narrator, also while somebody is talking
  const bot = await new Bot().join(server.url, t.room);
  await hero(bot, "Dame Juniper");
  await bot.do({ t: "npc.open", npcId: bot.npc("Pip").id });
  await wait(() => bot.log.some((l) => l.type === "npc" && !!l.audio?.length), "Pip is heard");
  await server.api(`/api/parley/preview`, { text: "The lamps go out." }).catch(() => undefined); // answers with sound, not JSON
  const teller = [...parley.characters].find(([, n]) => n === "Table Narrator")![0];
  assert.deepEqual(parley.parts.get(teller), { voice: "breeze: Low_Storyteller", fx: null });
  assert.equal(parley.read.find((l) => l.text === "The lamps go out.")?.by, teller);
  bot.close();
  await del(`/api/worlds/${t.worldId}`);
});

test("a voice service that's slow to answer is busy, not gone", async (t) => {
  let voices: () => Promise<Response> = async () => Response.json(["breeze: Wren"]);
  t.mock.method(globalThis, "fetch", (url: string | URL) => (String(url).endsWith("/voices") ? voices() : Promise.resolve(Response.json({ current: "m", status: "loaded", progress: null, held: false, by: null, reason: null }))));
  const p = new Parley({ ...loadConfig().parley, enabled: true }), voice = async () => (await p.status()).voice, late = () => Promise.reject(new DOMException("too late", "TimeoutError"));
  const up = { up: true, breeze: true }, down = { up: false, breeze: false };
  voices = late;
  assert.deepEqual(await voice(), down, "never heard from");
  voices = async () => Response.json(["breeze: Wren"]);
  assert.deepEqual(await voice(), up);
  voices = late;
  assert.deepEqual(await voice(), up);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 120_000);
  assert.deepEqual(await voice(), down, "two minutes is more than busy");
  voices = async () => Response.json(["breeze: Wren"]);
  assert.deepEqual(await voice(), up);
  voices = () => Promise.reject(new TypeError("connection refused"));
  assert.deepEqual(await voice(), down, "stopped");
});

test("lines of every loudness come out alike", () => {
  const wav = (loud: number) => { const b = Buffer.alloc(44 + 3200); b.write("RIFF", 0); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(3200, 40); for (let i = 0; i < 1600; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * loud * 32767), 44 + i * 2); return b; };
  const peak = (b: Buffer) => { let p = 0; for (let i = 44; i < b.length; i += 2) p = Math.max(p, Math.abs(b.readInt16LE(i)) / 32768); return p; };
  const quiet = peak(level(wav(0.06))), loud = peak(level(wav(0.6)));
  assert.ok(Math.abs(quiet - loud) < 0.02, `${quiet} and ${loud}`);
  assert.equal(level(Buffer.from("not a sound at all, but long enough to look at it twice")).toString().slice(0, 5), "not a");
});

test("one address finds all of Parley", () => {
  assert.deepEqual(parleyAt("http://192.168.1.20:8770/"), { url: "http://192.168.1.20:8770", voiceUrl: "http://192.168.1.20:8765", llmUrl: "http://192.168.1.20:8771/v1" });
  assert.equal(parleyAt("gpu-box:8770").voiceUrl, "http://gpu-box:8765");
  for (const port of [8780, 8781]) assert.deepEqual(parleyAt(`192.168.1.20:${port}`), { url: `http://192.168.1.20:${port}`, voiceUrl: "http://192.168.1.20:8782", llmUrl: "http://192.168.1.20:8783/v1" }, "as PARLEY_LAN=on opens it");
  assert.equal(parleyAt("https://parley.lan").llmUrl, "https://parley.lan:8771/v1");
  assert.throws(() => parleyAt("ftp://x"), /looks like/);
});
