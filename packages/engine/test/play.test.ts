// The playable side of the rule sets: sheets, turns, level-ups, items, parties.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  addItem, attune, BUILTIN_RULESETS, buildSheet, cellsApart, checkAction, checkTarget, createCharacter, createRng, deathSave, endFight, equip, exportParty, GRIMDARK, isDown, landAttack, levelPlan, levelUp, longRest, makeItem,
  monsterSpec, newTurn, payFor, performAction, pickAttack, reactionsTo, readPartyFile, rollAttack, rollLoot, shortRest, slotFor, SRD5, STORY2D6, tickTurn, useReaction,
  type Character, type Fighter, type Ruleset, type SheetAction,
} from "../src/index.ts";

const pc = (rs: Ruleset, classKey: string, level = 1, extra = {}) => createCharacter(rs, { worldId: "w", name: `The ${classKey}`, classKey, level, ...extra }, `ch-${classKey}`);
const fighterOf = (rs: Ruleset, ch: Character, x = 5, y = 5): Fighter => { const s = buildSheet(rs, ch); return { id: ch.id, name: ch.name, side: "party", x, y, size: 1, grid: "hex", hp: s.hp, maxHp: s.maxHp, tempHp: 0, effects: [], conditions: [], reacted: false, ch }; };
const monster = (rs: Ruleset, key: string, x = 6, y = 5, id = key): Fighter => { const m = rs.bestiary!.find((b) => b.key === key)!; return { id, name: m.name, side: "foe", x, y, size: 1, grid: "hex", hp: m.maxHp, maxHp: m.maxHp, tempHp: 0, effects: [], conditions: [], reacted: false, monster: m }; };
const act = (rs: Ruleset, f: Fighter, pick: (a: SheetAction) => boolean) => { const a = buildSheet(rs, f.ch!, f.effects).actions.find(pick); assert.ok(a, "the sheet has the action"); return a; };

test("every item in every rule set says what it is, and loot only drops real items", () => {
  for (const rs of BUILTIN_RULESETS) {
    for (const i of rs.items) { assert.ok((i.description ?? "").length > 15, `${rs.id}/${i.key} needs a description`); assert.ok(i.icon, `${rs.id}/${i.key} needs an icon`); }
    for (const t of rs.lootTables) for (const e of t.entries) if (e.item) assert.ok(rs.items.some((i) => i.key === e.item), `${rs.id}: ${t.key} drops unknown "${e.item}"`);
    for (const c of rs.classes!) for (const k of c.kit) assert.ok(rs.items.some((i) => i.key === k.item), `${rs.id}: ${c.key} starts with unknown "${k.item}"`);
    for (let i = 0; i < 40; i++) for (const l of rollLoot(rs, "chest-common", `s${i}`).lines) assert.ok(makeItem(rs, l.item?.key ?? l.name).description.length > 15);
  }
});

