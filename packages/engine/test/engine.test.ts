import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN_RULESETS, GRIMDARK, SRD5, STORY2D6, T, advance, applyDamageTypes, availableEdges, average, buildSheet, checkQuest, createCharacter, createRng,
  estimate, evaluate, generateMap, generateNpc, interpolate, parseDice, readRulesetFile, regions, resolve, roll, rollLoot,
  simulate, startQuest, testFlags, validateRuleset, exportRuleset, type QuestLine, type Ruleset,
} from "../src/index.ts";

test("seeded rng is reproducible and forks independently", () => {
  const a = createRng("x"), b = createRng("x");
  assert.deepEqual([a.next(), a.next(), a.int(1, 6)], [b.next(), b.next(), b.int(1, 6)]);
  assert.notEqual(createRng("x").fork("a").next(), createRng("x").fork("b").next());
});

test("expressions", () => {
  assert.equal(evaluate("floor((score - 10) / 2)", { score: 15 }), 2);
  assert.equal(evaluate("floor((score - 10) / 2)", { score: 9 }), -1);
  assert.equal(evaluate("S >= T * 2 ? 2 : 4", { S: 8, T: 4 }), 2);
  assert.equal(evaluate("a.b + 1", { a: { b: 2 } }), 3);
  assert.equal(evaluate("has_key & !alarm", { has_key: true }), 1);
  assert.equal(interpolate("1d20+{dex_mod}", { dex_mod: 3 }), "1d20+3");
  assert.throws(() => evaluate("process.exit()"));
});

test("dice parse and roll", () => {
  const rng = createRng("dice");
  for (const n of ["2d6+3", "4d6kh3", "4d6dl1", "2d20kl1", "1d6!", "3d6!!", "2d6r1", "1d20ro<3", "20d6>=4", "4dF", "1d%", "1d8+3[slashing]+2d6[fire]", "(1d8+3)*2", "10d10>=8f<=1", "1d20cs>=19"]) {
    const r = roll(n, { rng });
    assert.ok(Number.isFinite(r.total), n);
  }
  assert.throws(() => parseDice("1d6r<=6x"));
  assert.throws(() => roll("1d6r<=6", { rng }), /reroll forever/);
  assert.throws(() => roll("1d1!", { rng }), /explode forever/);
  assert.throws(() => parseDice("2001d6"));
  const r = roll("4d6kh3", { rng });
  assert.equal(r.terms[0]!.dice.filter((d) => d.dropped).length, 1);
  const pool = roll("30d6>=4", { rng });
  assert.equal(pool.total, pool.terms[0]!.dice.filter((d) => d.value >= 4).length);
  const typed = roll("1d8+3[slashing]+2d6[fire]", { rng });
  assert.equal(typed.byTag.slashing! + typed.byTag.fire!, typed.total);
  const single = roll("1d8+3[slashing]", { rng });
  assert.equal(single.byTag.slashing, single.total);
  assert.equal(average("2d6+3"), 10);
  const crit = roll("1d8+3", { rng, critical: true });
  assert.equal(crit.terms[0]!.dice.length, 2);
  const adv = roll("2d20kh1+5", { rng });
  assert.ok(adv.natural! >= 1 && adv.natural! <= 20);
  assert.ok(Math.abs(estimate("2d6", 20000, rng).mean - 7) < 0.15);
});

test("5e damage: resistance before vulnerability, per type", () => {
  const out = applyDamageTypes({ fire: 23, slashing: 9 }, { resistances: ["all"], vulnerabilities: ["fire"] });
  assert.equal(out.lines.find((l) => l.type === "fire")!.applied, 22);
  assert.equal(out.lines.find((l) => l.type === "slashing")!.applied, 4);
  assert.equal(applyDamageTypes({ poison: 10 }, { immunities: ["poison"] }).total, 0);
});

test("d20 attack resolution", () => {
  const atk = SRD5.resolutions.find((r) => r.key === "attack")!;
  const rng = createRng("atk");
  let hits = 0;
  for (let i = 0; i < 2000; i++) if (resolve(atk, { attackBonus: 5, ac: 15, damage: "1d8+3[slashing]" }, rng).outcome.hit) hits++;
  // need 10+ on d20: 55%
  assert.ok(Math.abs(hits / 2000 - 0.55) < 0.05, `hit rate ${hits / 2000}`);
  const s = simulate(atk, { attackBonus: 100, ac: 10, damage: "1d8[slashing]", defender: { resistances: ["slashing"] } }, "damage", 3000, rng);
  // always hits except natural 1; damage halved; crits double dice
  assert.ok(s.mean > 1.5 && s.mean < 2.6, `mean ${s.mean}`);
});

