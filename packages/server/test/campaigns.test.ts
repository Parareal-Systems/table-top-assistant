// Plays every sample bundle from the first scene to an ending, as a player,
// against a real server with the voices and the forge switched off.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { buildSheet, cellsApart, checkQuest, type Npc, type World } from "@tta/engine";
import { checkFolder } from "../src/campaign/build.ts";
import { checkCampaign } from "../src/campaign/check.ts";
import { Library, openPackage } from "../src/campaign/library.ts";
import { cardFields } from "../src/npcs.ts";
import { Bot, TestServer, findNeed, hero, recruit } from "./bot.ts";
import { CONTENT, SAMPLES } from "./bundles.ts";

const server = new TestServer(), samples = () => SAMPLES.map((k) => new Library(server.bundles).get(k)!);
before(() => server.start().then(() => undefined));
after(() => server.stop());

async function play(key: string): Promise<{ bot: Bot; worldId: string }> {
  const t = await server.api<{ room: string; worldId: string }>(`/api/campaigns/${key}/play`, {});
  return { bot: await new Bot().join(server.url, t.room), worldId: t.worldId };
}

test("campaign data holds together", () => {
  for (const c of samples()) {
    const s = c.data, q = { id: "q", worldId: "w", title: s.title, summary: "", state: { current: [], visited: [], status: "draft" as const }, updated: 0, nodes: s.quest.nodes.map((n) => ({ id: n.id, type: n.type, title: n.title, text: n.text, dmNotes: "", npcIds: [], onEnter: {}, x: 0, y: 0 })), edges: s.quest.edges.map(([from, to, label, c], i) => ({ id: String(i), from, to, label, condition: c ?? "" })) };
    assert.deepEqual(checkQuest(q), [], s.title);
    const pics = new Set(c.art.figures.filter((f) => c.picture(`sprites/${f.key}`) && c.picture(`tokens/${f.key}`)).map((f) => f.key)), npcs = new Set(s.npcs.map((n) => n.key)), maps = new Set(s.maps.map((m) => m.key)), lore = new Set(s.lore.map((l) => l.key));
    for (const k of [...npcs, ...s.heroes.map((h) => h.key)]) assert.ok(pics.has(k), `${s.key}: ${k} has no picture`);
    for (const n of s.quest.nodes) { for (const k of n.npcs ?? []) assert.ok(npcs.has(k), k); if (n.map) assert.ok(maps.has(n.map), n.map); for (const k of n.enter?.revealLore ?? []) assert.ok(lore.has(k), k); }
    for (const n of s.npcs) for (const k of n.knows ?? []) assert.ok(lore.has(k), k);
    assert.equal(s.npcs.filter((n) => n.recruit).length, 1);
    const report = checkCampaign(s, c.ruleset!);
    assert.deepEqual([...report.errors, ...report.warnings], [], s.title);
    assert.ok(s.triggers!.length >= 3, `${s.key} shows what triggers can do`);
  }
});

