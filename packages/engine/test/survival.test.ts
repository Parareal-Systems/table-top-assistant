import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILTIN_RULESETS, SRD5, SURVIVAL, GRIMDARK, addItem, checkAction, dropStock, fitCondition, newTurn, stockSeen, withSurvival, build, buildSheet, campOf, changeStock, checkMod, craft, createCharacter, createRng, dailyUse, daysLeft, freshCamp, leaveMap, packed, passDay, travel, validateRuleset, checkTriggers, due, freshStory,
  type CampState, type Character, type Ruleset, type Trigger,
} from "../src/index.ts";

const rs = SURVIVAL, s = rs.survival!, rng = () => createRng("survival");
const hero = (classKey: string, name = classKey): Character => createCharacter(rs, { worldId: "w", name, classKey }, name);
const drop = (c: Character, key: string) => { c.inventory = c.inventory.filter((i) => i.key !== key); return c; };
const camp = (stock: Record<string, number> = {}, built: string[] = []): CampState => { const c = freshCamp(s); return { ...c, built, stock: { ...c.stock, ...stock } }; };
const calm: Ruleset = { ...rs, survival: { ...s, weather: undefined, nights: { safe: "1", open: undefined } } };

test("a day uses what the people there need, and what's built changes that", () => {
  const c = camp();
  assert.deepEqual([dailyUse(s, c, "food"), dailyUse(s, c, "water"), dailyUse(s, c, "fuel"), dailyUse(s, c, "medicine")], [3, 3, 1, 0]);
  assert.deepEqual([daysLeft(s, c, "food"), daysLeft(s, c, "medicine")], [10, null]);
  const d = passDay(calm, c, [hero("leader")], { safe: true, night: true }, rng());
  assert.deepEqual([d.camp.day, d.camp.stock.food, d.camp.stock.water, d.camp.stock.fuel], [2, 27, 27, 7]);
  assert.deepEqual([c.day, c.stock.food], [1, 30], "the old one is as it was");
  assert.equal(passDay(calm, camp({}, ["grow-beds", "filter-bank"]), [], { safe: true, night: true }, rng()).camp.stock.water, 31, "it makes more than they drink");
});

test("at home they eat from the stores, on the road from their packs, and they share", () => {
  const a = hero("leader", "Ann"), b = drop(hero("hunter", "Ben"), "ration"), c = camp();
  const home = passDay(calm, c, [a, b], { safe: true, night: true }, rng());
  assert.deepEqual(home.party.map((x) => [x.inventory.filter((i) => i.key === "ration").length, x.conditions.length]), [[1, 0], [0, 0]]);
  const road = passDay(calm, c, [a, b], { safe: false, night: true }, rng());
  assert.deepEqual(road.party.map((x) => x.conditions), [[], ["hungry"]], "there was one ration between them");
  assert.ok(road.party.every((x) => !x.inventory.some((i) => i.key === "ration" || i.key === "water-bottle")));
  a.inventory.push({ ...a.inventory.find((i) => i.key === "ration")!, id: "more", qty: 1 });
  assert.deepEqual(passDay(calm, c, [a, b], { safe: false, night: true }, rng()).party.map((x) => x.conditions), [[], []], "Ann had one to spare");
  assert.equal(road.camp.stock.food, 27, "the camp eats whether they're there or not");
});

test("going without costs something until it's over, and never kills", () => {
  let c = camp({ water: 1 }), party = [drop(hero("medic", "Ann"), "water-bottle")];
  const day = (o = { safe: true, night: true }) => { const d = passDay(calm, c, party, o, rng()); c = d.camp; party = d.party; return d.lines.map((l) => l.text).join(" "); };
  assert.match(day(), /The tap coughs.*Morale −1.*Ann goes without water and is now dehydrated/);
  assert.deepEqual([party[0]!.conditions, c.stock.water, c.stock.morale], [["dehydrated"], 0, 5]);
  assert.equal(checkMod(buildSheet(calm, party[0]!), "tech"), -1, "every roll");
  party[0]!.hp = 2;
  assert.match(day({ safe: false, night: false }), /Ann loses 1 wound \(dehydrated\)/);
  for (let i = 0; i < 6; i++) day({ safe: false, night: false });
  assert.equal(party[0]!.hp, 1);
  c.stock.water = 50;
  day();
  assert.ok(!party[0]!.conditions.includes("dehydrated"), "a drink ends it");
});

