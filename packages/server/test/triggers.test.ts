// Triggers at the table: a small campaign made for the purpose is played by
// somebody who only sees what a player sees.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { CampaignData } from "../src/campaign/types.ts";
import { packCampaign } from "../src/campaign/library.ts";
import { Bot, TestServer, hero } from "./bot.ts";

const scene = (id: string, title: string, more = {}) => ({ id, type: "explore" as const, title, text: `${title}.`, map: "field", ...more });
const FIELD: CampaignData = {
  key: "trigger-field", title: "The Field", tagline: "", blurb: "", genre: "Test", rulesetId: "srd5-lite", length: "", tone: "", seed: "f", tales: [], lore: [{ key: "stone", title: "The old stone", category: "place", keys: [], body: "It hums.", secret: true }],
  maps: [
    {
      key: "field", name: "The field", kind: "blank", seed: "f", width: 40, height: 14,
      areas: [{ name: "Start here", x: 1, y: 6, w: 3, h: 3 }, { name: "Secret tripwire", x: 10, y: 0, w: 3, h: 14 }, { name: "Far bank", x: 34, y: 5, w: 4, h: 4 }, { name: "Sinking ground", x: 10, y: 0, w: 1, h: 3 }],
      chests: [{ at: "Far bank", name: "Buried box", loot: "chest-common", hidden: true }],
      units: [{ creature: "giant-rat", x: 25, y: 7, count: 1, group: "Sleepers" }, { creature: "giant-rat", x: 36, y: 12, group: "Watchers of the bank", watch: 3 }, { creature: "skeleton", x: 4, y: 2, name: "Old Bones", side: "friend" }],
    },
    { key: "barn", name: "The barn", kind: "blank", seed: "b", width: 20, height: 12, areas: [{ name: "Hayloft", x: 15, y: 8, w: 3, h: 3 }] },
  ],
  npcs: [{ key: "ann", name: "Ann Marsh", role: "farmer", ancestry: "human", appearance: "", personality: "", voiceStyle: "", motivation: "", secrets: "", greeting: "Evening.", disposition: "friendly", topics: [{ key: "rats", ask: "Rats?", reply: "Rats." }] }],
  heroes: [{ key: "bo", name: "Bo Reed", color: "#888", classKey: "fighter", level: 3 }],
  quest: { title: "The Field", summary: "Cross it.", nodes: [scene("start", "The gate", { type: "start", arriveAt: "Start here", npcs: ["ann"] }), scene("barn", "The barn", { map: "barn", arriveAt: "Hayloft" }), scene("end", "Home", { type: "ending" })], edges: [["start", "barn", "Go to the barn"], ["barn", "end", "Go home", "bank_clear"]] },
  triggers: [
    { id: "dawn", name: "Dawn", do: [{ k: "narrate", text: "Mist lies on the field." }, { k: "give", items: [{ item: "torch", qty: 2 }], coins: { gp: 7 }, xp: 5 }, { k: "timer", timer: "bell", seconds: 2, label: "The bell" }, { k: "timer", timer: "quiet", seconds: 900 }] },
    { id: "bell", name: "The bell rings", when: [{ k: "timer", timer: "bell" }], do: [{ k: "say", npc: "ann", text: "That's the bell. Mind the long grass." }, { k: "lore", lore: "stone" }, { k: "wait", seconds: 1 }, { k: "narrate", text: "A second bell answers it." }] },
    { id: "wire", name: "The tripwire", when: [{ k: "area", map: "field", area: "Secret tripwire", who: "any" }], do: [{ k: "harm", dice: "1", text: "A wire snaps!" }, { k: "terrain", map: "field", area: "Sinking ground", terrain: "deep-water" }, { k: "fight", title: "The sleepers wake", intro: "The grass moves.", group: "sleepers", victory: "Quiet again." }, { k: "flags", set: ["wire_done"] }, { k: "object", map: "field", object: "Buried box", to: "shown" }] },
    { id: "help", name: "More of them", when: [{ k: "round", n: 1 }, { k: "fired", trigger: "wire" }], do: [{ k: "spawn", map: "field", area: "Secret tripwire", creature: "giant-rat", count: 1, group: "late rats" }] },
    { id: "bank", name: "The bank is clear", when: [{ k: "beaten", what: "Watchers of the bank" }], do: [{ k: "flags", set: ["bank_clear"] }, { k: "scene", scene: "barn" }] },
    { id: "each", name: "Creaking", repeat: true, when: [{ k: "area", map: "barn", area: "Hayloft", who: "left" }], do: [{ k: "narrate", text: "The loft creaks." }] },
    { id: "asleep", name: "Never on", on: false, do: [{ k: "narrate", text: "This should not be heard." }] },
  ],
};
const server = new TestServer();
before(async () => { await server.start(); });
after(async () => { await server.stop(); });

