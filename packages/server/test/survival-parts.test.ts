// What happens at the seams: parts of survival games in files and in worlds by
// other rules, new rules under heroes who were there already, and how far a
// camp's days, its tracks and its triggers keep up with each other.

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { GRIMDARK, SRD5, STORY2D6, SURVIVAL, buildSheet, campOf, withSurvival, type Character, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Ruleset, type Trigger, type World } from "@tta/engine";
import type { Brought, Plan, Shelf, Want } from "../src/campaign/bring.ts";
import { checkFolder } from "../src/campaign/build.ts";
import { baseRules, openPackage } from "../src/campaign/library.ts";
import { Bot, TestServer, hero } from "./bot.ts";
import { CONTENT } from "./bundles.ts";

const server = new TestServer();
before(async () => { await server.start(); });
after(async () => { await server.stop(); });

const send = async (path: string, body: BodyInit, type: string) => { const r = await fetch(server.url + path, { method: "POST", headers: { "Content-Type": type }, body }); assert.equal(r.status, 200, await r.clone().text().catch(() => "")); return r; };
const save = async (w: string, want: Want) => Buffer.from(await (await send(`/api/worlds/${w}/parts`, JSON.stringify(want), "application/json")).arrayBuffer());
const open = async (w: string, data: Buffer | string, name = "x.parts") => (await (await send(`/api/worlds/${w}/bring/file?name=${name}`, data as BodyInit, "application/octet-stream")).json()) as { file: string; shelf: Shelf };
const take = (w: string, from: object, want: Want) => server.api<Brought>(`/api/worlds/${w}/bring`, { ...want, from }), plan = (w: string, from: object, want: Want) => server.api<Plan>(`/api/worlds/${w}/bring`, { ...want, from, dry: true });
const make = (name: string, rulesetId = "survival-d6", more: object = {}) => server.api<World>("/api/worlds", { name, rulesetId, ...more }), get = <T>(path: string) => server.api<T>(path), world = (id: string) => get<World>(`/api/worlds/${id}`);
const rules = async (id: string) => get<Ruleset>(`/api/rulesets/${(await world(id)).rulesetId}`);
const put = async <T>(path: string, body: unknown) => { const r = await fetch(server.url + path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, await r.clone().text()); return await r.json() as T; };
/** Rules of its own for a world, with something more in them. */
const grow = async (w: World, more: (rs: Ruleset) => void) => { const own = await server.api<Ruleset>(`/api/rulesets/${w.rulesetId}/fork`, { name: `${w.name} rules` }), rs = await get<Ruleset>(`/api/rulesets/${own.id}`); more(rs); await put(`/api/rulesets/${own.id}`, rs); await put(`/api/worlds/${w.id}`, { rulesetId: own.id }); };
const scene = (id: string, more: object = {}) => ({ id, type: "scene", title: id, text: `At ${id}.`, dmNotes: "", npcIds: [], onEnter: {}, x: 0, y: 0, ...more });
const map = (w: string, kind: string) => server.api<{ id: string }>(`/api/worlds/${w}/maps/generate`, { kind, name: kind });

test("a few things out of a survival game open anywhere", { timeout: 60_000 }, async () => {
  const a = await make("Camp"), l = await server.api<LoreEntry>(`/api/worlds/${a.id}/lore`, { title: "The well", body: "Deep." });
  const f = await save(a.id, { pick: { lore: [l.id], items: ["ration"], callings: ["scout"], conditions: ["hungry", "exposed"] } });
  const same = await make("Other camp"), five = await make("Elves", "srd5-lite"), here = await open(same.id, f), far = await open(five.id, f);
  assert.deepEqual([here.shelf.alike, here.shelf.goods.lore.length, here.shelf.goods.ruleset.length], [true, 1, 0]);
  // conditions go anywhere, and are made to fit where the skills are others
  const want = { pick: { conditions: ["hungry", "exposed"] } };
  assert.match((await plan(five.id, { file: far.file }, want)).notes.join(), /Hungry and Chilled through go by skills/);
  await take(five.id, { file: far.file }, want);
  const rs = await rules(five.id), cold = rs.conditions.find((c) => c.key === "exposed")!;
  assert.deepEqual([rs.conditions.find((c) => c.key === "hungry")!.mods!.skills, cold.harm!.skill], [{ athletics: -1 }, "survival"]);
});

test("lore that doesn't say who may read it is the DM's", { timeout: 60_000 }, async () => {
  const w = await make("Secrets"), f = await open(w.id, JSON.stringify([{ title: "The twist", body: "It was her." }, { title: "The well", body: "Deep.", visibility: "public" }]), "old.lore.json");
  await take(w.id, { file: f.file }, { pick: { lore: f.shelf.goods.lore.map((x) => x.id) } });
  assert.deepEqual((await get<LoreEntry[]>(`/api/worlds/${w.id}/lore`)).map((l) => [l.title, l.visibility]).sort(), [["The twist", "dm"], ["The well", "public"]]);
});

