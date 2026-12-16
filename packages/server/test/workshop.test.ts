// The way round a DM takes: a campaign becomes a world in the workshop, is
// changed there, checked, tried out on a copy, packed, unpacked and built again.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { MapDoc, Npc, QuestLine, Ruleset, Trigger, World } from "@tta/engine";
import { buildFolder } from "../src/campaign/build.ts";
import { writeFolder } from "../src/campaign/export.ts";
import { openPackage } from "../src/campaign/library.ts";
import { Bot, PNG, TestServer, hero } from "./bot.ts";
import { configFor } from "./bundles.ts";

const server = new TestServer(), work = mkdtempSync(join(tmpdir(), "tta-shop-"));
before(async () => { await server.start(); });
after(async () => { await server.stop(); rmSync(work, { recursive: true, force: true }); });
/** Somebody on a see-through background. */
const figure = `data:image/webp;base64,${readFileSync(join(import.meta.dirname, "../../../content/samples/drowned-bell/art/finished/sprites/dagny.webp")).toString("base64")}`;
const put = async <T>(path: string, body: unknown): Promise<T> => {
  const r = await fetch(server.url + path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), j = await r.json() as T & { error?: string };
  if (!r.ok) throw new Error(j.error);
  return j;
};
const bell: Trigger = { id: "bell", name: "The bell", on: true, when: [], do: [{ k: "narrate", text: "A bell rings under the water." }] };

