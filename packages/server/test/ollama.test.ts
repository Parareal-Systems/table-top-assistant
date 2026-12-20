// Dialog without voices: an Ollama answers for people when there's no Parley.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import type { Npc } from "@tta/engine";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firstOf, modelsIn, Ollama } from "../src/adapters/ollama.ts";
import { ollamaFor } from "../src/campaign/paint.ts";
import { loadConfig } from "../src/config.ts";
import { Store } from "../src/db.ts";
import type { Connections } from "../src/connections.ts";
import { spoken } from "../src/npcs.ts";
import type { ResourceState } from "../src/resources.ts";
import { Bot, TestServer, hero } from "./bot.ts";

interface Asked { model: string; think: boolean; format?: string; messages: { role: string; content: string }[] }
async function ollama(t: TestContext) {
  const it = { url: "", asked: [] as Asked[], broken: false };
  const http = createServer((req, res) => {
    let b = "";
    req.on("data", (d) => { b += d; }).on("end", () => {
      const say = (x: unknown, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(x)); };
      if (req.url === "/api/tags") return say({ models: [{ name: "all-minilm:latest", size: 4e7, details: { family: "bert" } }, { name: "some-coder:14b", size: 9e9 }, { name: "talker:9b", size: 6.6e9 }] });
      if (req.url !== "/api/chat") return say({ error: "not here" }, 404);
      const q = JSON.parse(b) as Asked;
      it.asked.push(q);
      if (it.broken) return say({ error: "out of memory" }, 500);
      say({ message: { content: q.format ? '{"trust": 2, "told": false}' : '"*looks up* The bell rang twice last night."' } });
    });
  });
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  t.after(() => { http.closeAllConnections(); http.close(); });
  it.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return it;
}

test("people answer in their own words through Ollama, and from their card without it", { timeout: 60_000 }, async (t) => {
  const o = await ollama(t), s = await new TestServer().start();
  t.after(() => s.stop());
  const connect = (b: unknown) => s.api<Connections>("/api/connections", { ollama: b }, "PUT");
  await assert.rejects(connect({ url: s.url }), /isn't Ollama/);
  await assert.rejects(connect({ url: o.url, model: "nobody" }), /no model called/);
  assert.equal((await connect({ url: o.url })).ollama.model, "talker:9b", "not the one for code, nor the one that can't talk");
  const services = (await s.api<{ resources: ResourceState }>("/api/status")).resources.services;
  assert.ok(services.ollama!.ready && !services.parley!.ready);
  assert.deepEqual(services.ollama!.items.map((i) => i.id), ["some-coder:14b", "talker:9b"]);

  const table = await s.api<{ room: string; worldId: string }>("/api/campaigns/drowned-bell/play", {});
  const bot = await new Bot().join(s.url, table.room);
  t.after(() => bot.close());
  await hero(bot, "Kestrel");
  const npc = (await s.api<Npc[]>(`/api/worlds/${table.worldId}/npcs`)).find((n) => n.recruit && n.known) ?? (await s.api<Npc[]>(`/api/worlds/${table.worldId}/npcs`)).find((n) => n.recruit)!;
  const heard = async (text: string | RegExp) => { for (let i = 0; i < 100; i++) { const e = bot.log.find((x) => x.type === "npc" && (typeof text === "string" ? x.text === text : text.test(x.text))); if (e) return e; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`nobody said ${text}`); };
  bot.send({ t: "npc.say", npcId: npc.id, text: "Did you hear anything strange last night?" });
  await heard("The bell rang twice last night.");
  const q = o.asked[0]!;
  assert.deepEqual([q.model, q.think, q.messages[0]!.role], ["talker:9b", false, "system"]);
  assert.ok(q.messages[0]!.content.includes(npc.name) && !/\{\{/.test(q.messages[0]!.content));
  assert.match(q.messages.at(-1)!.content, /Did you hear anything strange/);
  assert.ok(!q.messages[0]!.content.includes(npc.recruit!.need), "what they hide isn't given to the model before they trust anybody");

  o.broken = true;
  const before = bot.log.filter((e) => e.type === "npc").length;
  bot.send({ t: "npc.say", npcId: npc.id, text: "And what happened after that, friend?" });
  for (let i = 0; i < 100 && bot.log.filter((e) => e.type === "npc").length === before; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(bot.log.filter((e) => e.type === "npc").length > before, "the written lines are still there");

  assert.equal((await connect({ url: "" })).ollama.url, "");
});

test("only what was said is kept of an answer, and models are told apart", () => {
  assert.equal(spoken('Mara Venn: "Sit down."', "Mara Venn"), "Sit down.");
  assert.equal(spoken("Mara: *sighs* We have water for two days.", "Mara Venn"), "We have water for two days.");
  assert.equal(modelsIn({ devices: [] }), undefined);
  assert.equal(firstOf(modelsIn({ models: [{ name: "big:cloud" }, { name: "coder:7b" }] })!), "coder:7b");
});

test("an address alone finds a model, and a build makes room with the Ollama picked in the app", async (t) => {
  const o = await ollama(t), one = new Ollama({ url: o.url, model: "" });
  assert.equal((await one.status()).model, "talker:9b");
  assert.ok(one.on);
  const dataDir = mkdtempSync(join(tmpdir(), "tta-ollama-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  new Store(join(dataDir, "tta.sqlite")).meta("connections", { ollama: { url: o.url, model: "some-coder:14b" } });
  const cfg = { ...loadConfig(), dataDir, ollama: { url: "", model: "" } };
  assert.deepEqual((await ollamaFor(cfg, () => undefined)).cfg, { url: o.url, model: "some-coder:14b" });
  assert.deepEqual((await ollamaFor({ ...cfg, ollama: { url: o.url, model: "" } }, () => undefined)).cfg, { url: o.url, model: "talker:9b" }, "the settings come first");
});