test("an older quest or map keeps who and what it speaks of in the world it came from", { timeout: 60_000 }, async () => {
  const w = await make("Home", "srd5-lite"), [m, n, l] = await Promise.all([map(w.id, "town"), server.api<Npc>(`/api/worlds/${w.id}/npcs`, { name: "Oda" }), server.api<LoreEntry>(`/api/worlds/${w.id}/lore`, { title: "The well" })]);
  const q = await server.api<QuestLine>(`/api/worlds/${w.id}/quests`, { title: "Old", summary: "", nodes: [scene("a", { type: "start", npcIds: [n.id], mapId: m.id, onEnter: { revealLore: [l.id] } })], edges: [] });
  const f = await open(w.id, JSON.stringify(q), "old.quest.json"), r = await take(w.id, { file: f.file }, { pick: { scenes: ["a"] }, questId: "new" });
  const got = (await get<QuestLine[]>(`/api/worlds/${w.id}/quests`)).find((x) => x.id === r.questId)!.nodes[0]!;
  assert.deepEqual([got.npcIds, got.mapId, got.onEnter.revealLore, r.plan.notes], [[n.id], m.id, [l.id], []]);
  const doc = await get<MapDoc>(`/api/maps/${m.id}`);
  doc.tokens.push({ id: "t1", name: "Oda", npcId: n.id, x: 3, y: 3, side: "neutral" } as unknown as MapDoc["tokens"][0]);
  const g = await open(w.id, JSON.stringify(doc), "old.map.json"), made = (await take(w.id, { file: g.file }, { pick: { maps: [m.id] } })).made.maps![0]!;
  assert.ok((await get<MapDoc>(`/api/maps/${made}`)).tokens.some((t) => t.npcId === n.id));
  // elsewhere nobody knows them, and that's said
  const far = await make("Away", "srd5-lite"), h = await open(far.id, JSON.stringify(q), "old.quest.json");
  assert.match((await plan(far.id, { file: h.file }, { pick: { scenes: ["a"] } })).notes.join(), /a speaks of people, maps or lore that are neither/);
});

