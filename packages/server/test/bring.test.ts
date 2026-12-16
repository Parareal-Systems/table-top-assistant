// Taking single people, maps, creatures, scenes and triggers from a bundle or
// another world: what they need comes along, and nothing points back.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { LoreEntry, MapDoc, Npc, QuestLine, Ruleset, Trigger, World } from "@tta/engine";
import type { Brought, Kind, Plan, Shelf, Want } from "../src/campaign/bring.ts";
import { Bot, TestServer, hero } from "./bot.ts";

const server = new TestServer();
before(async () => { await server.start(); });
after(async () => { await server.stop(); });

type From = { campaign?: string; world?: string };
const shelf = (to: string, from: From) => server.api<Shelf>(`/api/worlds/${to}/bring?${new URLSearchParams(from as Record<string, string>)}`);
const plan = (to: string, from: From, want: Want) => server.api<Plan>(`/api/worlds/${to}/bring`, { ...want, from, dry: true });
const bring = (to: string, from: From, want: Want) => server.api<Brought>(`/api/worlds/${to}/bring`, { ...want, from });
const all = async (id: string) => ({
  world: await server.api<World>(`/api/worlds/${id}`), npcs: await server.api<Npc[]>(`/api/worlds/${id}/npcs`), lore: await server.api<LoreEntry[]>(`/api/worlds/${id}/lore`), quests: await server.api<QuestLine[]>(`/api/worlds/${id}/quests`),
  maps: await Promise.all((await server.api<{ id: string }[]>(`/api/worlds/${id}/maps`)).map((m) => server.api<MapDoc>(`/api/maps/${m.id}`))),
});
const rules = (w: World) => server.api<Ruleset>(`/api/rulesets/${w.rulesetId}`);
const idOf = (s: Shelf, kind: Kind, name: RegExp) => { const x = s.goods[kind].find((g) => name.test(g.name)); assert.ok(x, `${kind}: ${name} in ${s.goods[kind].map((g) => g.name)}`); return x.id; };
const names = (l: { name: string }[]) => l.map((x) => x.name).sort();
const errors = async (id: string) => (await server.api<{ errors: string[] }>(`/api/worlds/${id}/check`)).errors.filter((e) => /^(trigger|map|person|lore)/.test(e));

