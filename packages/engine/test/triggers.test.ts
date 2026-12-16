import assert from "node:assert/strict";
import { test } from "node:test";
import { DO_STEPS, SRD5, TERRAIN, WHEN_STEPS, checkTriggers, due, findArea, freshStory, generateMap, holds, namesFrom, renameRefs, sayTrigger, type Facts, type MapDoc, type Trigger } from "../src/index.ts";

const map = generateMap("dungeon", { seed: "t", worldId: "w", width: 40, height: 30 });
map.id = "m1";
map.rooms.push({ x: 2, y: 3, w: 4, h: 2, name: "Ambush", drawn: true });
const facts = (over: Partial<Facts> = {}): Facts => ({ flags: [], story: freshStory(), mapId: "m1", map, anyMap: (id) => (id === "m1" ? map : undefined), party: [{ x: 3, y: 3 }, { x: 20, y: 20 }], standing: () => 0, npc: () => undefined, has: () => 0, scene: () => undefined, ...over });

test("locations are found by name, and conditions read the state of things", () => {
  assert.equal(findArea(map, "ambush")!.w, 4);
  const area = { k: "area", map: "m1", area: "Ambush" } as const;
  assert.ok(holds({ ...area, who: "any" }, facts()));
  assert.ok(!holds({ ...area, who: "all" }, facts()));
  assert.ok(holds({ ...area, who: "all" }, facts({ party: [{ x: 5, y: 4 }] })), "the far corner is inside");
  assert.ok(!holds({ ...area, who: "any" }, facts({ party: [{ x: 6, y: 4 }] })), "one past it isn't");
  assert.ok(holds({ ...area, who: "any" }, facts({ party: [], passed: new Set(["m1/ambush"]) })), "walking through counts");
  assert.ok(holds({ ...area, who: "left" }, facts({ party: [{ x: 9, y: 9 }], story: { ...freshStory(), been: ["m1/ambush"] } })));
  assert.ok(!holds({ ...area, who: "any" }, facts({ mapId: "m2", map: undefined })));
  const beaten = { ...freshStory(), beaten: { wolves: 2 } };
  assert.ok(!holds({ k: "beaten", what: "Wolves" }, facts({ story: beaten, standing: () => 1 })), "one is left");
  assert.ok(holds({ k: "beaten", what: "Wolves" }, facts({ story: beaten })));
  assert.ok(holds({ k: "beaten", what: "Wolves", count: 2 }, facts({ story: beaten, standing: () => 1 })));
  assert.ok(holds({ k: "flag", expr: "a & !b" }, facts({ flags: ["a"] })) && holds({ k: "flag", expr: "b", not: true }, facts({ flags: ["a"] })));
  assert.ok(!holds({ k: "timer", timer: "x" }, facts()) && holds({ k: "timer", timer: "x" }, facts({ story: { ...freshStory(), timers: { x: { left: 0 } } } })));
});

test("a trigger goes off once, or each time its conditions turn true", () => {
  const t = (id: string, o: Partial<Trigger> = {}): Trigger => ({ id, name: id, on: true, when: [{ k: "flag", expr: "go" }], do: [{ k: "narrate", text: "x" }], ...o });
  const once = t("once"), each = t("each", { repeat: true }), off = t("off", { on: false }), fight = t("fight", { do: [{ k: "fight", title: "F", monsters: [{ key: "giant-rat", count: 1 }] }] });
  const all = [once, each, off, fight], story = freshStory();
  const ids = (f: Facts, fighting = false) => due(all, f, fighting).fire.map((x) => x.id);
  assert.deepEqual(ids(facts()), []);
  assert.deepEqual(ids(facts({ flags: ["go"] })), ["once", "each", "fight"]);
  assert.deepEqual(ids(facts({ flags: ["go"] }), true), ["once", "each"], "a fight can't start in a fight");
  assert.deepEqual(ids(facts({ flags: ["go"], story: { ...story, held: ["once", "each", "fight"], fired: { once: 1, each: 1, fight: 1 } } })), [], "still true isn't turning true");
  assert.deepEqual(ids(facts({ flags: ["go"], story: { ...story, fired: { once: 1, each: 1, fight: 1 }, later: [{ trigger: "fight", step: 0 }] } })), ["each", "fight"], "a lost fight can come again");
  assert.deepEqual(ids(facts({ flags: ["go"], story: { ...story, on: { off: true, once: false } } })), ["each", "off", "fight"]);
  assert.equal(due([t("start", { when: [] })], facts(), false).fire.length, 1);
  assert.equal(due([t("map", { map: "m2" })], facts({ flags: ["go"] }), false).fire.length, 0);
});

