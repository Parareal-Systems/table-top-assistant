// Connecting a Parley and a ComfyUI in the app, each without the other.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import type { Npc, World } from "@tta/engine";
import type { Connections } from "../src/connections.ts";
import type { ResourceState } from "../src/resources.ts";
import { Bot, TestServer } from "./bot.ts";
import { ParleyStandIn } from "./parley-stand-in.ts";

async function comfy(t: TestContext): Promise<string> {
  const http: Server = createServer((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(req.url === "/queue" ? { queue_running: [], queue_pending: [] } : { devices: [] })); });
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  t.after(() => { http.closeAllConnections(); http.close(); });
  return `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
}
async function parley(t: TestContext, host: string, token = ""): Promise<ParleyStandIn> {
  const p = new ParleyStandIn(token);
  await p.start(host);
  t.after(() => p.stop());
  return p;
}

test("voices and pictures connect one without the other", { timeout: 60_000 }, async (t) => {
  const env = { TTA_PARLEY_ENABLED: "auto", TTA_PARLEY_URL: "", TTA_FORGE_MODE: "url", TTA_COMFY_URL: "" }, s = await new TestServer().start(env, false);
  t.after(() => s.stop());
  const ready = async () => { const r = (await s.api<{ resources: ResourceState }>("/api/status")).resources.services; return { voices: r.parley!.ready, pictures: r.forge!.ready }; };
  const connect = (b: unknown) => s.api<Connections>("/api/connections", b, "PUT");
  await connect({ comfy: { url: "" } });
  assert.deepEqual(await ready(), { voices: false, pictures: false });

  const paints = await comfy(t), talks = await parley(t, "127.0.0.2", "open sesame");
  let v = await connect({ comfy: { url: paints } });
  assert.deepEqual(await ready(), { voices: false, pictures: true });
  assert.equal(v.comfy.url, paints);

  await assert.rejects(connect({ parley: { url: paints } }), /isn't Parley/);
  await assert.rejects(connect({ parley: { url: "http://127.0.0.1:9" } }), /Nothing answers/);
  await assert.rejects(connect({ parley: { url: "ftp://somewhere" } }), /no address/);
  await assert.rejects(connect({ comfy: { url: talks.url } }), /isn't ComfyUI/);
  await assert.rejects(connect({ parley: { url: talks.url } }), /asks for a token/);
  await assert.rejects(connect({ parley: { url: talks.url, token: "wrong" } }), /doesn't accept/);
  assert.deepEqual(await ready(), { voices: false, pictures: true }, "what didn't work changes nothing");

  v = await connect({ parley: { url: talks.url, token: "open sesame" } });
  assert.deepEqual(await ready(), { voices: true, pictures: true });
  assert.equal(v.parley.token, true);
  assert.ok(!JSON.stringify(v).includes("sesame"), "the token stays on the server");
  await connect({ parley: { url: talks.url } }); // the same place again: it's still known
  await connect({ comfy: { url: "" } });
  assert.deepEqual(await ready(), { voices: true, pictures: false });

  // it's remembered
  await s.restart(env);
  assert.deepEqual(await ready(), { voices: true, pictures: false });
  await connect({ parley: null });
  assert.deepEqual(await ready(), { voices: false, pictures: false });
});

test("in another Parley nobody else's character is overwritten", { timeout: 60_000 }, async (t) => {
  const one = await parley(t, "127.0.0.2"), two = await parley(t, "127.0.0.3");
  const s = await new TestServer().start({ TTA_PARLEY_ENABLED: "auto", TTA_PARLEY_URL: one.url }, false);
  t.after(() => s.stop());
  const w = await s.api<World>("/api/worlds", { name: "Two houses", rulesetId: "srd5-lite" });
  let n = await s.api<Npc>(`/api/worlds/${w.id}/npcs`, { name: "Mira", role: "baker" });
  n = await s.api<Npc>(`/api/npcs/${n.id}/sync`, {});
  assert.equal(one.characters.get(n.parleyId!), "Mira");

  // the other one has somebody with that very number
  two.characters.set(n.parleyId!, "Grandmother");
  two.n = 500;
  two.scenarios.set(n.parleyScenarioId!, "At the lake");
  await s.api("/api/connections", { parley: { url: two.url } }, "PUT");
  const moved = await s.api<Npc>(`/api/npcs/${n.id}/sync`, {});
  assert.notEqual(moved.parleyId, n.parleyId);
  assert.equal(two.characters.get(n.parleyId!), "Grandmother");
  assert.equal(two.scenarios.get(n.parleyScenarioId!), "At the lake");
  assert.equal(two.characters.get(moved.parleyId!), "Mira");
  assert.equal(one.characters.get(n.parleyId!), "Mira", "and the first keeps theirs");

  // the same Parley under another name is no move at all
  await s.api("/api/connections", { parley: { url: await two.start("127.0.0.4") } }, "PUT");
  const same = await s.api<Npc>(`/api/npcs/${n.id}/sync`, {});
  assert.equal(same.parleyId, moved.parleyId);
  assert.equal(same.parleyScenarioId, moved.parleyScenarioId);
});

test("new pictures at the table need a ComfyUI", { timeout: 60_000 }, async (t) => {
  const s = await new TestServer().start({ TTA_PARLEY_ENABLED: "0", TTA_FORGE_MODE: "url", TTA_COMFY_URL: "" });
  t.after(() => s.stop());
  // a real one may be running at the usual address
  await s.api("/api/connections", { comfy: { url: "" } }, "PUT");
  const { room } = await s.api<{ room: string }>("/api/campaigns/drowned-bell/play", { mode: "solo-player" });
  const ann = await new Bot().join(s.url, room, "Ann"), hero = ann.party.find((c) => c.kind === "pc")!;
  t.after(() => ann.close());
  assert.equal(await ann.do({ t: "pc.claim", charId: hero.id }), null);
  const refused = async (m: Record<string, unknown>) => assert.match((await ann.do(m)) ?? "it did", /no ComfyUI is connected/);
  await refused({ t: "pc.paint", charId: hero.id });
  await refused({ t: "jobs.run" });

  assert.deepEqual(await s.api("/api/jobs"), [], "nothing waits for good");
  await s.api("/api/connections", { comfy: { url: await comfy(t) } }, "PUT");
  assert.equal(await ann.do({ t: "pc.paint", charId: hero.id }), null);
  assert.equal((await s.api<unknown[]>("/api/jobs")).length, 1);
});

test("each half knows where the other one is", { timeout: 60_000 }, async (t) => {
  const urls = { TTA_CREATE_URL: ":8801", TTA_PLAY_URL: "play.lan:8800/" }, s = await new TestServer().start({ TTA_ONLY: "play", ...urls }, false);
  t.after(() => s.stop());
  const other = async () => (await s.api<{ other: string }>("/api/session")).other;
  assert.equal(await other(), ":8801");
  await s.restart({ TTA_ONLY: "create", ...urls });
  assert.equal(await other(), "http://play.lan:8800");
  await s.restart(urls);
  assert.equal(await other(), "", "one that does both has no other half");
});

test("the model that's loaded is used, and without one somebody picks", { timeout: 60_000 }, async (t) => {
  const s = await new TestServer().start({ TTA_PARLEY_ENABLED: "auto", TTA_PARLEY_URL: "", TTA_FORGE_MODE: "mock" }, false), p = await parley(t, "127.0.0.9");
  t.after(() => s.stop());
  const model = (r: ResourceState) => r.services.parley!.model!, now = async () => model((await s.api<{ resources: ResourceState }>("/api/status")).resources), again = async () => model(await s.api<ResourceState>("/api/resources/refresh", {}));
  const load = async (id: unknown) => model(await s.api<ResourceState>("/api/parley/model", { model: id }));
  const until = async (status: string) => { for (let i = 0; i < 60; i++) { const m = await now(); if (m.status === status) return m; await new Promise((ok) => setTimeout(ok, 200)); } throw new Error(`never ${status}`); };

  // it was told to use one that won't load, while another is loaded
  p.model = { current: "big", status: "failed", progress: null, error: "no room", items: [{ id: "cloud:x", status: "loaded", hosted: true, provider: "Cloud" }, { id: "big", status: "failed" }, { id: "small", status: "loaded" }] };
  await s.api("/api/connections", { parley: { url: p.url } }, "PUT");
  assert.deepEqual([(await now()).current, (await now()).status, p.picked], ["small", "loaded", ["small"]]);
  await again();
  assert.deepEqual(p.picked, ["small"], "what's loaded is left alone");

  // none is: the list is there to pick from, and nothing is picked by itself, least of all one that costs money
  p.model = { current: "big", status: "failed", progress: null, error: "no room", items: [{ id: "cloud:x", status: "loaded", hosted: true, provider: "Cloud" }, { id: "big", status: "failed" }, { id: "small", status: "unloaded" }] };
  const m = await again();
  assert.deepEqual([m.status, m.error, m.items!.length, p.picked.length], ["failed", "no room", 3, 1]);
  assert.match((await s.api<{ reason: string }>("/api/llm/status")).reason, /no language model loaded/);

  // picking one loads it, and everybody sees it arrive without asking Parley again
  assert.equal((await load("small")).status, "loading");
  assert.equal((await until("loaded")).current, "small");
  p.broken.add("big");
  await load("big");
  assert.match((await until("failed")).error!, /could not load/);

  // people talk with an online one, but nothing can be drafted with it, so that isn't offered
  const drafts = async () => (await s.api<{ resources: ResourceState }>("/api/status")).resources.services.parley!;
  assert.equal((await load("cloud:x")).status, "loaded");
  assert.deepEqual([(await drafts()).ready, (await drafts()).drafts], [true, false]);
  await load("small"); await until("loaded");
  assert.equal((await drafts()).drafts, true);

  await assert.rejects(load("nowhere"), /There is no model/);
  await assert.rejects(load(""), /which model/);
});