test("a person comes with what they know, a picture and their need", { timeout: 60_000 }, async () => {
  const w = await server.api<World>("/api/worlds", { name: "Elsewhere", rulesetId: "srd5-lite" }), from = { campaign: "drowned-bell" }, s = await shelf(w.id, from);
  assert.ok(s.alike);
  assert.match(s.goods.people[0]!.pic ?? "", /^data:image\//, "a bundle's pictures travel with the list");
  const id = idOf(s, "people", /./), src = s.goods.people.find((p) => p.id === id)!;
  const p = await plan(w.id, from, { pick: { people: [id] } });
  assert.deepEqual(names(p.picked), [src.name]);
  assert.ok(p.along.length && p.along.every((l) => l.kind === "lore" && l.why === src.name), JSON.stringify(p.along));
  assert.equal((await all(w.id)).npcs.length, 0, "looking changes nothing");

  const r = await bring(w.id, from, { pick: { people: [id] }, without: [`lore:${p.along[0]!.id}`] }), now = await all(w.id), n = now.npcs[0]!;
  assert.deepEqual([now.npcs.length, n.id, n.worldId, n.name], [1, r.made.people![0], w.id, src.name]);
  assert.deepEqual([...n.knows].sort(), now.lore.map((l) => l.id).sort(), "they know the copies here");
  assert.equal(now.lore.length, p.along.length - 1, "what was to stay stayed");
  assert.equal((await fetch(`${server.url}/api/assets/${n.sprite}/file`)).status, 200);

  // once more: the lore is here already, and is used
  const again = await plan(w.id, from, { pick: { people: [id] } });
  assert.equal(again.here.length, p.along.length - 1);
  assert.ok((await shelf(w.id, from)).goods.people.find((x) => x.id === id)!.here);
});

test("a map comes with its creatures, people and ground, as it was before anybody played on it", { timeout: 60_000 }, async () => {
  const from = { world: (await server.api<World>("/api/worlds", { name: "Mine", from: "drowned-bell", copy: true })).id }, src = await all(from.world), m = src.maps[0]!, foe = (await rules(src.world)).bestiary!.find((b) => b.key === "sexton")!;
  const free = m.cells.findIndex((c, i) => c === m.cells[m.rooms[0] ? Math.floor(m.rooms[0].y + m.rooms[0].h / 2) * m.width + Math.floor(m.rooms[0].x + m.rooms[0].w / 2) : 0] && i > 0), at = { x: free % m.width, y: Math.floor(free / m.width) };
  m.tokens.push({ id: "d1", name: foe.name, ...at, size: 1, color: foe.color, kind: "monster", monster: "sexton", hp: 1, maxHp: foe.maxHp, idle: true, home: at, group: "lodgers" }, { id: "n1", name: "x", ...at, size: 1, color: "#fff", kind: "npc", npcId: src.npcs[0]!.id }, { id: "h1", name: "A hero", ...at, size: 1, color: "#fff", kind: "pc", charId: "ch1" });
  const chest = m.objects.find((o) => o.type === "chest");
  if (chest) chest.props.opened = true;
  m.fog = { enabled: true, revealed: m.cells.map(() => 1) };
  await fetch(`${server.url}/api/maps/${m.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m) });

  const w = await server.api<World>("/api/worlds", { name: "Two", rulesetId: "srd5-lite" }), shared = await rules(w);
  const r = await bring(w.id, from, { pick: { maps: [m.id] } }), now = await all(w.id), got = now.maps[0]!, rs = await rules(now.world);
  assert.deepEqual([got.name, got.worldId, got.cells.length], [m.name, w.id, m.cells.length]);
  assert.deepEqual(got.tokens.map((t) => t.kind).sort(), ["monster", "npc"], "heroes stay where they are");
  assert.equal(got.tokens.find((t) => t.kind === "monster")!.hp, foe.maxHp, "wounds too");
  assert.equal(got.tokens.find((t) => t.npcId)!.npcId, now.npcs.find((n) => n.name === src.npcs[0]!.name)!.id);
  assert.ok(got.fog.revealed.every((x) => !x) && got.objects.every((o) => !o.props.opened));
  assert.ok(rs.bestiary!.some((b) => b.key === "sexton") && now.world.art!.monsters.sexton!.token);
  assert.ok(Object.keys(src.world.textures).some((t) => now.world.textures[t]), "and the ground it's painted with");

  // others play by the built-in rules, so this world has its own copy now
  assert.ok(r.ownRules && now.world.rulesetId !== w.rulesetId);
  assert.deepEqual(await rules(w), shared, "theirs are as they were");
  const more = await bring(w.id, { campaign: "drowned-bell" }, { pick: { creatures: ["sexton"] } });
  assert.deepEqual([more.ownRules, more.world.rulesetId, more.plan.here.length], [false, now.world.rulesetId, 1], "he is here already");
  assert.deepEqual(await errors(w.id), []);

  // deleting the first world takes nothing from the second
  await fetch(`${server.url}/api/worlds/${from.world}`, { method: "DELETE" });
  assert.equal((await fetch(`${server.url}/api/assets/${now.world.art!.monsters.sexton!.token}/file`)).status, 200);
});

test("a trigger and the scenes round it work in the other world", { timeout: 60_000 }, async () => {
  const a = await server.api<World>("/api/worlds", { name: "From", from: "drowned-bell", copy: true }), b = await server.api<World>("/api/worlds", { name: "To", from: "drowned-bell" }), src = await all(a.id), from = { world: a.id };
  const lid = src.world.triggers!.find((t) => /strongbox/.test(t.name))!, answers = src.world.triggers!.find((t) => /answers the sexton/.test(t.name))!;
  const r = await bring(b.id, from, { pick: { triggers: [lid.id] } }), now = await all(b.id), t = now.world.triggers![0]!;
  assert.equal(now.world.triggers!.length, 1);
  assert.equal((t.when[0] as { map: string }).map, now.maps[0]!.id);
  assert.ok(t.on && t.id !== lid.id && r.plan.along.some((l) => l.kind === "maps"));
  assert.deepEqual(await errors(b.id), []);

  // its map is here now: the next one uses it
  const p = await plan(b.id, from, { pick: { triggers: [lid.id] } });
  assert.ok(p.here.some((l) => l.kind === "maps") && !p.along.some((l) => l.kind === "maps"));

  // a scene it needs isn't dragged along. It comes switched off, and says why
  const torn = await bring(b.id, from, { pick: { triggers: [answers.id] } });
  assert.match(torn.plan.notes.join(), /needs the scene.*switched off/);
  const off = torn.world.triggers!.at(-1)!;
  assert.deepEqual([off.on, (off.when[0] as { scene: string }).scene], [false, ""]);

  assert.equal(torn.plan.notes.length, 1, "once is enough");

  // together with the scene it's whole. Links between chosen scenes stay
  const q = src.quests[0]!, sexton = q.nodes.find((n) => n.id === "sexton")!, link = q.edges.find((e) => e.to === "sexton")!, want = { pick: { scenes: [link.from, "sexton"], triggers: [answers.id] } };
  const both = await bring(b.id, from, want), after = await all(b.id), made = after.quests[0]!;
  assert.deepEqual([after.quests.length, made.id, made.nodes.length, made.edges.length], [1, both.questId, 2, 1]);
  const copy = made.nodes.find((n) => n.title === sexton.title)!;
  assert.equal((both.world.triggers!.at(-1)!.when[0] as { scene: string }).scene, copy.id);
  assert.ok(both.world.triggers!.at(-1)!.on && after.maps.some((m) => m.id === copy.mapId) && copy.encounter!.monsters.length);
  assert.deepEqual(copy.npcIds.map((x) => after.npcs.find((n) => n.id === x)!.name).sort(), sexton.npcIds.map((x) => src.npcs.find((n) => n.id === x)!.name).sort());

  // into a quest that has a beginning, below what's there
  const low = Math.max(...made.nodes.map((n) => n.y)), start = q.nodes.find((n) => n.type === "start")!.id;
  await bring(b.id, from, { pick: { scenes: [start] }, questId: made.id });
  await bring(b.id, from, { pick: { scenes: [start] }, questId: made.id });
  const full = (await all(b.id)).quests[0]!;
  assert.equal(full.nodes.filter((n) => n.type === "start").length, 1);
  assert.ok(full.nodes.slice(2).every((n) => n.y > low));
  await assert.rejects(bring(b.id, from, { pick: { scenes: ["nowhere"] } }), /Choose again/);
  await assert.rejects(bring(b.id, { world: b.id }, { pick: { lore: ["x"] } }), /where to take it from/);
  await assert.rejects(bring(b.id, from, { pick: {} }), /Choose something/);

  // and it can be tried out
  await server.api(`/api/worlds/${b.id}/characters`, { name: "Kestrel", classKey: "rogue" });
  const table = await server.api<{ room: string }>(`/api/worlds/${b.id}/try`, { as: "player" }), bot = await new Bot().join(server.url, table.room);
  await hero(bot, "Kestrel");
  assert.ok(bot.map.cells.length);
  bot.close();
});

test("a group and a countdown bring what makes them", { timeout: 60_000 }, async () => {
  const a = await server.api<World>("/api/worlds", { name: "Clock", from: "drowned-bell", copy: true }), b = await server.api<World>("/api/worlds", { name: "Tower", from: "drowned-bell" }), maps = (await all(a.id)).maps, m = maps[1]!;
  m.tokens.push({ id: "g1", name: "Rat", x: 1, y: 1, size: 1, color: "#fff", kind: "monster", monster: "giant-rat", hp: 1, maxHp: 1, idle: true, home: { x: 1, y: 1 }, group: "lodgers" });
  const save = (path: string, body: unknown) => fetch(server.url + path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await save(`/api/maps/${m.id}`, m);
  const list: Trigger[] = [
    { id: "start", name: "Wind it up", on: true, when: [], do: [{ k: "timer", timer: "tide", seconds: 60 }, { k: "spawn", map: m.id, creature: "skeleton", count: 1, group: "late" }] },
    { id: "zero", name: "It strikes", on: true, when: [{ k: "timer", timer: "tide" }], do: [{ k: "narrate", text: "Twelve." }] },
    { id: "empty", name: "Nobody home", on: true, when: [{ k: "beaten", what: "lodgers" }], do: [{ k: "narrate", text: "Quiet." }] },
    { id: "gone", name: "They leave", on: true, when: [{ k: "beaten", what: "giant-rat", count: 1 }], do: [{ k: "remove", group: "late" }] },
  ];
  await save(`/api/worlds/${a.id}/triggers`, { triggers: list });
  const needs = async (id: string) => (await plan(b.id, { world: a.id }, { pick: { triggers: [id] } })).along.filter((l) => l.kind !== "lore").map((l) => l.name);
  assert.deepEqual(await needs("zero"), ["Wind it up", m.name]);
  assert.deepEqual(await needs("empty"), [m.name]);
  assert.deepEqual(await needs("gone"), ["Wind it up", m.name]);
  await bring(b.id, { world: a.id }, { pick: { triggers: ["empty", "zero", "gone"] } });
  assert.deepEqual(await errors(b.id), []);
  assert.deepEqual(await needs("zero"), [], "the countdown is there now");
});

test("between different games, the people and places come and the numbers stay", { timeout: 60_000 }, async () => {
  const w = await server.api<World>("/api/worlds", { name: "Far future", rulesetId: "grimdark-d6" }), from = { campaign: "drowned-bell" }, s = await shelf(w.id, from);
  assert.equal(s.alike, false);
  await assert.rejects(bring(w.id, from, { pick: { creatures: ["sexton"] } }), /belongs to other rules/);
  const r = await bring(w.id, from, { pick: { people: s.goods.people.map((x) => x.id), maps: s.goods.maps.map((x) => x.id), triggers: s.goods.triggers.map((x) => x.id) } }), now = await all(w.id), rs = await rules(now.world);
  assert.equal(now.npcs.length, s.goods.people.length);
  assert.ok(now.npcs.every((n) => !n.recruit && (n.shop ?? []).every((x) => rs.items.some((i) => i.key === x.item))), "nobody sells or asks for what isn't in these rules");
  assert.ok(now.maps.every((m) => m.tokens.every((t) => !t.monster) && m.objects.every((o) => o.type !== "chest" || rs.lootTables.some((t) => t.key === o.props.lootTable))));
  assert.match(r.plan.notes.join(), /can't join the party here/);
  assert.match(r.plan.notes.join(), /does a little less here/, "the silver under the statue");
  assert.equal(r.ownRules, false);
  const bad = new Set((await errors(w.id)).map((e) => /^trigger "([^"]+)"/.exec(e)?.[1]).filter(Boolean));
  for (const t of now.world.triggers!) assert.equal(t.on, !bad.has(t.name), `${t.name}: what's broken is off, and what's off is broken`);
});