test("morale that's gone takes people along", () => {
  const c = changeStock(s, camp({ morale: 2 }), { morale: -5 });
  assert.deepEqual([c.camp.stock.morale, c.camp.stock.people], [3, 10]);
  assert.match(c.lines.map((l) => l.text).join(" "), /Morale −2\..*empty beds.*people −2/);
  assert.equal(changeStock(s, camp(), { morale: 99, nonsense: 5 }).camp.stock.morale, 10, "no higher than its end, and what isn't known is left out");
  assert.equal(leaveMap(s, camp({ threat: 2, morale: 1 })).stock.threat, 0);
  assert.equal(leaveMap(s, camp({ threat: 2, morale: 1 })).stock.morale, 1);
});

test("building and making things cost what they cost", () => {
  assert.throws(() => build(s, camp({ materials: 1 }), "workshop"), /needs 3 materials more/);
  const b = build(s, camp({ materials: 9, medicine: 2 }), "infirmary");
  assert.deepEqual([b.camp.built, b.camp.stock.materials, b.camp.stock.medicine, b.camp.stock.people], [["infirmary"], 7, 0, 14]);
  assert.throws(() => build(s, b.camp, "infirmary"), /there already/);
  assert.throws(() => craft(s, b.camp, "make-pack"), /takes Workshop/);
  assert.deepEqual([craft(s, camp(), "pack-ration").camp.stock.food, craft(s, camp(), "pack-ration").made.item], [29, "ration"]);
  assert.equal(campOf(rs, {})!.day, 1);
  assert.equal(campOf(GRIMDARK, {}), undefined);
});

test("a full pack slows you down, and what's worn doesn't count", () => {
  const a = hero("leader"), was = buildSheet(rs, a);
  assert.deepEqual(was.load, { used: 2.5, slots: 5 });
  a.inventory.push({ id: "x", key: "fuel-can", name: "Fuel can", qty: 3, description: "" });
  const now = buildSheet(rs, a);
  assert.deepEqual([now.load!.used, now.speed, now.skills.find((k) => k.key === "stealth")!.mod], [5.5, was.speed - 3, was.skills.find((k) => k.key === "stealth")!.mod - 2]);
  a.inventory.push({ id: "y", key: "big-pack", name: "Frame pack", qty: 1, equipped: true, description: "" });
  assert.deepEqual(buildSheet(rs, a).load, { used: 5.5, slots: 7 });
  assert.equal(packed(rs, a), 5.5);
  a.conditions = ["exhausted", "overloaded"]; a.abilities.M = 3;
  assert.equal(buildSheet(rs, a).speed, 1, "they can always drag themselves along");
});

test("the road: weather, what ails you, and the days it takes", () => {
  const storm: Ruleset = { ...rs, survival: { ...s, weather: { ...s.weather!, on: 6, events: [{ text: "Hail.", skill: "lore", dc: 99, condition: "exposed" }] } } };
  const t = travel(storm, camp(), [hero("scout", "Ann")], 0, rng());
  assert.deepEqual([t.camp.day, t.party[0]!.conditions], [1, ["exposed"]]);
  assert.match(t.lines.at(-1)!.text, /Hail\. Ann is chilled through/);
  const cold = { ...hero("scout", "Ann"), conditions: ["exposed"] }, hard: Ruleset = { ...calm, conditions: rs.conditions.map((c) => (c.key === "exposed" ? { ...c, harm: { ...c.harm!, dc: 99 } } : c)) };
  const two = travel(hard, camp(), [cold], 2, rng());
  assert.deepEqual([two.camp.day, two.party[0]!.hp], [3, cold.hp - 1], "once for the journey, not for each day of it");
  const home = passDay(calm, two.camp, two.party, { safe: true, night: true }, rng());
  assert.ok(!home.party[0]!.conditions.includes("exposed"));
});

test("wounds heal slowly, and an infection needs medicine", () => {
  const a = { ...hero("medic", "Ann"), hp: 1, conditions: ["infected", "exhausted"], used: { patch: 2 } }, sure: Ruleset = { ...calm, conditions: rs.conditions.map((c) => (c.key === "infected" ? { ...c, harm: { every: "day" as const, damage: "1", skill: "medicine", dc: 2 } } : c)) };
  const safe = passDay(sure, camp(), [a], { safe: true, night: true }, rng()).party[0]!, open = passDay(sure, camp(), [a], { safe: false, night: true }, rng()).party[0]!;
  assert.deepEqual([safe.hp, safe.conditions, safe.used], [2, ["infected"], {}]);
  assert.deepEqual([open.hp, open.conditions.includes("exhausted")], [1, true]);
  assert.ok(buildSheet(rs, a).actions.some((x) => x.effect.cures?.includes("infected")));
});