test("the campaigns that come along only use voices every table has", () => {
  for (const key of readdirSync(join(CONTENT, "campaigns"))) assert.deepEqual(checkFolder(join(CONTENT, "campaigns", key)).warnings.filter((w) => w.includes("only some tables have")), [], key);
  const d = structuredClone(samples()[0]!.data);
  d.npcs[0]!.voice = "breeze: Clear_Young";
  assert.match(checkCampaign(d, samples()[0]!.ruleset!).warnings.join(), /Clear_Young" is a voice that only some tables have/);
});

test("the checker says what a story can't do", () => {
  const c = samples()[0]!, d = structuredClone(c.data), n = d.quest.nodes[0]!;
  n.enter = { ...n.enter, setFlags: ["door-open", "2 keys"], stock: { food: 1 }, journey: 99 };
  const r = checkCampaign(d, c.ruleset!), flags = r.warnings.filter((w) => w.includes("no condition can ask"));
  assert.ok(flags.length === 1 && flags[0]!.includes('"2 keys"') && flags[0]!.includes('"_2_keys"'), flags.join());
  assert.ok(r.errors.some((e) => e.includes("no survival part")) && r.errors.some((e) => e.includes("0 to 30 days")), r.errors.join());
});

test("the bundles in content/bundles are what their folders say", () => {
  for (const c of samples()) {
    const there = openPackage(readFileSync(join(CONTENT, "bundles", `${c.key}.campaign`)));
    for (const k of ["data", "art", "ruleset"] as const) assert.deepEqual(there[k], c[k], `run: npm run campaign:build -- ${c.key}`);
  }
});

test("the voice model learns to talk from each person's own lines", () => {
  for (const { data: s } of samples()) {
    const world = { id: "w", name: s.title } as World, seen = new Set<string>();
    for (const n of s.npcs) {
      const card = cardFields({ ...n, id: n.key, worldId: "w", knows: [], stats: {}, tags: [], updated: 0 } as unknown as Npc, world), example = String(card.mes_example);
      assert.ok(example.includes(n.greeting), `${n.name} greets people in their own words`);
      for (const t of n.topics ?? []) if (t.reveals || t.needs || t.when) assert.ok(!example.includes(t.reply), `${n.name} keeps "${t.ask}" for later`);
      assert.ok(!seen.has(example)); seen.add(example);
      const told = (n.recruit?.revealWords ?? []).filter((w) => [n.greeting, ...n.recruit!.hints].some((l) => new RegExp(`\\b${w}\\b`, "i").test(l)));
      for (const l of [n.greeting, ...(n.recruit?.hints ?? [])]) assert.ok(told.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(l)).length < 2, `${n.name} gives it away: ${l}`);
    }
  }
});