test("a world is changed in the workshop, tried out, packed and unpacked", { timeout: 120_000 }, async () => {
  const played = await server.api<{ worldId: string }>("/api/campaigns/drowned-bell/play", {}), id = played.worldId;
  const first = await server.api<{ errors: string[]; warnings: string[] }>(`/api/worlds/${id}/check`);
  assert.deepEqual(first.errors, []);

  // a trigger that points nowhere is named, and stops the packing
  const npcs = await server.api<Npc[]>(`/api/worlds/${id}/npcs`), maps = await server.api<{ id: string; name: string }[]>(`/api/worlds/${id}/maps`);
  await put(`/api/worlds/${id}/triggers`, { triggers: [bell, { id: "x", name: "Lost", on: true, when: [{ k: "area", map: maps[0]!.id, area: "Nowhere at all", who: "any" }], do: [] }] });
  const bad = await server.api<{ errors: string[] }>(`/api/worlds/${id}/check`);
  assert.match(bad.errors.join(), /Nowhere at all/);
  await assert.rejects(server.api(`/api/worlds/${id}/pack`, { title: "My Bell" }), /fixing first/);

  // a place is drawn, a creature stands in it, somebody new has a need and a shop
  const doc = await server.api<MapDoc>(`/api/maps/${maps[0]!.id}`);
  const spot = doc.rooms[0] ?? { x: 3, y: 3 };
  doc.rooms.push({ x: spot.x, y: spot.y, w: 2, h: 2, name: "Nowhere at all", drawn: true });
  await put(`/api/maps/${doc.id}`, doc);
  const jo = await server.api<Npc>(`/api/worlds/${id}/npcs`, { name: "Jo Tidewater", role: "ferryman", topics: [{ key: "tide", ask: "When does the tide turn?", reply: "When it likes." }], shop: [{ item: "torch", price: 1, currency: "cp" }], recruit: { classKey: "rogue", level: 1, character: {}, need: "Has lost the oar.", task: "Find the oar", hints: [], trust: 1, revealWords: [], met: "oar", give: "Hand over the oar", joinLine: "I'm in.", thanks: "That's the one." } });
  assert.ok(jo.topics?.length && jo.recruit && jo.shop?.length);
  const pic = await server.api<Npc>(`/api/npcs/${jo.id}/picture`, { data: figure });
  assert.ok(pic.sprite && pic.token && pic.sprite !== pic.token, "a round token is made from the picture");
  assert.equal((await fetch(`${server.url}/api/assets/${pic.sprite}/file`)).status, 200);
  await assert.rejects(server.api(`/api/npcs/${jo.id}/picture`, { name: "x.html", data: "data:text/html;base64,PGI+" }));
  await put(`/api/worlds/${id}/triggers`, { triggers: [bell, { id: "x", name: "Found", on: true, when: [{ k: "area", map: maps[0]!.id, area: "Nowhere at all", who: "any" }], do: [{ k: "say", npc: jo.id, text: "Watch your step." }] }] });
  assert.deepEqual((await server.api<{ errors: string[] }>(`/api/worlds/${id}/check`)).errors, []);

  // trying it out happens on a copy that doesn't show up anywhere, and only one is kept
  const t1 = await server.api<{ room: string; worldId: string; dmKey: string }>(`/api/worlds/${id}/try`, { as: "dm" });
  const t2 = await server.api<{ room: string; worldId: string; dmKey: string }>(`/api/worlds/${id}/try`, { as: "player" });
  assert.ok(!(await server.api<World[]>("/api/worlds")).some((w) => w.id === t2.worldId));
  assert.equal((await fetch(`${server.url}/api/worlds/${t1.worldId}`)).status, 404, "the earlier try is gone");
  const bot = await new Bot().join(server.url, t2.room);
  await hero(bot, "Kestrel");
  await bot.until(() => bot.said("A bell rings under the water."), "the trigger in the copy");
  assert.equal((await server.api<World>(`/api/worlds/${id}`)).story?.fired.bell, undefined, "the world itself is as it was");
  bot.close();
  const scene = (await server.api<QuestLine[]>(`/api/worlds/${id}/quests`))[0]!.nodes.at(-2)!;
  const t3 = await server.api<{ room: string; mode: string; worldId: string }>(`/api/worlds/${id}/try`, { as: "dm", scene: scene.id });
  assert.equal(t3.mode, "solo-dm");
  const q3 = (await server.api<QuestLine[]>(`/api/worlds/${t3.worldId}/quests`))[0]!;
  assert.equal(q3.nodes.find((n) => n.id === q3.state.current[0])!.title, scene.title, "it starts at the scene that was picked");

  // packed, it's on the start page with everything in it, and can be downloaded
  const packed = await server.api<{ key: string; file: string }>(`/api/worlds/${id}/pack`, { title: "My Bell", tagline: "Mine now" });
  assert.equal(packed.key, "my-bell");
  await assert.rejects(server.api(`/api/worlds/${id}/pack`, { title: "My Bell" }), /already/);
  // sent to another one, it arrives as it was packed, and isn't added here
  const before = (await server.api<unknown[]>("/api/campaigns")).length, sent = await fetch(`${server.url}/api/worlds/${id}/bundle`);
  const other = await new TestServer().start({}, false);
  try {
    const there = await fetch(`${other.url}/api/campaigns`, { method: "POST", body: await sent.arrayBuffer() }), c = await there.json() as { key: string; title: string; tagline: string };
    assert.equal(there.status, 200);
    assert.deepEqual([c.key, c.title, c.tagline], [packed.key, "My Bell", "Mine now"]);
    assert.ok((await other.api<{ room: string }>(`/api/campaigns/${c.key}/play`, { mode: "party" })).room);
  } finally { await other.stop(); }
  assert.equal((await server.api<unknown[]>("/api/campaigns")).length, before);
  await server.api(`/api/worlds/${id}/pack`, { title: "My Bell", replace: true });
  const raw = Buffer.from(await (await fetch(`${server.url}/api/campaigns/my-bell/file`)).arrayBuffer()), c = openPackage(raw);
  assert.ok(c.data.npcs.some((n) => n.key === "jo-tidewater" && n.recruit?.task === "Find the oar") && c.data.triggers!.length === 2 && c.picture("sprites/jo-tidewater") && c.picture("sprites/marta-quill"));
  assert.ok(npcs.every((n) => c.data.npcs.some((x) => x.name === n.name)));

  // and played from there, by somebody who never saw the workshop
  const again = await server.api<{ room: string }>("/api/campaigns/my-bell/play", {}), b2 = await new Bot().join(server.url, again.room);
  await hero(b2, "Kestrel");
  await b2.until(() => b2.said("A bell rings under the water."), "the trigger in the package");
  assert.ok(b2.npcs.length && b2.map.tokens.some((x) => x.charId));
  b2.close();

  // back into files, which build into the same campaign
  const dir = join(work, "my-bell"), files = writeFolder(c, dir);
  assert.ok(files.includes("triggers.jsonc") && files.includes("people/jo-tidewater.jsonc") && existsSync(join(dir, "art/finished/sprites/jo-tidewater.webp")));
  assert.throws(() => writeFolder(c, dir), /isn't empty/);
  const r = await buildFolder(configFor(server.bundles), dir, { say: () => undefined, art: "placeholders", out: join(work, "again.campaign") });
  assert.deepEqual(r.failed, []);
  assert.ok(r.pictures.every((p) => p.source === "finished"), "with the pictures it had");
  const c2 = openPackage(readFileSync(join(work, "again.campaign")));
  assert.deepEqual(c2.data.triggers, c.data.triggers);
  const full = (q: typeof c.data.quest) => ({ ...q, nodes: q.nodes.map((n) => ({ ...n, npcs: n.npcs ?? [] })) });
  assert.deepEqual(full(c2.data.quest), full(c.data.quest));
  assert.deepEqual(c2.ruleset!.items, c.ruleset!.items);
  const sizes = (x: typeof c) => Object.fromEntries(x.data.maps.map((m) => [m.key, m.doc!.cells.length]));
  assert.deepEqual(sizes(c2), sizes(c));
});

test("a creature of your own goes into the rules, the pictures and the package", { timeout: 60_000 }, async () => {
  const { worldId: id } = await server.api<{ worldId: string }>("/api/campaigns/drowned-bell/play", {});
  const w = await server.api<World>(`/api/worlds/${id}`), copy = await server.api<Ruleset>(`/api/rulesets/${w.rulesetId}/fork`, { name: "Bell rules" });
  copy.bestiary!.push({ ...structuredClone(copy.bestiary!.find((m) => m.key === "giant-rat")!), key: "bell-rat", name: "Bell Rat", art: undefined, summary: "It has a small bell round its neck." });
  await put(`/api/rulesets/${copy.id}`, copy);
  await put(`/api/worlds/${id}`, { rulesetId: copy.id });
  await server.api(`/api/worlds/${id}/creatures/bell-rat/picture`, { name: "r.png", data: `data:image/png;base64,${PNG.toString("base64")}` });
  await assert.rejects(server.api(`/api/worlds/${id}/creatures/nobody/forge`, {}), /no such creature/);
  const job = await server.api<{ id: string; input: { monster: string; subject: string } }>(`/api/worlds/${id}/creatures/bell-rat/forge`, {});
  assert.deepEqual([job.input.monster, job.input.subject], ["bell-rat", "Bell Rat. It has a small bell round its neck."]);
  const p = await server.api<{ key: string }>(`/api/worlds/${id}/pack`, { title: "Rat Bell" });
  const c = openPackage(Buffer.from(await (await fetch(`${server.url}/api/campaigns/${p.key}/file`)).arrayBuffer()));
  assert.ok(c.ruleset!.bestiary!.some((m) => m.key === "bell-rat") && c.picture("sprites/bell-rat") && c.data.rulesetId === "rat-bell-rules");
});

test("heroes are made in the workshop, go into the package and are there to pick", { timeout: 60_000 }, async () => {
  const w = await server.api<World>("/api/worlds", { name: "Card Table", rulesetId: "srd5-lite" });
  assert.ok(w.textures.grass && w.art!.monsters["giant-rat"]!.token, "a new world starts with the art the app has for its rules");
  await assert.rejects(server.api(`/api/worlds/${w.id}/characters`, { name: "Nobody", classKey: "astronaut" }), /calling/);
  const ch = await server.api<{ id: string; level: number }>(`/api/worlds/${w.id}/characters`, { name: "Wren Holt", classKey: "fighter", level: 3, appearance: "A red scarf.", inParty: true, worldId: "elsewhere" });
  assert.equal(ch.level, 3);
  const pic = await server.api<{ sprite: string; token: string }>(`/api/characters/${ch.id}/picture`, { data: figure });
  assert.ok(pic.sprite && pic.token);
  assert.equal((await put<{ story: string }>(`/api/characters/${ch.id}`, { story: "Lost a bet.", level: 20 })).story, "Lost a bet.");
  const [got] = await server.api<{ level: number; inParty: boolean; worldId: string }[]>(`/api/worlds/${w.id}/characters`);
  assert.deepEqual([got!.level, !!got!.inParty, got!.worldId], [3, false, w.id], "only words are taken from outside");
  await server.api(`/api/worlds/${w.id}/maps/generate`, { kind: "blank", name: "Table" });
  await server.api(`/api/worlds/${w.id}/quests`, { title: "One room", nodes: [{ id: "a", type: "start", title: "The room", text: "A room.", dmNotes: "", npcIds: [], onEnter: {}, x: 0, y: 0 }, { id: "b", type: "ending", title: "Out", text: "Out.", dmNotes: "", npcIds: [], onEnter: {}, x: 260, y: 0 }], edges: [{ id: "e", from: "a", to: "b", label: "Leave", condition: "" }] });
  await assert.rejects(server.api(`/api/worlds/${w.id}/cover/forge`, { subject: " " }), /describe/);
  assert.ok((await server.api<World>(`/api/worlds/${w.id}/cover`, { data: figure })).art!.cover, "somebody's own picture becomes the cover");
  const p = await server.api<{ key: string }>(`/api/worlds/${w.id}/pack`, {}), c = openPackage(Buffer.from(await (await fetch(`${server.url}/api/campaigns/${p.key}/file`)).arrayBuffer()));
  assert.deepEqual([c.data.heroes[0]!.name, c.data.heroes[0]!.document!.level], ["Wren Holt", 3]);
  assert.ok(c.picture("sprites/wren-holt") && c.picture("cover")!.ext === ".jpg");
  const t = await server.api<{ room: string }>(`/api/campaigns/${p.key}/play`, {}), bot = await new Bot().join(server.url, t.room);
  await hero(bot, "Wren");
  assert.equal(bot.mine[0]!.level, 3);
  bot.close();
  assert.equal((await fetch(`${server.url}/api/characters/${ch.id}`, { method: "DELETE" })).status, 200 + 4);
});

test("bundles are what new worlds are made of", { timeout: 60_000 }, async () => {
  const list = await server.api<{ key: string; rules: string; has: Record<string, number> }[]>("/api/campaigns"), road = list.find((c) => c.key === "lantern-road")!;
  assert.ok(road.has.ground! > 5 && road.has.creatures! >= 2 && road.has.scenes! > 3);

  // its rules, ground and creatures
  const w = await server.api<World>("/api/worlds", { name: "Hedgerow", from: "lantern-road" }), rs = await server.api<Ruleset>(`/api/rulesets/${w.rulesetId}`);
  assert.ok(rs.bestiary!.some((m) => m.key === "hush") && rs.items.some((i) => i.key === "last-verse"), "what only that campaign has comes along");
  assert.ok(w.art!.monsters.hush!.sprite && w.textures.grass && w.artDirection && w.tone && !w.campaign);
  assert.deepEqual(await server.api<unknown[]>(`/api/worlds/${w.id}/maps`), []);
  // the base rules don't know it
  const plain = await server.api<World>("/api/worlds", { name: "Plain", rulesetId: "story-2d6" });
  assert.ok(!(await server.api<Ruleset>(`/api/rulesets/${plain.rulesetId}`)).bestiary!.some((m) => m.key === "hush"));

  // or all of it, to change
  const copy = await server.api<World>("/api/worlds", { name: "My Road", from: "lantern-road", copy: true });
  assert.deepEqual([copy.name, copy.campaign], ["My Road", undefined]);
  assert.equal((await server.api<unknown[]>(`/api/worlds/${copy.id}/maps`)).length, road.has.maps);
  assert.equal((await server.api<unknown[]>(`/api/worlds/${copy.id}/npcs`)).length, road.has.people);
  await assert.rejects(server.api("/api/worlds", { name: "X", from: "nowhere" }), /no such campaign/);
});

test("a bundle of one's own opens as a world, always the same one", { timeout: 60_000 }, async () => {
  type Row = { key: string; sample: boolean; version: string };
  const list = () => server.api<Row[]>("/api/campaigns"), open = (key: string, again = false) => server.api<World>(`/api/campaigns/${key}/open`, { again });
  const made = await server.api<World>("/api/worlds", { name: "Own Road", from: "lantern-road", copy: true });
  assert.equal(made.bundle, undefined);
  await server.api(`/api/worlds/${made.id}/pack`, { title: "Own Road" });
  const row = (await list()).find((x) => x.key === "own-road")!;
  assert.deepEqual([row.sample, (await list()).find((x) => x.key === "lantern-road")!.sample], [false, true]);

  // the world it was packed from is the one that opens
  assert.deepEqual((await server.api<World>(`/api/worlds/${made.id}`)).bundle, { key: "own-road", version: row.version });
  assert.equal((await open("own-road")).id, made.id);

  // somewhere that has the file only, it becomes a world
  await fetch(`${server.url}/api/worlds/${made.id}`, { method: "DELETE" });
  const w = await open("own-road");
  assert.notEqual(w.id, made.id);
  assert.deepEqual([w.name, w.bundle, w.campaign], ["Own Road", { key: "own-road", version: row.version }, undefined]);
  assert.ok((await server.api<unknown[]>(`/api/worlds/${w.id}/maps`)).length);
  assert.equal((await open("own-road")).id, w.id);

  // and starts over when asked
  const fresh = await open("own-road", true);
  assert.notEqual(fresh.id, w.id);
  assert.equal((await fetch(`${server.url}/api/worlds/${w.id}`)).status, 404);
  assert.equal((await server.api<World[]>("/api/worlds")).filter((x) => x.bundle?.key === "own-road").length, 1);
});

test("a save of a world that isn't a campaign holds its own pictures", { timeout: 60_000 }, async () => {
  const w = await server.api<World>("/api/worlds", { name: "Homebrew", from: "lantern-road", copy: true });
  const t = await server.api<{ room: string }>(`/api/worlds/${w.id}/try`, { as: "player" }), bot = await new Bot().join(server.url, t.room);
  await hero(bot, "Juniper");
  assert.equal(await bot.do({ t: "game.save", label: "Nowhere special" }), null);
  const row = (await server.api<{ key: string; file: string; label: string }[]>("/api/saves")).find((s) => s.label === "Nowhere special")!;
  const back = await server.api<{ room: string; worldId: string; missing: number }>(`/api/campaigns/${row.key}/saves/${encodeURIComponent(row.file)}/resume`, {});
  assert.equal(back.missing, 0);
  const again = await server.api<World>(`/api/worlds/${back.worldId}`);
  assert.equal((await fetch(`${server.url}/api/assets/${again.textures.grass}/file`)).status, 200, "the ground came along");
  bot.close();
});

test("with no bundles at all there are still rules to build on", { timeout: 30_000 }, async () => {
  const bare = await new TestServer().start({}, false);
  try {
    assert.deepEqual(await bare.api<unknown[]>("/api/campaigns"), []);
    const w = await bare.api<World>("/api/worlds", { name: "From nothing", rulesetId: "srd5-lite" });
    assert.deepEqual(w.textures, {});
  } finally { await bare.stop(); }
});