test("every step has a sentence, and checks name what's wrong", () => {
  const full = (specs: typeof WHEN_STEPS) => specs.map((s) => Object.fromEntries([["k", s.k], ...s.fields.map((f) => [f.key, f.type === "items" ? [{ item: "torch" }] : f.type === "creatures" ? [{ key: "giant-rat", count: 2 }] : f.type === "coins" ? { gp: 3 } : f.type === "flags" ? ["a"] : f.type === "number" ? 2 : f.options?.[0]!.key ?? "x"])]));
  const t = { id: "t", name: "T", on: true, when: full(WHEN_STEPS), do: full(DO_STEPS) } as unknown as Trigger;
  const s = sayTrigger(t, namesFrom({ maps: [], npcs: [], lore: [], quests: [], triggers: [], rs: SRD5 }));
  assert.ok(s.when.length > 100 && s.do.length === DO_STEPS.length && s.do.every((x) => x && !x.includes("undefined")), JSON.stringify(s));
  const world = { maps: [{ id: "m1", doc: map }], npcs: [{ id: "ann", topics: [{ key: "hat" }] }], lore: [], scenes: [{ id: "s1" }], rs: SRD5, terrain: TERRAIN };
  const bad = checkTriggers({ ...world, triggers: [{ id: "a", name: "A", on: true, when: [{ k: "area", map: "m1", area: "Nowhere", who: "any" }, { k: "npc", npc: "bob", is: "talked" }, { k: "flag", expr: "a &&& b" }], do: [{ k: "spawn", map: "m1", creature: "wulf", count: 1 }, { k: "scene", scene: "" }, { k: "harm", dice: "2q6" }, { k: "fight", title: "X" }] }] }).errors.join("\n");
  for (const x of [/Nowhere/, /no person "bob"/, /a &&& b/, /wulf/, /"Scene" is missing/, /2q6/, /has no creatures/]) assert.match(bad, x);
  const good = checkTriggers({ ...world, triggers: [{ id: "a", name: "A", on: true, when: [{ k: "area", map: "m1", area: "Ambush", who: "any" }], do: [{ k: "spawn", map: "m1", creature: "giant-rat", count: 2, group: "pack" }, { k: "fight", title: "The pack", group: "pack" }, { k: "terrain", map: "m1", area: "Ambush", terrain: "water" }] }] });
  assert.deepEqual(good, { errors: [], warnings: [] });
  const moved = renameRefs([{ id: "a", name: "A", on: true, map: "m1", when: [{ k: "npc", npc: "ann", is: "talked" }], do: [{ k: "move", map: "m1", area: "Ambush" }] }], { map: (x) => `${x}!`, npc: (x) => `${x}?`, lore: (x) => x })[0]!;
  assert.deepEqual([moved.map, (moved.when[0] as { npc: string }).npc, (moved.do[0] as { map: string; area: string }).map, (moved.do[0] as { area: string }).area], ["m1!", "ann?", "m1!", "Ambush"]);
});

test("an ambush by creatures that already keep watch gets a warning", () => {
  const map = (watch: number) => ({ id: "m", doc: { name: "Flats", tokens: [{ id: "t", name: "Rat", x: 1, y: 1, size: 1, color: "#000", kind: "monster", group: "Raiders", watch }], rooms: [], objects: [] } as unknown as MapDoc });
  const check = (watch: number) => checkTriggers({ rs: SRD5, maps: [map(watch)], npcs: [], lore: [], scenes: [], terrain: [], triggers: [{ id: "a", name: "Ambush", on: true, when: [], do: [{ k: "fight", title: "Ambush", group: "Raiders" }] }] });
  assert.deepEqual(check(0), { errors: [], warnings: [] });
  assert.match(check(5).warnings.join(), /may attack before/);
});
