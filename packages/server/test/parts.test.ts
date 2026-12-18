// Parts of a world as a file: out, and in again somewhere else, with whatever
// they need. Also the files the app wrote before there were these.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { exportRuleset, type Character, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Ruleset, type World } from "@tta/engine";
import type { Brought, Kind, Plan, Shelf, Want } from "../src/campaign/bring.ts";
import { readZip, writeZip } from "../src/campaign/zip.ts";
import { TestServer } from "./bot.ts";

const server = new TestServer();
before(async () => { await server.start(); });
after(async () => { await server.stop(); });

const bytes = async (path: string, body: unknown) => { const r = await fetch(server.url + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); assert.equal(r.status, 200, await r.clone().text().then((t) => t.slice(0, 200))); return { data: Buffer.from(await r.arrayBuffer()), name: /filename="([^"]+)"/.exec(r.headers.get("content-disposition")!)![1]! }; };
const save = (world: string, want: Want) => bytes(`/api/worlds/${world}/parts`, want);
const open = async (world: string, data: Buffer, name: string) => { const r = await fetch(`${server.url}/api/worlds/${world}/bring/file?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array(data) }), j = await r.json() as { file: string; shelf: Shelf; error?: string }; if (!r.ok) throw new Error(j.error); return j; };
const bring = (world: string, file: string, want: Want) => server.api<Brought>(`/api/worlds/${world}/bring`, { ...want, from: { file } });
const all = async (id: string) => {
  const world = await server.api<World>(`/api/worlds/${id}`);
  return {
    world, rs: await server.api<Ruleset>(`/api/rulesets/${world.rulesetId}`), npcs: await server.api<Npc[]>(`/api/worlds/${id}/npcs`), lore: await server.api<LoreEntry[]>(`/api/worlds/${id}/lore`), quests: await server.api<QuestLine[]>(`/api/worlds/${id}/quests`), heroes: await server.api<Character[]>(`/api/worlds/${id}/characters`),
    maps: await Promise.all((await server.api<{ id: string }[]>(`/api/worlds/${id}/maps`)).map((m) => server.api<MapDoc>(`/api/maps/${m.id}`))),
  };
};
const there = async (id: string | undefined) => assert.equal((await fetch(`${server.url}/api/assets/${id}/file`)).status, 200, "the picture is there");
const make = (name: string, more: object = { rulesetId: "srd5-lite" }) => server.api<World>("/api/worlds", { name, ...more });
const put = (path: string, body: unknown) => fetch(server.url + path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const pickAll = (s: Shelf, kinds: Kind[]): Want => ({ pick: Object.fromEntries(kinds.map((k) => [k, s.goods[k].map((x) => x.id)])) });

test("a whole story goes out to a file and comes in again", { timeout: 60_000 }, async () => {
  const a = await make("Out", { from: "drowned-bell", copy: true }), src = await all(a.id), mine = await server.api<Shelf>(`/api/worlds/${a.id}/parts`);
  assert.ok(!Object.values(mine.goods).flat().some((x) => x.here), "there's nothing it could be compared with");
  const kinds: Kind[] = ["people", "heroes", "maps", "scenes", "triggers", "lore", "ground", "creatures"], f = await save(a.id, pickAll(mine, kinds));
  assert.equal(f.name, "out-parts.parts");
  await fetch(`${server.url}/api/worlds/${a.id}`, { method: "DELETE" }); // nothing points back

  const b = await make("In"), got = await open(b.id, f.data, f.name);
  assert.ok(got.shelf.alike);
  for (const k of kinds) assert.equal(got.shelf.goods[k].length, mine.goods[k].length, k);
  assert.match(got.shelf.goods.people[0]!.pic ?? "", /^data:image\//);
  assert.equal((await all(b.id)).npcs.length, 0, "opening a file changes nothing");
  const r = await bring(b.id, got.file, pickAll(got.shelf, kinds)), now = await all(b.id);
  assert.deepEqual([now.npcs.length, now.maps.length, now.lore.length, now.heroes.length, now.world.triggers!.length], [src.npcs.length, src.maps.length, src.lore.length, src.heroes.length, src.world.triggers!.length]);
  assert.deepEqual([now.quests[0]!.nodes.length, now.quests[0]!.edges.length], [src.quests[0]!.nodes.length, src.quests[0]!.edges.length]);
  assert.deepEqual(r.plan.notes, []);
  assert.ok(now.world.triggers!.every((t) => t.on));
  for (const n of now.npcs) await there(n.sprite);
  await there(now.heroes[0]!.sprite); await there(now.world.art!.monsters.sexton!.token); await there(Object.values(now.world.textures)[0]);
  const hero = now.heroes.find((h) => h.name.startsWith("Kestrel"))!, was = src.heroes.find((h) => h.name === hero.name)!;
  assert.deepEqual([hero.worldId, hero.rulesetId, hero.classKey, hero.inventory.map((i) => i.key)], [b.id, now.world.rulesetId, was.classKey, was.inventory.map((i) => i.key)]);
  const errors = (await server.api<{ errors: string[] }>(`/api/worlds/${b.id}/check`)).errors;
  assert.deepEqual(errors, [], "and it can be packed as it is");
});

test("one thing takes what it needs along, and nothing else", { timeout: 60_000 }, async () => {
  const a = await make("Small", { from: "drowned-bell", copy: true }), src = await all(a.id), seller = src.npcs.find((n) => n.shop?.length)!;
  const want = { pick: { people: [seller.id] } }, p = await server.api<Plan>(`/api/worlds/${a.id}/parts`, { ...want, dry: true }), f = await save(a.id, want);
  assert.ok(p.along.every((l) => l.kind === "lore") && p.items.length >= seller.shop!.length);
  assert.ok(f.name.endsWith(".parts") && f.name.startsWith(seller.name.toLowerCase().split(" ")[0]!));
  const inside = JSON.parse(readZip(f.data, (n) => n === "parts.json").get("parts.json")!.toString()) as { ruleset: Ruleset; npcs: Npc[]; maps: unknown[]; heroes: unknown[] };
  assert.deepEqual([inside.npcs.length, inside.maps.length, inside.heroes.length, inside.ruleset.bestiary!.length], [1, 0, 0, 0]);
  assert.ok(inside.ruleset.items.length < src.rs.items.length / 2, "not the whole rule book");
  const got = await open((await make("Shop")).id, f.data, f.name);
  assert.deepEqual(got.shelf.goods.people.map((x) => x.name), [seller.name]);
  await assert.rejects(save(a.id, { pick: {} }));
});

test("every part of the rules can be taken on its own", { timeout: 60_000 }, async () => {
  const a = await make("Rules", { from: "drowned-bell" }), rs = (await all(a.id)).rs;
  rs.items.push({ key: "moon-lamp", name: "Moon lamp", description: "It only shines down." });
  rs.lootTables.push({ key: "attic", name: "Attic", rolls: "1", entries: [{ weight: 1, item: "moon-lamp" }] });
  rs.conditions.push({ key: "moonstruck", name: "Moonstruck", summary: "Stares upward." });
  rs.rules.push({ id: "moon", title: "Moonlight", category: "House rules", body: "It counts as dim." });
  rs.classes!.push({ ...structuredClone(rs.classes![0]!), key: "lamplighter", name: "Lamplighter", kit: [{ item: "moon-lamp" }] });
  rs.powers!.push({ ...structuredClone(rs.powers![0]!), key: "moonbeam-x", name: "Moonbeam X" });
  await put(`/api/rulesets/${rs.id}`, rs);
  const own = (await all(a.id)).world.rulesetId;

  const f = await save(a.id, { pick: { callings: ["lamplighter"], tables: ["attic"], conditions: ["moonstruck"], texts: ["moon"], powers: ["moonbeam-x"] } });
  const b = await make("Elsewhere"), before = (await all(b.id)).rs, got = await open(b.id, f.data, f.name), r = await bring(b.id, got.file, pickAll(got.shelf, ["callings", "tables", "conditions", "texts", "powers"])), now = (await all(b.id)).rs;
  assert.ok(now.items.some((i) => i.key === "moon-lamp"), "the lamp comes for the kit");
  assert.ok(now.classes!.some((c) => c.key === "lamplighter") && now.lootTables.some((t) => t.key === "attic") && now.conditions.some((c) => c.key === "moonstruck") && now.rules.some((x) => x.id === "moon") && now.powers!.some((x) => x.key === "moonbeam-x"));
  if (own !== before.id) assert.ok(r.ownRules, "others use the built-in rules, so this world has its own now");
  // the same again is here already; a different one under the same key gets another
  assert.deepEqual((await bring(b.id, got.file, { pick: { conditions: ["moonstruck"] } })).plan.here.map((l) => l.name), ["Moonstruck"]);
  now.conditions.find((c) => c.key === "moonstruck")!.summary = "Something else.";
  await put(`/api/rulesets/${now.id}`, now);
  await bring(b.id, got.file, { pick: { conditions: ["moonstruck"] } });
  assert.deepEqual((await all(b.id)).rs.conditions.filter((c) => c.key.startsWith("moonstruck")).map((c) => c.key), ["moonstruck", "moonstruck-2"]);

  // what's full of numbers doesn't fit other rules, unless those come as well
  const c = await make("Far", { rulesetId: "grimdark-d6" }), far = await open(c.id, f.data, f.name);
  assert.equal(far.shelf.alike, false);
  assert.equal(far.shelf.goods.ruleset.length, 0, "a few of the rules can't replace all of them");
  await assert.rejects(bring(c.id, far.file, { pick: { ruleset: ["all"] } }), /Choose again/);
  await assert.rejects(bring(c.id, far.file, { pick: { callings: ["lamplighter"] } }), /belongs to other rules/);
  await bring(c.id, far.file, { pick: { texts: ["moon"] } });
  const whole = await save(a.id, { pick: { ruleset: ["all"] } }), all2 = await open(c.id, whole.data, whole.name), done = await bring(c.id, all2.file, { pick: { ruleset: ["all"] } }), swapped = await all(c.id);
  assert.ok(done.ownRules && swapped.rs.id !== own && swapped.rs.classes!.some((x) => x.key === "lamplighter") && swapped.rs.abilities.length === rs.abilities.length);
  assert.ok((await server.api<{ id: string }[]>("/api/rulesets")).some((x) => x.id === "grimdark-d6"), "the old ones are still there");
});

test("scenes can have a quest of their own", { timeout: 60_000 }, async () => {
  const a = await make("Two quests", { from: "drowned-bell", copy: true }), q = (await all(a.id)).quests[0]!, f = await save(a.id, { pick: { scenes: q.nodes.slice(0, 3).map((n) => n.id) } }), got = await open(a.id, f.data, f.name);
  const r = await bring(a.id, got.file, { ...pickAll(got.shelf, ["scenes"]), questId: "new" }), now = (await all(a.id)).quests;
  assert.equal(now.length, 2);
  assert.deepEqual([now.find((x) => x.id === r.questId)!.nodes.length, now.find((x) => x.id === q.id)!.nodes.length], [3, q.nodes.length]);
});

test("bundles and the older exports are files too", { timeout: 60_000 }, async () => {
  const a = await make("Old", { from: "drowned-bell", copy: true }), src = await all(a.id), b = await make("New", { from: "drowned-bell" });
  const json = (x: unknown) => Buffer.from(JSON.stringify(x)), take = async (data: Buffer, name: string, kind: Kind) => { const got = await open(b.id, data, name); assert.ok(got.shelf.goods[kind].length, `${name} has ${kind}`); const r = await bring(b.id, got.file, { pick: { [kind]: [got.shelf.goods[kind][0]!.id] } }); assert.ok(r.made[kind]?.length || r.plan.here.length, name); return r; };
  await take(json(src.maps[0]), "mill.map.json", "maps");
  await take(json(src.quests[0]), "bell.quest.json", "scenes");
  await take(json({ entries: src.lore }), "old.lore.json", "lore");
  await take(json(await server.api(`/api/worlds/${a.id}/party`)), "old.party.json", "heroes").catch((e: Error) => assert.match(e.message, /has heroes/)); // nobody has set out yet
  await take(json(await server.api(`/api/worlds/${a.id}/export`)), "old.world.json", "people");
  await take(json(exportRuleset(src.rs)), "mine.ruleset.json", "creatures");
  const bundle = await take(readFileSync(join(server.bundles, "lantern-road.campaign")), "lantern-road.campaign", "maps");
  await there((await all(b.id)).maps.find((m) => m.id === bundle.made.maps![0]) && Object.values((await all(b.id)).world.textures)[0]);
});

test("a file that's no good says so and changes nothing", { timeout: 60_000 }, async () => {
  const w = await make("Careful"), bad = (data: Buffer | string, why: RegExp) => assert.rejects(open(w.id, Buffer.from(data as string), "x"), why);
  await bad("not json", /neither/);
  await bad("{}", /nothing this app knows/);
  await bad("[]", /nothing|holds/);
  await bad(JSON.stringify({ cells: [1, 2], width: 5, height: 5, terrain: [] }), /map in it/);
  await bad(writeZip([{ name: "parts.json", data: Buffer.from("{") }]), /can't be read/);
  await bad(writeZip([{ name: "parts.json", data: Buffer.from(JSON.stringify({ format: "tta-parts", formatVersion: 9 })) }]), /newer version/);
  await bad(writeZip([{ name: "parts.json", data: Buffer.from(JSON.stringify({ format: "tta-parts", formatVersion: 1, ruleset: {} })) }]), /rules have problems/);
  await bad(writeZip([{ name: "hello.txt", data: Buffer.from("hi") }]), /campaign/);
  await assert.rejects(bring(w.id, "fl-nothing", { pick: { lore: ["x"] } }), /put away/);
  // a picture can only be one of the file's own
  const f = await save((await make("P", { from: "drowned-bell", copy: true })).id, { pick: { creatures: ["sexton"] } }), zip = readZip(f.data, () => true), j = JSON.parse(zip.get("parts.json")!.toString()) as { pics: Record<string, { file: string }> };
  for (const p of Object.values(j.pics)) p.file = "../../etc/passwd";
  const got = await open(w.id, writeZip([{ name: "parts.json", data: Buffer.from(JSON.stringify(j)) }]), "x.parts");
  assert.equal(got.shelf.goods.creatures[0]!.pic, undefined);
  await bring(w.id, got.file, { pick: { creatures: ["sexton"] } });
  assert.deepEqual((await all(w.id)).npcs, []);
});
