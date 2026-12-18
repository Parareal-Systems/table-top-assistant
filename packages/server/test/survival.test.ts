// A game with a camp to keep alive, played on a real server: nights, the road,
// stores, building, and what the story does to them.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { buildSheet, campOf, type QuestLine, type Ruleset, type World } from "@tta/engine";
import { Bot, TestServer, hero } from "./bot.ts";

const server = new TestServer();
before(async () => { await server.start({}, false); });
after(async () => { await server.stop(); });
const put = async (path: string, body: unknown) => { const r = await fetch(server.url + path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); assert.ok(r.ok, await r.text()); };

test("a camp, a road and the way back", { timeout: 60_000 }, async () => {
  const w = await server.api<World>("/api/worlds", { name: "Last light", rulesetId: "survival-d6" }), rs = await server.api<Ruleset>(`/api/rulesets/${w.rulesetId}`);
  const [home, away] = await Promise.all(["town", "wilds"].map((kind) => server.api<{ id: string }>(`/api/worlds/${w.id}/maps/generate`, { kind, name: kind })));
  await server.api(`/api/worlds/${w.id}/characters`, { name: "Ann", classKey: "leader" });
  const scene = (id: string, more: object) => ({ id, type: "scene", title: id, text: `At ${id}.`, dmNotes: "", npcIds: [], onEnter: {}, x: 0, y: 0, ...more });
  const q = await server.api<QuestLine>(`/api/worlds/${w.id}/quests`, { title: "Three days", summary: "", nodes: [
    scene("camp", { type: "start", mapId: home!.id, safe: true }),
    scene("ridge", { mapId: away!.id, onEnter: { journey: 1, stock: { threat: 1 } }, checks: [{ id: "noise", label: "Force the door", skill: "athletics", dc: 40, success: { text: "Open." }, failure: { text: "It shrieks.", stock: { threat: 1 }, conditions: ["contaminated"], days: 1 } }] }),
    scene("back", { mapId: home!.id, safe: true, onEnter: { journey: 0, stock: { food: 10, morale: 1 } } }),
  ], edges: [{ id: "a", from: "camp", to: "ridge", label: "Go", condition: "" }, { id: "b", from: "ridge", to: "back", label: "Home", condition: "" }, { id: "c", from: "back", to: "ridge", label: "Again", condition: "" }] });
  assert.equal(q.nodes.length, 3);
  await put(`/api/worlds/${w.id}/triggers`, { triggers: [{ id: "heard", name: "Heard", on: true, when: [{ k: "stock", what: "threat", is: "over", n: 2 }], do: [{ k: "narrate", text: "Something answers." }, { k: "condition", condition: "exhausted", text: "Nobody dares to sleep." }, { k: "stock", what: "morale", n: -2 }] }] });

  const t = await server.api<{ room: string }>(`/api/worlds/${w.id}/try`, { as: "player" }), bot = await new Bot().join(server.url, t.room), id = bot.worldId;
  const camp = async () => campOf(rs, await server.api<World>(`/api/worlds/${id}`))!, me = () => bot.mine[0]!, said = (re: RegExp) => bot.log.some((l) => re.test(l.text));
  await hero(bot, "Ann");
  assert.equal(bot.here, "camp");

  // at home: a night, then things for the road
  assert.equal(await bot.do({ t: "party.rest", kind: "long" }), null);
  let c = await camp();
  assert.deepEqual([c.day, c.stock.food, c.stock.fuel], [2, 27, 7]);
  assert.equal(await bot.do({ t: "camp.craft", key: "pack-ration", charId: me().id }), null);
  assert.equal(me().inventory.find((i) => i.key === "ration")!.qty, 2);
  assert.match((await bot.do({ t: "camp.build", key: "grow-beds" })) ?? "", /^$/);
  c = await camp();
  assert.deepEqual([c.built, c.stock.materials, c.stock.morale, c.stock.food], [["grow-beds"], 1, 7, 26]);
  assert.match((await bot.do({ t: "camp.build", key: "workshop" })) ?? "", /needs 3 materials more/);
  assert.match((await bot.do({ t: "camp.set", key: "food", by: 100 })) ?? "", /Only the DM/);

  // out: a day on the road, eating from the pack
  await bot.go("ridge");
  c = await camp();
  assert.deepEqual([c.day, c.stock.food, c.stock.threat], [3, 25, 1], "grow beds feed two");
  assert.equal(me().inventory.find((i) => i.key === "ration")!.qty, 1);
  assert.match((await bot.do({ t: "camp.build", key: "workshop" })) ?? "", /aren't at/);
  // a failed roll: noise, a day lost, something caught, and then the trigger
  assert.equal(await bot.do({ t: "node.check", nodeId: "ridge", checkId: "noise", charId: me().id }), null);
  await bot.until(() => said(/Something answers/), "the trigger");
  await bot.until(() => me().conditions.includes("exhausted"), "what it does");
  c = await camp();
  assert.deepEqual([c.day, c.stock.threat, c.stock.morale], [4, 2, 5]);
  assert.ok(me().conditions.includes("contaminated") && said(/Ann is contaminated/));
  assert.ok(buildSheet(rs, me()).speed < 6);
  // a night in the open, with nothing left
  assert.equal(await bot.do({ t: "party.rest", kind: "long" }), null);
  assert.ok(me().conditions.includes("dehydrated") && said(/Ann goes without water/) && said(/You make camp in the open/));
  assert.ok(bot.map.tokens.find((k) => k.charId === me().id)!.conditions!.includes("dehydrated"), "and everybody sees it");

  // and home: threat stays behind, what was brought goes into the stores
  await bot.go("back");
  c = await camp();
  assert.equal(c.stock.threat, 0);
  const before = c.stock.materials!;
  assert.equal(await bot.do({ t: "party.rest", kind: "long" }), null);
  assert.ok(!me().conditions.some((k) => ["dehydrated", "hungry", "exhausted"].includes(k)) && me().conditions.includes("contaminated"));
  const drink = me().inventory.find((i) => i.key === "hot-drink")!;
  assert.match((await bot.do({ t: "camp.store", charId: me().id, itemId: drink.id })) ?? "", /no|Nobody/);
  const ration = me().inventory.find((i) => i.key === "ration"), food = (await camp()).stock.food!;
  if (ration) { assert.equal(await bot.do({ t: "camp.store", charId: me().id, itemId: ration.id }), null); assert.equal((await camp()).stock.food, food + 1); }
  assert.equal((await camp()).stock.materials, before);
  // going there once more doesn't bring the ten rations again
  const now = (await camp()).stock.food!;
  await bot.go("ridge"); await bot.go("back");
  assert.ok((await camp()).stock.food! < now);
  bot.close();

  // trying it out left the world itself alone
  assert.equal((await server.api<World>(`/api/worlds/${w.id}`)).camp, undefined);
});

test("games without a camp know nothing of it", { timeout: 60_000 }, async () => {
  const w = await server.api<World>("/api/worlds", { name: "Plain", rulesetId: "grimdark-d6" });
  await server.api(`/api/worlds/${w.id}/maps/generate`, { kind: "town", name: "Town" });
  await server.api(`/api/worlds/${w.id}/characters`, { name: "Sig", classKey: "medic" });
  await server.api(`/api/worlds/${w.id}/quests`, { title: "Q", summary: "", nodes: [{ id: "a", type: "start", title: "A", text: "", dmNotes: "", npcIds: [], safe: true, onEnter: { journey: 3, stock: { food: 5 } }, x: 0, y: 0 }], edges: [] });
  const t = await server.api<{ room: string }>(`/api/worlds/${w.id}/try`, { as: "player" }), bot = await new Bot().join(server.url, t.room);
  await hero(bot, "Sig");
  assert.equal(await bot.do({ t: "party.rest", kind: "long" }), null);
  assert.ok(!bot.log.some((l) => /^Day \d/.test(l.text)));
  assert.match((await bot.do({ t: "camp.build", key: "x" })) ?? "", /no camp/);
  assert.equal((await server.api<World>(`/api/worlds/${bot.worldId}`)).camp, undefined);
  bot.close();
});