test("every class builds a sheet at every level, with every action explained", () => {
  for (const rs of BUILTIN_RULESETS) for (const c of rs.classes!) for (const lv of c.levels) {
    const ch = pc(rs, c.key, lv.level), s = buildSheet(rs, ch);
    assert.equal(ch.level, lv.level);
    assert.ok(s.maxHp > 0 && s.hp === s.maxHp, `${c.key} ${lv.level}: full health`);
    for (const a of s.actions) { assert.ok(a.summary.length > 10, `${c.key}: ${a.name} needs a summary`); assert.ok(rs.turn!.slots.some((x) => x.key === a.slot) || a.slot === "free", `${c.key}: ${a.name} has slot ${a.slot}`); assert.ok(!/NaN|undefined|\{/.test(a.numbers), `${c.key}: ${a.name} numbers "${a.numbers}"`); }
    for (const ch2 of lv.choices ?? []) { assert.ok(ch2.help.length > 10); assert.ok(ch2.recommended?.length || ch2.options?.some((o) => o.recommended), `${c.key} ${lv.level} ${ch2.key} recommends something`); }
  }
});

test("5E numbers: a level 1 fighter and wizard", () => {
  const f = buildSheet(SRD5, pc(SRD5, "fighter"));
  assert.equal(f.maxHp, 12); assert.equal(f.armour.value, 19); // chain 16 + shield 2 + Defense 1
  assert.equal(f.actions.find((a) => a.name === "Longsword")!.weapon!.attackBonus, 5);
  assert.equal(f.actions.find((a) => a.name === "Longsword")!.weapon!.damage, "1d8 + 3[slashing]");
  const w = pc(SRD5, "wizard");
  assert.equal(buildSheet(SRD5, w).armour.value, 11);
  assert.equal(buildSheet(SRD5, w).resources.find((r) => r.key === "slot1")!.uses, 2);
  w.effects = [{ ...SRD5.powers!.find((p) => p.key === "mage-armor")!.effect.status! }];
  assert.equal(buildSheet(SRD5, w).armour.value, 14);
});

test("one action a turn, and Action Surge gives one more, once, but not for magic", () => {
  const f = fighterOf(SRD5, pc(SRD5, "fighter", 2)), rat = monster(SRD5, "giant-rat");
  rat.maxHp = rat.hp = 999;
  const all = [f, rat], turn = newTurn(SRD5, f, 1), rng = createRng("surge");
  const sword = () => act(SRD5, f, (a) => a.name === "Longsword"), surge = () => act(SRD5, f, (a) => a.key === "action-surge");
  const go = (a: SheetAction, targets: Fighter[]) => { const s = buildSheet(SRD5, f.ch!); const v = checkAction(SRD5, f, a, turn); assert.ok(v.ok, v.reason); payFor(SRD5, f, a, turn, s, slotFor(a, s)); return performAction(SRD5, f, { action: a, targets, turn, all, rng }); };
  go(sword(), [rat]);
  assert.match(checkAction(SRD5, f, sword(), turn).reason!, /used your action/);
  go(surge(), []);
  assert.match(checkAction(SRD5, f, { ...sword(), source: "power", tags: ["magic"], key: "x" }, turn).reason!, /can't be used for magic/);
  go(sword(), [rat]);
  assert.ok(!checkAction(SRD5, f, sword(), turn).ok);
  assert.match(checkAction(SRD5, f, surge(), turn).reason!, /used up.*short rest/);
  const next = newTurn(SRD5, f, 2);
  assert.ok(checkAction(SRD5, f, sword(), next).ok, "a new turn brings the action back");
  assert.ok(!checkAction(SRD5, f, surge(), next).ok, "but not the surge");
  assert.ok(buildSheet(SRD5, shortRest(SRD5, f.ch!, 0).character).resources.find((r) => r.key === "action-surge")!.left === 1, "a short rest does");
});

test("Extra Attack: two attacks for one action at level 5", () => {
  const f = fighterOf(SRD5, pc(SRD5, "fighter", 5)), turn = newTurn(SRD5, f, 1), s = buildSheet(SRD5, f.ch!), a = act(SRD5, f, (x) => x.name === "Longsword");
  payFor(SRD5, f, a, turn, s, null);
  assert.ok(checkAction(SRD5, f, a, turn).ok);
  payFor(SRD5, f, a, turn, s, null);
  assert.ok(!checkAction(SRD5, f, a, turn).ok);
});

test("spell slots run out, and only one is spent a turn", () => {
  const c = fighterOf(SRD5, pc(SRD5, "cleric")), turn = newTurn(SRD5, c, 1), word = act(SRD5, c, (a) => a.key === "healing-word"), bolt = act(SRD5, c, (a) => a.key === "guiding-bolt"), flame = act(SRD5, c, (a) => a.key === "sacred-flame");
  payFor(SRD5, c, word, turn, buildSheet(SRD5, c.ch!), 1);
  assert.match(checkAction(SRD5, c, bolt, turn).reason!, /already cast a spell with a slot/);
  assert.ok(checkAction(SRD5, c, flame, turn).ok, "a cantrip is still fine");
  payFor(SRD5, c, bolt, newTurn(SRD5, c, 2), buildSheet(SRD5, c.ch!), 1);
  assert.match(checkAction(SRD5, c, bolt, newTurn(SRD5, c, 3)).reason!, /No spell slots/);
  assert.equal(slotFor(bolt, buildSheet(SRD5, longRest(SRD5, c.ch!))), 1);
});

test("range, walls and friends are checked with a reason", () => {
  const f = fighterOf(SRD5, pc(SRD5, "fighter")), far = monster(SRD5, "skeleton", 12, 5), sword = act(SRD5, f, (a) => a.name === "Longsword"), axe = act(SRD5, f, (a) => a.key.startsWith("throw:"));
  assert.match(checkTarget(SRD5, f, sword, far, { clear: true }).reason!, /Too far: 35 ft/);
  assert.ok(checkTarget(SRD5, f, axe, far, { clear: true }).ok);
  assert.match(checkTarget(SRD5, f, axe, far, { clear: false }).reason!, /in the way/);
  assert.match(checkTarget(SRD5, f, sword, f, { clear: true }).reason!, /friend/);
});

test("sneak attack needs an ally or advantage, once a turn", () => {
  const r = fighterOf(SRD5, pc(SRD5, "rogue")), foe = monster(SRD5, "drowned"), pal = { ...fighterOf(SRD5, pc(SRD5, "fighter"), 7, 5), id: "pal" };
  foe.hp = foe.maxHp = 9999;
  const run = (all: Fighter[]) => { let sneaks = 0; const rng = createRng("sneak"); for (let i = 0; i < 40; i++) { r.effects = []; const t = newTurn(SRD5, r, i); for (let k = 0; k < 2; k++) if (performAction(SRD5, r, { action: act(SRD5, r, (a) => a.name === "Shortsword"), targets: [foe], turn: t, all, rng }).logs.some((l) => /Sneak Attack/.test(l.text))) sneaks++; assert.ok(t.used.filter((u) => u === "sneak-attack").length <= 1); } return sneaks; };
  assert.ok(run([r, foe, pal]) > 20);
  const lonely = performAction(SRD5, { ...r, effects: [] }, { action: act(SRD5, r, (a) => a.name === "Shortsword"), targets: [foe], turn: newTurn(SRD5, r, 1), all: [r, foe], rng: createRng("a") });
  assert.ok(!lonely.logs.some((l) => /Sneak/.test(l.text)));
});

test("the wizard's Shield turns a near hit into a miss", () => {
  const w = fighterOf(SRD5, pc(SRD5, "wizard")), sk = monster(SRD5, "skeleton"), all = [w, sk];
  for (let i = 0; i < 400; i++) {
    const p = rollAttack(SRD5, sk, w, monsterSpec(sk.monster!.attacks[0]!), all, createRng(`sh${i}`)), r = reactionsTo(SRD5, p);
    if (!p.hit || p.crit || p.total >= p.ac + 5) { assert.equal(r.length, 0, "not offered when it can't help"); continue; }
    const out = landAttack(SRD5, p, all, createRng("x"), useReaction(SRD5, w, r[0]!, all));
    assert.equal(out.hit, false); assert.equal(w.hp, w.maxHp); assert.equal(w.ch!.used.slot1, 1); assert.ok(w.reacted);
    assert.equal(buildSheet(SRD5, w.ch!, w.effects).armour.value, 16);
    tickTurn(all, w, "start");
    assert.equal(buildSheet(SRD5, w.ch!, w.effects).armour.value, 11);
    return;
  }
  assert.fail("no near hit in 400 rolls");
});

test("death saves end in stable or dead", () => {
  const ends = new Set<string>();
  for (let i = 0; i < 60; i++) { const f = fighterOf(SRD5, pc(SRD5, "rogue")); f.hp = 0; const rng = createRng(`d${i}`); for (let k = 0; k < 6; k++) { deathSave(f, rng); if (f.ch!.dead) { ends.add("dead"); break; } if (f.hp > 0) { ends.add("up"); break; } if (f.ch!.deathSaves.success >= 3) { ends.add("stable"); break; } } }
  assert.deepEqual([...ends].sort(), ["dead", "stable", "up"]);
});

test("levelling up is guided, checked and keeps wounds", () => {
  const ch = pc(SRD5, "fighter", 3);
  assert.throws(() => levelUp(SRD5, ch, { picks: {}, hp: "average" }), /more XP/);
  ch.xp = 2700; ch.hp -= 5;
  const plan = levelPlan(SRD5, ch);
  assert.equal(plan.choices[0]!.kind, "ability");
  assert.throws(() => levelUp(SRD5, ch, { picks: {}, hp: "average" }), /pick 2/);
  assert.throws(() => levelUp(SRD5, ch, { picks: { asi: ["str", "luck"] }, hp: "average" }), /isn't one of the options/);
  const up = levelUp(SRD5, ch, { picks: { asi: ["str", "con"] }, hp: "average" }).character, s = buildSheet(SRD5, up);
  assert.equal(s.abilities[0]!.score, 18); assert.equal(s.abilities[2]!.score, 16);
  assert.equal(s.maxHp, 10 + 6 * 3 + 3 * 4); assert.equal(s.maxHp - up.hp, 5, "the wound stays");
  assert.equal(levelPlan(SRD5, { ...up, xp: 9999 }).proficiency!.to, 3);
});

test("every class can level with the recommended picks and with any other", () => {
  for (const rs of BUILTIN_RULESETS) for (const c of rs.classes!) {
    let ch = pc(rs, c.key);
    while (buildSheet(rs, ch).nextXp !== null) {
      ch.xp = buildSheet(rs, ch).nextXp!;
      const plan = levelPlan(rs, ch), picks: Record<string, string[]> = {};
      for (const q of plan.choices) picks[q.key] = q.options.map((o) => o.key).reverse().slice(0, q.pick);
      ch = levelUp(rs, ch, { picks, hp: "roll" }).character;
    }
    assert.equal(ch.level, Math.max(...c.levels.map((l) => l.level)));
  }
});

test("gear: wearing, swapping and attuning", () => {
  const ch = pc(SRD5, "fighter"), ac = () => buildSheet(SRD5, ch).armour.value;
  const shield = ch.inventory.find((i) => i.key === "shield-item")!;
  equip(SRD5, ch, shield.id, false);
  assert.equal(ac(), 17); assert.match(buildSheet(SRD5, ch).actions.find((a) => a.name === "Longsword")!.numbers, /1d10/, "two hands now");
  const cloak = addItem(SRD5, ch, "cloak-protection"); equip(SRD5, ch, cloak.id, true);
  assert.equal(ac(), 17, "no effect until attuned"); attune(SRD5, ch, cloak.id, true); assert.equal(ac(), 18);
  addItem(SRD5, ch, "potion-healing", 2);
  assert.equal(ch.inventory.filter((i) => i.key === "potion-healing").length, 1, "potions stack");
});

test("the party file round-trips levels, skills and items", () => {
  for (const rs of BUILTIN_RULESETS) {
    const party = rs.classes!.map((c) => pc(rs, c.key, 3));
    party[0]!.used = { slot1: 1 }; addItem(rs, party[0]!, rs.items.at(-1)!.key);
    const file = JSON.parse(JSON.stringify(exportParty(rs, { id: "w", name: "World" }, party)));
    assert.ok(file.players[0].items.every((i: { description: string }) => i.description));
    const back = readPartyFile(rs, file);
    back.forEach((b, i) => assert.deepEqual(buildSheet(rs, b), buildSheet(rs, party[i]!)));
  }
  assert.throws(() => readPartyFile(STORY2D6, JSON.parse(JSON.stringify(exportParty(SRD5, { id: "w", name: "W" }, [pc(SRD5, "fighter")])))), /no "fighter"/);
});

/** The base rules with the creatures a sample campaign adds. Its rules.jsonc has no comments past the first lines. */
const of = (sample: string, base: Ruleset): Ruleset => {
  const own = JSON.parse(readFileSync(join(import.meta.dirname, "../../../content/samples", sample, "rules.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1")) as { creatures: NonNullable<Ruleset["bestiary"]> };
  return { ...base, bestiary: [...base.bestiary!, ...own.creatures.filter((c) => c.name)] };
};

/** Plays a fight with simple tactics; returns the winner and the rounds. Nobody
 *  moves, so they stand on squares, where everybody can reach everybody. */
function fight(rs: Ruleset, classes: string[], foes: string[], seed: string, level = 1) {
  const gap = rs.style === "wargame" ? 9 : 0; // gunfights start at a distance
  const rng = createRng(seed);
  const party = classes.map((c, i) => fighterOf(rs, pc(rs, c, level), 4 + i, 5)), enemies = foes.map((k, i) => monster(rs, k, 4 + (i % 2) + gap, i < 2 ? 6 : 4, `${k}${i}`)), all = [...party, ...enemies];
  for (const f of all) f.grid = "square";
  for (let round = 1; round <= 40; round++) for (const f of all) {
    tickTurn(all, f, "start");
    const turn = newTurn(rs, f, round);
    const targets = all.filter((o) => o.side !== f.side && !isDown(o));
    if (!targets.length) { for (const p of party) endFight(rs, p.ch!); return { won: f.side === "party" || !enemies.some((e) => !isDown(e)), round, party }; }
    if (isDown(f)) { if (turn.deathSave && !f.ch!.dead && f.ch!.deathSaves.success < 3) deathSave(f, rng); continue; }
    if (f.ch) for (let n = 0; n < 5; n++) {
      const s = buildSheet(rs, f.ch, f.effects), t = targets.filter((x) => !isDown(x))[0];
      if (!t) break;
      const hurt = party.filter((p) => !p.ch!.dead && p.hp <= p.maxHp / 2).sort((x, y) => x.hp - y.hp)[0];
      const mend = hurt && s.actions.find((x) => x.effect.heal && (x.target === "ally" || hurt === f) && checkAction(rs, f, x, turn, s).ok && (hurt === f || checkTarget(rs, f, x, hurt, { clear: true }).ok));
      if (mend) { payFor(rs, f, mend, turn, s, slotFor(mend, s)); performAction(rs, f, { action: mend, targets: [hurt], turn, all, rng }); if (mend.itemId) f.ch.inventory = f.ch.inventory.filter((i) => i.id !== mend.itemId); continue; }
      const a = s.actions.filter((x) => x.source !== "item" && x.target === "foe" && (x.source === "weapon" || x.effect.damage || x.effect.stat) && checkAction(rs, f, x, turn, s, { foes: enemies }).ok && checkTarget(rs, f, x, t, { clear: true }).ok).sort((x, y) => (y.level ?? 0) - (x.level ?? 0))[0];
      if (!a) break;
      payFor(rs, f, a, turn, s, slotFor(a, s));
      performAction(rs, f, { action: a, targets: [t], turn, all, rng });
      f.ch.hp = f.hp;
    } else for (let n = 0; n < (f.monster!.multiattack ?? 1); n++) {
      const t = targets.find((x) => !isDown(x)); if (!t) break;
      const a = pickAttack(rs, f.monster!, cellsApart(f.grid, t, f) * rs.grid.cellDistance)!;
      landAttack(rs, rollAttack(rs, f, t, monsterSpec(a), all, rng), all, rng);
    }
    tickTurn(all, f, "end");
  }
  return { won: false, round: 40, party };
}

test("fights are winnable but not free, in all three games and against each sample's last foe", () => {
  const rate = (rs: Ruleset, classes: string[], foes: string[], level = 1) => { let w = 0, rounds = 0; for (let i = 0; i < 120; i++) { const r = fight(rs, classes, foes, `${rs.id}${foes}${i}`, level); if (r.won) w++; rounds += r.round; } return { win: w / 120, rounds: +(rounds / 120).toFixed(1) }; };
  const BELL = of("drowned-bell", SRD5), RELAY = of("silent-relay", GRIMDARK), ROAD = of("lantern-road", STORY2D6);
  const table = {
    "5E solo fighter, 2 rats": rate(SRD5, ["fighter"], ["giant-rat", "giant-rat"]),
    "5E fighter+cleric, 2 skeletons": rate(SRD5, ["fighter", "cleric"], ["skeleton", "skeleton"]),
    "5E wizard+cleric, 2 skeletons": rate(SRD5, ["wizard", "cleric"], ["skeleton", "skeleton"]),
    "5E L3 fighter+cleric, sexton": rate(BELL, ["fighter", "cleric"], ["sexton"], 3),
    "5E L3 rogue+cleric, sexton+1": rate(BELL, ["rogue", "cleric"], ["sexton", "drowned"], 3),
    "grim sergeant, 2 reavers": rate(GRIMDARK, ["sergeant"], ["reaver", "reaver"]),
    "grim marksman, 2 reavers": rate(GRIMDARK, ["marksman"], ["reaver", "reaver"]),
    "grim sergeant+gunner, 4 reavers": rate(GRIMDARK, ["sergeant", "gunner"], ["reaver", "reaver", "reaver", "reaver"]),
    "grim marksman+gunner, marshal": rate(RELAY, ["marksman", "gunner"], ["marshal"], 2),
    "grim breacher+gunner, marshal+2": rate(RELAY, ["breacher", "gunner"], ["marshal", "reaver", "reaver"], 2),
    "story knight, 1 wolf": rate(STORY2D6, ["knight-errant"], ["bramble-wolf"]),
    "story trickster, 1 wolf": rate(STORY2D6, ["trickster"], ["bramble-wolf"]),
    "story trickster+fiddler, 3 wolves": rate(STORY2D6, ["trickster", "fiddler"], ["bramble-wolf", "bramble-wolf", "bramble-wolf"]),
    "story hearthwitch+fiddler, hush": rate(ROAD, ["hearthwitch", "fiddler"], ["hush"], 2),
  };
  if (process.env.BALANCE) console.table(table);
  for (const [k, v] of Object.entries(table)) assert.ok(v.win > 0.5, `${k}: ${v.win}`);
});