test("d6 pool attack (wargame) matches the expected average", () => {
  const shoot = GRIMDARK.resolutions.find((r) => r.key === "shoot")!;
  // 10 attacks, 3+ to hit (2/3), S4 vs T4 (1/2), save 3+ AP0 (fail 1/3), D1: 10*2/3*1/2*1/3 = 1.11
  const s = simulate(shoot, { weapon: { attacks: 10, skill: 3, strength: 4, ap: 0, damage: 1 }, target: { toughness: 4, save: 3, wounds: 1, models: 20 } }, "damage", 6000, createRng("w"));
  assert.ok(Math.abs(s.mean - 10 * (2 / 3) * 0.5 * (1 / 3)) < 0.08, `mean ${s.mean}`);
  // torrent always hits; lethal hits skip wounds; devastating ignores saves
  const r = resolve(shoot, { weapon: { attacks: 6, skill: 4, strength: 1, ap: 0, damage: 1, keywords: ["torrent"] }, target: { toughness: 10, save: 2, wounds: 1, models: 10 } }, createRng("t"));
  assert.equal(r.outcome.hits, 6);
  const dev = simulate(shoot, { weapon: { attacks: 60, skill: 2, strength: 4, ap: 0, damage: 1, keywords: ["devastating wounds"] }, target: { toughness: 4, save: 2, invuln: 2, wounds: 1, models: 100 } }, "damage", 2000, createRng("d"));
  // only devastating wounds go through a 2+/2++ save... plus 1/6 failed saves of the rest
  assert.ok(dev.mean > 5, `mean ${dev.mean}`);
  // damage does not spill between models
  const big = resolve(shoot, { weapon: { attacks: 1, skill: 2, strength: 20, ap: -6, damage: 10, keywords: ["torrent"] }, target: { toughness: 1, save: 7, wounds: 2, models: 5 } }, createRng("s"));
  assert.equal(big.outcome.damage, 2);
  assert.equal(big.outcome.slain, 1);
});

test("band checks and d100", () => {
  const move = STORY2D6.resolutions.find((r) => r.key === "move")!;
  const out = resolve(move, { modifier: 2 }, createRng("m"));
  assert.ok(["Critical", "Strong hit", "Weak hit", "Miss"].includes(out.outcome.band as string));
  const pct = STORY2D6.resolutions.find((r) => r.key === "percentile")!;
  const p = resolve(pct, { skill: 60, bonusDice: 1 }, createRng("p"));
  assert.ok(typeof p.outcome.value === "number");
});

test("loot is deterministic per seed and nested", () => {
  const a = rollLoot(SRD5, "chest-rare", "seed-1"), b = rollLoot(SRD5, "chest-rare", "seed-1");
  assert.deepEqual(a, b);
  const c = rollLoot(SRD5, "chest-rare", "seed-2");
  assert.ok(a.lines.length + Object.keys(a.coins).length > 0);
  void c;
});

test("built-in rule sets validate and round-trip", () => {
  for (const rs of BUILTIN_RULESETS) {
    const v = validateRuleset(rs);
    assert.ok(v.ok, `${rs.id}: ${v.errors.join("; ")}`);
    assert.deepEqual(readRulesetFile(JSON.parse(JSON.stringify(exportRuleset(rs)))), rs);
  }
  assert.throws(() => readRulesetFile({ id: "x" }));
});