test("The Drowned Bell, start to finish", { timeout: 120_000 }, async () => {
  const { bot, worldId } = await play("drowned-bell");
  await hero(bot, "Kestrel");
  assert.equal(bot.here, "inn");
  await bot.tryChecks();
  await findNeed(bot, "Tamsin", /bosun's whistle was never found/);
  // shopping
  await bot.go("market");
  const gold = () => bot.mine[0]!.coins.gp ?? 0, had = gold();
  if (had >= 25) { assert.equal(await bot.do({ t: "shop.buy", npcId: bot.npc("Dagny").id, charId: bot.mine[0]!.id, item: "potion-healing" }), null); assert.equal(gold(), had - 25); }
  await bot.tryChecks();
  await bot.go("inn");
  await bot.go("cellars");
  const t1 = await bot.win();
  await bot.do({ t: "party.rest", kind: "short" });
  await bot.go("pool");
  const t2 = await bot.win();
  assert.ok(bot.mine[0]!.inventory.some((i) => i.key === "corins-whistle"));
  assert.equal(await bot.levelUp(), 1);
  await bot.go("inn");
  await recruit(bot, "Tamsin");
  assert.equal(await bot.do({ t: "party.rest", kind: "long" }), null);
  await bot.go("cellars"); await bot.go("pool"); await bot.go("undercroft");
  assert.match((await bot.do({ t: "party.rest", kind: "long" })) ?? "", /safe/);
  const t3 = await bot.win();
  await bot.do({ t: "party.rest", kind: "short" });
  await bot.go("names"); await bot.tryChecks();
  await bot.go("chapel");
  const t4 = await bot.win();
  await bot.go("shrine");
  assert.equal(await bot.do({ t: "party.rest", kind: "long" }), null);
  assert.equal(await bot.levelUp(), 2, `both reach level 3 before the end (${bot.mine.map((c) => `${c.name} ${c.level}/${c.xp}`).join()})`);
  await bot.do({ t: "party.rest", kind: "long" });
  await bot.go("bell"); await bot.tryChecks(); await bot.go("sexton");
  const t5 = await bot.win(8);
  await bot.go("end-corin");
  assert.equal(bot.quests[0]!.state.status, "complete");
  console.log(`  fights won on try: cellars ${t1}, pool ${t2}, undercroft ${t3}, chapel ${t4}, sexton ${t5}; ${bot.mine.map((c) => `${c.name} level ${c.level}`).join(", ")}`);
  // the party file has everyone, with levels and bags, and reads back in
  await bot.do({ t: "party.export" });
  const file = bot.file as { format: string; players: { name: string; level: number; items: unknown[] }[] };
  assert.equal(file.players.length, 2);
  const back = await server.api<typeof file>(`/api/worlds/${worldId}/party`, JSON.parse(JSON.stringify(file)));
  assert.deepEqual(back.players.map((c) => [c.name, c.level, c.items.length]), file.players.map((c) => [c.name, c.level, c.items.length]));
  bot.close();
});

test("the shipped triggers go off where they should", { timeout: 60_000 }, async () => {
  const { bot } = await play("drowned-bell");
  await hero(bot, "Kestrel");
  const me = () => bot.map.tokens.find((t) => t.charId === bot.mine[0]!.id)!;
  const walk = async (to: { x: number; y: number }) => { for (let i = 0; i < 12 && cellsApart(bot.map.grid, me(), to) > 1; i++) await bot.do({ t: "map.token.move", id: me().id, x: to.x, y: to.y }); };
  const purse = bot.mine[0]!.coins.sp ?? 0;
  await walk({ x: 18, y: 19 });
  await bot.until(() => bot.said("THE BELL BROUGHT US HOME"), "the statue");
  assert.equal(bot.mine[0]!.coins.sp ?? 0, purse + 5);
  await bot.go("cellars"); await bot.win();
  await bot.do({ t: "party.rest", kind: "short" });
  // feel the way through the dark until the strongbox comes into sight
  const find = () => bot.map.objects.find((o) => o.type === "chest" && o.name === "Half-buried strongbox"), been = new Set<number>(), goal = { x: 26, y: 12 };
  for (let i = 0; i < 80 && !find(); i++) {
    const m = bot.map, open = m.cells.map((c, k) => k).filter((k) => !been.has(k) && m.fog.revealed[k] && !m.terrain.find((t) => t.code === m.cells[k])?.blocksMove);
    const next = open.sort((p, q) => Math.hypot((p % m.width) - goal.x, Math.floor(p / m.width) - goal.y) - Math.hypot((q % m.width) - goal.x, Math.floor(q / m.width) - goal.y))[0];
    if (next === undefined) break;
    been.add(next);
    await bot.do({ t: "map.token.move", id: me().id, x: next % m.width, y: Math.floor(next / m.width) });
  }
  const box = find()!;
  assert.ok(box, "the strongbox can be found on foot");
  await walk(box);
  for (let i = 0; i < 40 && box && (bot.map.objects.find((o) => o.id === box.id)!.props as { locked?: boolean }).locked; i++) await bot.do({ t: "chest.unlock", id: box.id });
  assert.equal(await bot.do({ t: "chest.open", id: box.id }), null);
  await bot.until(() => bot.said("So does something behind it"), "the lodger");
  await bot.finish();
  // one rat against a fighter is usually won; a lost fight sends the party back to the stairs instead
  assert.equal(bot.room.fight ?? null, null);
  const beaten = !bot.map.tokens.some((t) => t.name.startsWith("Giant Rat") && (t.hp ?? 0) > 0);
  assert.equal(bot.said("somebody's unpaid bills"), beaten, "winning, and only winning, tells the end of it");
  bot.close();
});

test("The Silent Relay, start to finish", { timeout: 120_000 }, async () => {
  const { bot } = await play("silent-relay");
  await hero(bot, "Ansel");
  await bot.tryChecks();
  await findNeed(bot, "Dresk", /identity tags were never recovered/);
  await bot.go("crossing"); const t1 = await bot.win(); await bot.do({ t: "party.rest", kind: "short" });
  await bot.go("gunpit"); const t2 = await bot.win();
  await bot.levelUp();
  await bot.go("line"); await recruit(bot, "Dresk"); await bot.do({ t: "party.rest", kind: "long" });
  await bot.go("gate"); await bot.tryChecks();
  let t3 = 0;
  if (bot.quests[0]!.options.some((o) => o.to === "kennels")) { await bot.go("kennels"); t3 = await bot.win(); }
  await bot.go("quarters"); await bot.tryChecks(); await bot.levelUp(); await bot.do({ t: "party.rest", kind: "long" });
  await bot.go("hall"); const t4 = await bot.win(8);
  await bot.go("end-roll");
  assert.equal(bot.quests[0]!.state.status, "complete");
  console.log(`  fights won on try: crossing ${t1}, gun pit ${t2}, kennels ${t3 || "skipped"}, marshal ${t4}; ${bot.mine.map((c) => `${c.name} rank ${c.level}`).join(", ")}`);
  bot.close();
});

test("The Lantern Road, start to finish", { timeout: 120_000 }, async () => {
  const { bot, worldId } = await play("lantern-road");
  await hero(bot, "Juniper");
  await bot.tryChecks();
  await findNeed(bot, "Fennick", /birth song/);
  assert.ok((await server.api<{ flags: string[] }>(`/api/worlds/${worldId}`)).flags.includes("learned.fennick"), "the story knows that they know");
  await bot.go("road"); const t1 = await bot.win(); await bot.tryChecks(); await bot.levelUp();
  await bot.go("crossroads"); await bot.tryChecks(); await bot.do({ t: "party.rest", kind: "long" });
  await bot.go("mill"); await bot.tryChecks();
  let t2 = 0;
  if (!bot.mine.some((c) => c.inventory.some((i) => i.key === "last-verse"))) { await bot.go("thorns"); t2 = await bot.win(); await bot.go("mill"); }
  await bot.go("kettle"); await recruit(bot, "Fennick"); await bot.levelUp(); await bot.do({ t: "party.rest", kind: "long" });
  await bot.go("mill"); await bot.go("thorns"); if (!t2) t2 = await bot.win();
  await bot.go("quiet"); const t3 = await bot.win(8); await bot.tryChecks();
  await bot.go("end-fiddle");
  assert.equal(bot.quests[0]!.state.status, "complete");
  console.log(`  fights won on try: road ${t1}, thorns ${t2}, hush ${t3}; ${bot.mine.map((c) => `${c.name} chapter ${c.level}`).join(", ")}`);
  bot.close();
});

test("turn limits are enforced by the server", { timeout: 60_000 }, async () => {
  const { bot } = await play("drowned-bell");
  await hero(bot, "Kestrel");
  const id = bot.mine[0]!.id;
  // you walk up to people, not onto them
  for (const who of bot.map.tokens.filter((t) => t.npcId)) if (!(await bot.do({ t: "pc.move", charId: id, x: who.x, y: who.y }))) {
    const me = bot.map.tokens.find((t) => t.charId === id)!;
    assert.ok(!bot.map.tokens.some((t) => t !== me && t.x === me.x && t.y === me.y) && cellsApart(bot.map.grid, me, who) === 1, `stands beside ${who.name}`);
  }
  await bot.go("cellars");
  assert.match((await bot.do({ t: "pc.act", charId: id, action: "dodge" })) ?? "ok", /ok|fight/i);
  await bot.do({ t: "fight.start", nodeId: "cellars" });
  await bot.until(() => bot.room.fight?.turn?.charId === id, "the hero's turn", 15000);
  // Kestrel is level 1: no Action Surge on the sheet at all
  assert.ok(!buildSheet(bot.ruleset, bot.mine[0]!).actions.some((a) => a.key === "action-surge"));
  assert.ok(await bot.do({ t: "pc.act", charId: id, action: "action-surge" }), "Action Surge at level 1 is refused");
  assert.equal(await bot.do({ t: "pc.act", charId: id, action: "dodge" }), null);
  assert.match((await bot.do({ t: "pc.act", charId: id, action: "dodge" })) ?? "", /used your action/);
  assert.match((await bot.do({ t: "pc.move", charId: id, x: 0, y: 0 })) ?? "", /./, "can't walk through rock");
  assert.match((await bot.do({ t: "quest.advance", questId: bot.quests[0]!.id, to: "inn" })) ?? "", /fight/i);
  bot.close();
});