test("heroes go with their calling, and new rules leave nobody behind", { timeout: 60_000 }, async () => {
  const a = await make("Lamps", "srd5-lite"), b = await make("Away", "srd5-lite");
  await grow(a, (rs) => { rs.classes!.push({ ...structuredClone(rs.classes![0]!), key: "lamplighter", name: "Lamplighter" }); });
  const lou = await server.api<Character>(`/api/worlds/${a.id}/characters`, { name: "Lou", classKey: "lamplighter" }), want = { pick: { heroes: [lou.id] }, without: ["callings:lamplighter"] };
  const p = await plan(b.id, { world: a.id }, want);
  assert.deepEqual([p.picked.length, p.along.filter((l) => l.kind === "callings").map((l) => l.off)], [0, [true]]);
  assert.match(p.notes.join(), /Lou can't do without their calling/);
  await take(b.id, { world: a.id }, { pick: want.pick });
  assert.equal((await get<Character[]>(`/api/worlds/${b.id}/characters`)).length, 1);

  // all of the rules of another game, with somebody here already
  const finn = await server.api<Character>(`/api/worlds/${b.id}/characters`, { name: "Finn", classKey: "fighter", level: 2, story: "From the hills." }), grim = await make("Grim", "grimdark-d6");
  assert.match((await take(b.id, { world: grim.id }, { pick: { ruleset: ["all"] } })).plan.notes.join(), /Finn has a calling that these rules don't know/);
  const now = await rules(b.id), there = (await get<Character[]>(`/api/worlds/${b.id}/characters`)).find((c) => c.id === finn.id)!;
  assert.match(buildSheet(now, there).subtitle, /not in these rules/);
  const next = await put<Character>(`/api/characters/${finn.id}`, { classKey: "medic" });
  assert.deepEqual([next.id, next.classKey, next.level, next.story, next.rulesetId, buildSheet(now, next).maxHp > 1], [finn.id, "medic", 2, "From the hills.", now.id, true]);
  assert.equal((await put<Character>(`/api/characters/${finn.id}`, { classKey: "gunner" })).classKey, "medic", "one that fits is kept");
});

test("all of the rules bring the pictures of all their creatures", { timeout: 60_000 }, async () => {
  const a = await make("Bell", "", { from: "drowned-bell", copy: true }), b = await make("Empty", "srd5-lite"), src = Object.keys((await world(a.id)).art!.monsters);
  const f = await save(a.id, { pick: { ruleset: ["all"] } });
  await take(b.id, { file: (await open(b.id, f)).file }, { pick: { ruleset: ["all"] } });
  const art = (await world(b.id)).art!.monsters;
  assert.ok(src.length >= 4 && src.every((k) => art[k]?.token), `${Object.keys(art)} of ${src}`);
  assert.equal((await fetch(`${server.url}/api/assets/${art[src[0]!]!.token}/file`)).status, 200);
});

test("what gets another key is called by it everywhere", { timeout: 60_000 }, async () => {
  const lamp = (text: string) => ({ key: "moon-lamp", name: "Moon lamp", description: text }), a = await make("From", "srd5-lite"), b = await make("To", "srd5-lite");
  await grow(b, (rs) => { rs.items.push(lamp("Another one altogether.")); });
  await grow(a, (rs) => { rs.items.push(lamp("It only shines down.")); rs.lootTables.push({ key: "attic", name: "Attic", rolls: "1", entries: [{ weight: 1, item: "moon-lamp" }] }); rs.classes!.push({ ...structuredClone(rs.classes![0]!), key: "lamplighter", name: "Lamplighter", kit: [{ item: "moon-lamp" }] }); });
  const ann = await server.api<Character>(`/api/worlds/${a.id}/characters`, { name: "Ann", classKey: "lamplighter" });
  await take(b.id, { world: a.id }, { pick: { items: ["moon-lamp"], tables: ["attic"], callings: ["lamplighter"], heroes: [ann.id] } });
  const rs = await rules(b.id), came = (await get<Character[]>(`/api/worlds/${b.id}/characters`)).find((c) => c.name === "Ann")!;
  assert.equal(rs.items.find((i) => i.key === "moon-lamp-2")!.description, "It only shines down.");
  assert.deepEqual([rs.lootTables.find((t) => t.key === "attic")!.entries[0]!.item, rs.classes!.find((c) => c.key === "lamplighter")!.kit[0]!.item, came.inventory.some((i) => i.key === "moon-lamp-2"), came.inventory.some((i) => i.key === "moon-lamp")], ["moon-lamp-2", "moon-lamp-2", true, false]);
});

test("a scene from a survival game finds its place by other rules", { timeout: 60_000 }, async () => {
  const a = await make("Camp"), b = await make("Grim", "grimdark-d6");
  await server.api(`/api/worlds/${a.id}/quests`, { title: "Q", summary: "", nodes: [scene("a", { type: "start", onEnter: { stock: { food: 3 }, journey: 0 }, checks: [{ id: "c", label: "Dig", skill: "athletics", dc: 8, success: { text: "Yes.", stock: { water: 1 } }, failure: { text: "No.", stock: { food: -1 }, conditions: ["infected"] } }] }), scene("z", { type: "ending" })], edges: [{ id: "e", from: "a", to: "z", label: "On", condition: "" }] });
  const trig = (id: string, t: Partial<Trigger>): Trigger => ({ id, name: id, on: true, when: [{ k: "flag", expr: "go" }], do: [{ k: "narrate", text: "Hm." }], ...t } as Trigger);
  await put(`/api/worlds/${a.id}/triggers`, { triggers: [trig("low", { when: [{ k: "stock", what: "food", is: "under", n: 5 }], do: [{ k: "condition", condition: "infected" }] }), trig("gift", { do: [{ k: "stock", what: "food", n: 2 }, { k: "narrate", text: "Bread." }] })] });
  const want = { pick: { scenes: ["a", "z"], triggers: ["low", "gift"] } }, p = await plan(b.id, { world: a.id }, want);
  assert.match(p.notes.join("\n"), /The trigger "low" needs supplies that these rules don't have/);
  assert.ok(p.notes.some((n) => n.includes('"a"') && n.includes("supplies that these rules don't have")) && p.along.some((l) => l.kind === "conditions" && l.id === "infected"));
  await take(b.id, { world: a.id }, want);
  const n = (await get<QuestLine[]>(`/api/worlds/${b.id}/quests`))[0]!.nodes.find((x) => x.title === "a")!, t = (await world(b.id)).triggers!, c = n.checks![0]!;
  assert.deepEqual([n.onEnter.stock, c.success.stock, c.failure.stock, c.failure.conditions], [undefined, undefined, undefined, ["infected"]]);
  assert.deepEqual([t.find((x) => x.name === "low")!.on, t.find((x) => x.name === "gift")!.on, t.find((x) => x.name === "gift")!.do.map((d) => d.k)], [false, true, ["narrate"]]);
  await put(`/api/worlds/${b.id}/triggers`, { triggers: t.filter((x) => x.name !== "low") });
  assert.deepEqual((await get<{ errors: string[] }>(`/api/worlds/${b.id}/check`)).errors, [], "and it can be packed");
});

test("a short journey is still one in a bundle", { timeout: 60_000 }, async () => {
  const w = await make("Short");
  await server.api(`/api/worlds/${w.id}/quests`, { title: "Q", summary: "", nodes: [scene("a", { type: "start" }), scene("z", { type: "ending", onEnter: { journey: 0 } })], edges: [{ id: "e", from: "a", to: "z", label: "On", condition: "" }] });
  await server.api(`/api/worlds/${w.id}/characters`, { name: "Ann", classKey: "leader" });
  const r = await fetch(`${server.url}/api/worlds/${w.id}/bundle`);
  assert.ok(r.ok, await r.clone().text());
  const c = openPackage(Buffer.from(await r.arrayBuffer()));
  assert.equal(c.data.quest.nodes.find((n) => n.title === "z")!.enter?.journey, 0);
});

test("rules are told by what's in them, not by whether they have a camp", () => {
  for (const b of [GRIMDARK, SRD5, STORY2D6]) assert.equal(baseRules({ ...withSurvival(b), id: "mine" }).id, b.id);
  assert.equal(baseRules({ ...SURVIVAL, id: "mine", survival: undefined }).id, "survival-d6");
});

test("the camp in the guide to campaign files works as it's written", () => {
  const dir = mkdtempSync(join(tmpdir(), "tta-guide-"));
  try {
    cpSync(join(CONTENT, "template"), dir, { recursive: true, filter: (f) => !f.includes(".build") });
    const part = /```jsonc\n("survival": [\s\S]*?)```/.exec(readFileSync(join(dir, "README.md"), "utf8"))![1]!, front = join(dir, "campaign.jsonc");
    writeFileSync(join(dir, "rules.jsonc"), `{ ${part} }`);
    writeFileSync(front, readFileSync(front, "utf8").replace('"rules": "srd5-lite"', '"rules": "survival-d6"'));
    // the template's own story is a fantasy one, so it can't play by these. The rules are what counts
    for (const f of ["people", "players", "maps.jsonc", "triggers.jsonc", "lore.jsonc"]) rmSync(join(dir, f), { recursive: true });
    writeFileSync(join(dir, "story.jsonc"), JSON.stringify({ title: "Q", summary: "", scenes: [{ id: "a", type: "start", title: "A", text: "A." }, { id: "z", type: "ending", title: "Z", text: "Z." }], links: [{ from: "a", to: "z", label: "On" }] }));
    const got = checkFolder(dir);
    assert.equal(got.folder.ruleset.survival?.camp, "Mill End");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("days, places and triggers keep up with each other", { timeout: 60_000 }, async () => {
  const w = await make("Last light"), [home, away] = await Promise.all([map(w.id, "town"), map(w.id, "wilds")]), rs = await rules(w.id);
  await server.api(`/api/worlds/${w.id}/characters`, { name: "Ann", classKey: "leader" });
  await server.api(`/api/worlds/${w.id}/quests`, { title: "Q", summary: "", nodes: [scene("camp", { type: "start", mapId: home.id, safe: true, checks: ["one", "two", "three"].map((id) => ({ id, label: id, skill: "athletics", dc: 40, success: { text: "Yes." }, failure: { text: "No.", stock: { threat: 1 } } })) }), scene("ridge", { mapId: away.id, onEnter: { journey: 2 } })], edges: [{ id: "e", from: "camp", to: "ridge", label: "Go", condition: "" }] });
  await put(`/api/worlds/${w.id}/triggers`, { triggers: [
    { id: "end", name: "Heard", on: true, when: [{ k: "stock", what: "threat", is: "over", n: 3 }], do: [{ k: "narrate", text: "Something comes." }, { k: "stock", what: "threat", n: 1 }, { k: "scene", scene: "ridge" }] },
  ] });
  const t = await server.api<{ room: string }>(`/api/worlds/${w.id}/try`, { as: "player" }), bot = await new Bot().join(server.url, t.room), camp = async () => campOf(rs, await world(bot.worldId))!;
  await hero(bot, "Ann");
  // two who go to bed at once sleep through one night
  assert.deepEqual([await bot.do({ t: "party.rest", kind: "long", day: 1 }), await bot.do({ t: "party.rest", kind: "long", day: 1 })], [null, null]);
  assert.equal((await camp()).day, 2);
  // the third noise brings threat to its end, from where it goes back by itself. The trigger saw it, and takes them away by the road
  for (const id of ["one", "two", "three"]) assert.equal(await bot.do({ t: "node.check", nodeId: "camp", checkId: id, charId: bot.mine[0]!.id }), null);
  await bot.until(() => bot.here === "ridge", "the trigger");
  await bot.until(() => bot.log.some((l) => /^Day 4/.test(l.text)), "two days on the road");
  const c = await camp();
  assert.deepEqual([c.day, c.stock.threat, c.reached], [4, 0, undefined], "and nobody there has heard of them");
  assert.equal(bot.log.filter((l) => l.text === "Something comes.").length, 1);
  bot.close();
});