test("mistakes in the survival part are named", () => {
  const bad = (f: (x: Ruleset) => void) => { const x = structuredClone(rs); f(x); return validateRuleset(x).errors.join("; "); };
  assert.equal(bad(() => undefined), "");
  assert.match(bad((x) => { x.survival!.supplies[0]!.daily = "ceil(folk / 4)"; }), /"folk" means nothing.*people/);
  assert.match(bad((x) => { x.survival!.supplies[0]!.short!.condition = "bored"; }), /no condition "bored"/);
  assert.match(bad((x) => { x.survival!.builds![0]!.cost = { gold: 1 }; }), /no supply or track "gold"/);
  assert.match(bad((x) => { x.survival!.recipes![0]!.item = "cake"; }), /no item "cake"/);
  assert.match(bad((x) => { x.survival!.tracks![0]!.end!.to = 0; }), /stay at its end/);
  assert.match(bad((x) => { x.conditions[0]!.harm = { every: "day", damage: "1dx" }; }), /condition hungry/);
  const odd = structuredClone(rs); odd.items.find((i) => i.key === "ration")!.supply = { cheese: 1 };
  assert.match(validateRuleset(odd).warnings.join(), /Ration can't be put in store: there is no supply "cheese"/);
});

test("triggers can wait for supplies and days", () => {
  const t = (id: string, when: Trigger["when"]): Trigger => ({ id, name: id, on: true, when, do: [{ k: "stock", what: "morale", n: -1 }] });
  const list = [t("low", [{ k: "stock", what: "food", is: "under", n: 10 }]), t("rich", [{ k: "stock", what: "food", is: "over", n: 30 }]), t("third", [{ k: "day", n: 3 }])];
  const facts = (food: number, day: number) => ({ flags: [], story: freshStory(), party: [], anyMap: () => undefined, standing: () => 0, npc: () => undefined, has: () => 0, scene: () => undefined, stock: (k: string) => (k === "food" ? food : 0), day });
  assert.deepEqual([due(list, facts(9, 1), false).fire.map((x) => x.id), due(list, facts(30, 3), false).fire.map((x) => x.id)], [["low"], ["rich", "third"]]);
  const check = (r: Ruleset) => checkTriggers({ maps: [], npcs: [], lore: [], scenes: [], triggers: list, rs: r, terrain: [] }).errors.length;
  assert.deepEqual([check(rs), check(GRIMDARK) > 0], [0, true]);
});

test("any kind of game can have it", () => {
  for (const base of BUILTIN_RULESETS.filter((r) => !r.survival)) {
    const x = withSurvival(base), v = validateRuleset(x);
    assert.deepEqual(v.errors, [], base.name);
    assert.ok(!base.survival && base.items.every((i) => x.items.includes(i)), "the rules it's made from stay as they were");
    const a = createCharacter(x, { worldId: "w", name: "Ann", classKey: x.classes![0]!.key }, "Ann"), d = travel(x, campOf(x, {})!, [a], 2, rng());
    assert.ok(d.party[0]!.conditions.includes("dehydrated") && d.party[0]!.hp >= 1, `${base.name}: nothing to drink for two days`);
    assert.ok(buildSheet(x, d.party[0]!).load!.slots >= 5);
    assert.ok(craft(x.survival!, d.camp, "pack-ration").made.item === "ration" && x.items.some((i) => i.key === "ration"));
  }
});

test("going without lasts until there is enough again, also after a good night", () => {
  const cold = passDay(calm, camp({ fuel: 0 }), [hero("leader", "Ann")], { safe: true, night: true }, rng());
  assert.deepEqual(cold.party[0]!.conditions, ["exposed"]);
  assert.deepEqual(passDay(calm, { ...cold.camp, stock: { ...cold.camp.stock, fuel: 5 } }, cold.party, { safe: true, night: true }, rng()).party[0]!.conditions, []);
});

test("a track that came to its end is seen there, though it went back", () => {
  const up = changeStock(s, camp({ threat: 2 }), { threat: 1 }).camp, down = changeStock(s, camp({ morale: 1 }), { morale: -1 }).camp;
  assert.deepEqual([up.stock.threat, stockSeen(up, "threat", "over"), stockSeen(up, "threat", "under")], [1, 3, 1]);
  assert.deepEqual([down.stock.morale, stockSeen(down, "morale", "under")], [3, 0]);
  assert.deepEqual(campOf(rs, { camp: up })!.reached, { threat: 3 });
});

test("added to other rules, everybody can carry what they start with, and use what they find", () => {
  for (const base of BUILTIN_RULESETS.filter((r) => !r.survival)) {
    const x = withSurvival(base), near = x.grid.cellDistance;
    for (const c of x.classes!) {
      const a = createCharacter(x, { worldId: "w", name: c.name, classKey: c.key }, "a"), was = buildSheet(x, a);
      assert.ok(was.load!.used <= was.load!.slots, `${base.name}, ${c.name}: ${was.load!.used} of ${was.load!.slots}`);
      const pack = addItem(x, a, "big-pack", 1); pack.equipped = true;
      assert.equal(buildSheet(x, a).load!.slots, was.load!.slots + 2, `${base.name}: a frame pack holds 2 more`);
    }
    const a = createCharacter(x, { worldId: "w", name: "Ann", classKey: x.classes![0]!.key }, "a");
    addItem(x, a, "medicine", 1); addItem(x, a, "dressing", 1);
    const sheet = buildSheet(x, a), me = { id: "t", side: "party", hp: a.hp, maxHp: sheet.maxHp, x: 0, y: 0, grid: x.grid.type, ch: a, effects: [], conditions: [] } as unknown as Parameters<typeof checkAction>[1];
    for (const k of ["medicine", "dressing"]) {
      const act = sheet.actions.find((y) => y.itemId && y.name === x.items.find((i) => i.key === k)!.use!.name)!;
      assert.ok(act.slot !== "reaction" && act.range! >= near, `${base.name}: ${k} reaches ${act.range}`);
      const ok = checkAction(x, me, act, newTurn(x, me, 1), sheet, { foes: [], seen: false });
      assert.ok(ok.ok, `${base.name}: ${k}: ${JSON.stringify(ok)}`);
    }
  }
  const five = withSurvival(SRD5), words = JSON.stringify([five.conditions.filter((c) => !SRD5.conditions.includes(c)), five.items.filter((i) => !SRD5.items.includes(i))]);
  assert.ok(!/Fieldcraft|inches|wound\b|D3 wounds/.test(words.replace(/Infected wound|infected wound/g, "")), "and what's said about them is true there");
});

test("a supply or a track can go, with everything that named it", () => {
  for (const k of [...s.supplies, ...s.tracks!].map((x) => x.key)) {
    const x = dropStock(rs, k), v = validateRuleset(x);
    assert.deepEqual([v.errors, v.warnings], [[], []], k);
    assert.ok(!JSON.stringify([x.survival!.builds, x.survival!.recipes!.map((r) => r.cost), x.items.map((i) => i.supply)]).includes(`"${k}":`), k);
  }
  assert.ok(!dropStock(rs, "medicine").survival!.recipes!.some((r) => r.key === "take-medicine"), "nothing is free because its price is gone");
  assert.equal(JSON.stringify(rs.survival), JSON.stringify(s));
});

test("a condition is made to fit rules that lack its skills", () => {
  const hungry = fitCondition(SRD5, rs.conditions.find((c) => c.key === "hungry")!), cold = fitCondition(SRD5, rs.conditions.find((c) => c.key === "exposed")!);
  assert.deepEqual([hungry.mods!.skills, cold.harm!.skill, cold.harm!.dc], [{ athletics: -1 }, "survival", 12]);
  assert.deepEqual(validateRuleset({ ...SRD5, conditions: [...SRD5.conditions, hungry, cold] }).errors, []);
  const same = rs.conditions[0]!;
  assert.equal(fitCondition(rs, same), same);
});

test("a hero whose calling isn't in the rules can still be looked at", () => {
  const lost = { ...createCharacter(SRD5, { worldId: "w", name: "Finn", classKey: "fighter" }, "f"), rulesetId: rs.id }, sheet = buildSheet(rs, lost);
  assert.ok(/fighter, not in these rules/.test(sheet.subtitle) && sheet.maxHp >= 1 && !sheet.canLevel);
  assert.throws(() => createCharacter(rs, { worldId: "w", name: "Finn", classKey: "fighter" }, "f"), /no class "fighter"/);
});