test("triggers run a campaign: ambush, reinforcements, countdown, secrets, rewards", { timeout: 120_000 }, async () => {
  const pack = packCampaign({ data: FIELD, art: { key: FIELD.key, artDirection: "", cover: "", figures: [], textures: {} } }, []);
  const up = await fetch(`${server.url}/api/campaigns`, { method: "POST", body: new Uint8Array(pack) });
  assert.equal(up.status, 200, await up.clone().text());
  const t = await server.api<{ room: string; worldId: string; dmKey: string }>("/api/campaigns/trigger-field/play", {});
  const bot = await new Bot().join(server.url, t.room);
  assert.ok(!bot.said("Mist lies"), "nothing happens before the story begins");
  await hero(bot, "Bo");
  const me = () => bot.mine[0]!, token = () => bot.map.tokens.find((x) => x.charId === me().id)!, walk = (x: number, y: number) => bot.do({ t: "pc.move", charId: me().id, x, y });

  await bot.until(() => bot.said("Mist lies") && bot.said("7 gp"), "dawn");
  assert.ok(me().coins.gp! >= 7 && me().inventory.some((i) => i.key === "torch" && i.qty >= 2));
  assert.deepEqual(bot.room.clocks?.map((c) => c.label), ["The bell"], "a countdown without a label stays a secret");
  await bot.until(() => bot.said("Mind the long grass"), "Ann at the bell", 5000);
  await bot.until(() => bot.said("A second bell"), "what comes after the wait", 5000);
  assert.ok(bot.said("New lore: The old stone"));
  assert.ok(!bot.said("should not be heard"));

  // walking across the wire stops them there, and starts the fight
  assert.ok(bot.map.tokens.some((x) => x.monster && x.idle), "placed creatures stand on the map");
  assert.equal(await walk(20, 7), null);
  await bot.until(() => !!bot.room.fight, "the sleepers");
  assert.equal(token().x, 10, "they stop where the trigger is");
  assert.ok(bot.said("A wire snaps!") && bot.said(/Bo Reed takes 1 /));
  assert.equal(bot.map.terrain.find((k) => k.code === bot.map.cells[1 * bot.map.width + 10])!.key, "deep-water");
  await bot.until(() => bot.said(/arrives!/), "the late rat", 10000);
  { const foes = bot.map.tokens.filter((t) => t.kind === "monster" && !t.idle).map((t) => t.name); assert.equal(new Set(foes).size, foes.length, `no two foes share a name: ${foes.join(", ")}`); }
  assert.ok(bot.room.initiative.entries.some((e) => e.name === "Old Bones"), "a friend close by joins in");
  assert.ok(!bot.room.initiative.entries.some((e) => /Watch/.test(e.name)) && bot.room.initiative.entries.length === 4, bot.room.initiative.entries.map((e) => e.name).join());

  // running away keeps the trigger's place: it can be faced again, and only then pays out
  await bot.until(() => !!bot.room.fight?.turn, "a turn", 15000);
  assert.equal(await bot.do({ t: "fight.flee" }), null);
  assert.ok(!bot.map.objects.some((o) => o.name === "Buried box"));
  await bot.until(() => !!bot.room.retry?.length, "another chance");
  assert.equal(bot.room.retry![0]!.title, "The sleepers wake");
  const snaps = bot.log.filter((l) => l.text === "A wire snaps!").length;
  assert.equal(await bot.do({ t: "trigger.retry", id: "wire" }), null);
  for (let i = 0; i < 6 && !bot.map.objects.some((o) => o.name === "Buried box"); i++) {
    await bot.until(() => !!bot.room.fight || !!bot.room.retry?.length || bot.map.objects.some((o) => o.name === "Buried box"), "the fight");
    if (bot.room.fight) await bot.finish(); else if (bot.room.retry?.length) await bot.do({ t: "trigger.retry", id: "wire" });
  }
  assert.ok(bot.map.objects.some((o) => o.name === "Buried box"), "the box is there once it's won");
  assert.equal(bot.log.filter((l) => l.text === "A wire snaps!").length, snaps, "the first part isn't done again");
  assert.ok(bot.map.tokens.some((x) => x.name === "Old Bones" && x.idle), "the friend stays");

  // a save in between keeps every count
  assert.equal(await bot.do({ t: "game.save", label: "halfway" }), null);
  const file = readdirSync(server.bundles).find((f) => f.includes("halfway"))!, saved = JSON.parse(readFileSync(join(server.bundles, file), "utf8")) as { world: { story: { fired: Record<string, number>; beaten: Record<string, number>; timers: Record<string, { left: number }> } } };
  assert.ok(saved.world.story.fired.dawn === 1 && saved.world.story.beaten.sleepers! >= 1 && saved.world.story.timers.quiet!.left < 900);
  const back = await server.api<{ room: string }>(`/api/campaigns/trigger-field/saves/${file}/resume`, {});
  const b2 = await new Bot().join(server.url, back.room);
  await b2.do({ t: "ping" });
  assert.equal(b2.log.filter((l) => l.text.includes("Mist lies")).length, 1, "what went off before doesn't again");
  b2.close();

  // coming into sight of a watcher starts a fight by itself; beating it moves the story on
  await bot.do({ t: "party.rest", kind: "short" });
  assert.equal(await walk(36, 11), null);
  await bot.until(() => !!bot.room.fight, "the watcher");
  for (let i = 0; i < 6 && bot.here !== "barn"; i++) {
    if (bot.room.fight) await bot.finish(); else { await walk(3, 7); await walk(36, 11); }
    await bot.until(() => bot.here === "barn" || !!bot.room.fight || !bot.mine.length, "the barn", 3000).catch(() => undefined);
  }
  assert.equal(bot.here, "barn", bot.log.slice(-6).map((l) => l.text).join(" / "));
  assert.equal(bot.map.name, "The barn");
  assert.ok(token().x >= 15 && token().y >= 8, "in the loft");

  // a repeating one goes off each time
  const creaks = () => bot.log.filter((l) => l.text === "The loft creaks.").length;
  await walk(2, 2); await bot.until(() => creaks() === 1, "a creak");
  await walk(16, 9); await walk(2, 2); await bot.until(() => creaks() === 2, "another creak");
  await bot.go("end");

  const all = bot.raw.join("\n");
  for (const secret of ["Secret tripwire", "Sinking ground", "The tripwire", "Watchers of the bank", "should not be heard"]) assert.ok(!all.includes(secret), `players were told about "${secret}"`);
  assert.deepEqual(bot.errors.filter((e) => /stumbl/.test(e)), []);
  bot.close();
});