test("map generators produce connected, populated maps", () => {
  for (const kind of ["dungeon", "cave", "town", "wilds", "overland", "battlefield", "blank"] as const) {
    const m = generateMap(kind, { seed: "test" });
    assert.equal(m.cells.length, m.width * m.height, kind);
    const again = generateMap(kind, { seed: "test" });
    assert.deepEqual(again.cells, m.cells, `${kind} is reproducible`);
  }
  const d = generateMap("dungeon", { seed: "conn" });
  const walk = regions(d, (c) => c !== T.wall);
  assert.equal(walk.length, 1, "every dungeon room is reachable");
  assert.ok(d.objects.some((o) => o.type === "chest"));
  assert.ok(d.rooms.some((r) => r.kind === "entrance") && d.rooms.some((r) => r.kind === "boss"));
  for (const seed of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
    const m = generateMap("wilds", { seed, width: 34, height: 24 }), blocks = new Set(m.terrain.filter((t) => t.blocksMove).map((t) => t.code));
    const main = new Set(regions(m, (c) => !blocks.has(c))[0]);
    for (const o of m.objects) assert.ok(main.has(o.y * m.width + o.x), `woods ${seed}: ${o.name} can be walked to`);
    assert.equal(m.objects.filter((o) => o.type === "feature").length, 4);
  }
  const c = generateMap("cave", { seed: "c" });
  assert.equal(regions(c, (x) => x === T["cave-floor"] || x === T.water || x === T["deep-water"]).length >= 1, true);
});

test("a flag's name may have dashes in it", () => {
  const open = (c: string, ...flags: string[]) => testFlags(c, flags);
  assert.ok(!open("airlock-open") && open("airlock-open", "airlock-open") && !open("airlock-open", "airlock"));
  assert.ok(open("!relay-disabled & !water-rerouted") && !open("!relay-disabled & !water-rerouted", "water-rerouted"));
  assert.ok(open("has_key & (door-2-open | alarm)", "has_key", "door-2-open") && open("", "x") && open("npc.met-ivo", "npc.met-ivo"));
  assert.equal(evaluate("a-b", { a: 5, b: 2 }), 3, "in a formula it's still a minus");
});

test("hit points may be written short, and what can't be read is said", () => {
  const rs = (hp: unknown) => ({ ...GRIMDARK, progression: { ...GRIMDARK.progression!, hp } }) as Ruleset;
  const full = (r: Ruleset) => buildSheet(r, createCharacter(r, { worldId: "w", classKey: r.classes![0]!.key, name: "A" }, "a")).maxHp, was = full(GRIMDARK);
  assert.ok(was > 1 && full(rs("W")) === was && full(rs({ kind: "stat", stat: "W" })) === was && full(rs(7)) === 7);
  assert.ok(validateRuleset(rs("W")).ok && validateRuleset(rs(7)).ok && validateRuleset(rs("hit-die")).ok);
  for (const bad of ["wounds", 0, {}, undefined, { kind: "stat" }]) {
    assert.match(validateRuleset(rs(bad)).errors.join(), /progression\.hp/, JSON.stringify(bad));
    assert.ok(full(rs(bad)) >= 1, "and never a hero without any");
  }
});

test("quest graph branches on flags", () => {
  const q: QuestLine = {
    id: "q", worldId: "w", title: "The Missing Bell", summary: "",
    nodes: [
      { id: "a", type: "start", title: "Start", text: "", dmNotes: "", npcIds: [], onEnter: { setFlags: ["started"] }, x: 0, y: 0 },
      { id: "b", type: "scene", title: "Crypt", text: "", dmNotes: "", npcIds: [], onEnter: { setFlags: ["has_key"] }, x: 0, y: 0 },
      { id: "c", type: "ending", title: "Belltower", text: "", dmNotes: "", npcIds: [], onEnter: {}, x: 0, y: 0 },
    ],
    edges: [
      { id: "e1", from: "a", to: "b", label: "go down", condition: "" },
      { id: "e2", from: "b", to: "c", label: "unlock", condition: "has_key" },
    ],
    state: { current: [], visited: [], status: "draft" }, updated: 0,
  };
  assert.deepEqual(checkQuest(q), []);
  let s = startQuest(q);
  let flags: string[] = [];
  const r1 = advance(s, "b", flags);
  s = r1.quest; flags = r1.flags;
  assert.ok(availableEdges(s, flags).find((e) => e.edge.id === "e2")!.open);
  assert.throws(() => advance(s, "c", []));
  const r2 = advance(s, "c", flags);
  assert.equal(r2.quest.state.status, "complete");
});

test("npc generator", () => {
  const a = generateNpc({ seed: "n1" }), b = generateNpc({ seed: "n1" });
  assert.deepEqual(a, b);
  assert.ok(a.name.includes(" "));
  assert.ok(generateNpc({ seed: "g", flavor: "grimdark" }).role.length > 0);
});
