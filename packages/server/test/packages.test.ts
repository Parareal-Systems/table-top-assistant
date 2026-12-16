// The campaign harness end to end: the template folder is checked, built and
// added, then played, saved in the middle of a fight, and resumed. And the
// lobby: heroes are changed and repainted before the story, or on joining late.

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { SRD5, createCharacter, exportParty } from "@tta/engine";
import { buildFolder, checkFolder, type BuildResult } from "../src/campaign/build.ts";
import { buildMap } from "../src/campaign/check.ts";
import { Mistake, parseJsonc } from "../src/campaign/folder.ts";
import { openPackage, packCampaign } from "../src/campaign/library.ts";
import { readZip, writeZip } from "../src/campaign/zip.ts";
import { Bot, PNG, TestServer, findNeed, hero, recruit } from "./bot.ts";
import { CONTENT, configFor } from "./bundles.ts";

const server = new TestServer();
const work = mkdtempSync(join(tmpdir(), "tta-pack-"));
const dir = join(work, "candle-ferry"), file = join(work, "candle-ferry.campaign");
const build = (redo?: string[]): Promise<BuildResult> => buildFolder(configFor(server.bundles), dir, { say: () => undefined, art: "placeholders", out: file, redo });
const source = (r: BuildResult, key: string) => r.pictures.find((p) => p.key === key)?.source;

before(async () => { cpSync(join(CONTENT, "template"), dir, { recursive: true, filter: (f) => !f.includes(".build") }); await server.start(); });
after(async () => { await server.stop(); rmSync(work, { recursive: true, force: true }); });

test("comments and trailing commas are fine in campaign files", () => {
  assert.deepEqual(parseJsonc('{ // hi\n "a": "x // not a comment, }", /* two\nlines */ "b": [1, 2, /* last */ ], }'), { a: "x // not a comment, }", b: [1, 2] });
  assert.throws(() => parseJsonc('{ "a": 1 "b": 2 }'));
});

test("zip files read back, and damaged ones are refused", () => {
  const z = writeZip([{ name: "a.json", data: Buffer.from("{}".repeat(500)) }, { name: "b.png", data: PNG }]);
  const back = readZip(z, () => true);
  assert.equal(back.get("a.json")!.toString(), "{}".repeat(500));
  assert.deepEqual(back.get("b.png"), PNG);
  const bad = Buffer.from(z); bad[40] = bad[40]! ^ 0xff;
  assert.throws(() => readZip(bad, () => true));
  assert.throws(() => openPackage(Buffer.from("not a zip at all, just some text in a file")), /campaign package/);
  assert.throws(() => openPackage(writeZip([{ name: "../../evil.txt", data: PNG }])), /no campaign.json/);
});

test("the template builds, and only changes are made again", async () => {
  const r = await build();
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.failed, []);
  assert.equal(source(r, "chapel-warden"), "native", "a copy of a skeleton looks like one");
  assert.equal(source(r, "isolde-fenwick"), "native");
  assert.equal(source(r, "bog-candle"), "placeholder", "a new creature has to be painted");
  const c = openPackage(readFileSync(file));
  assert.ok(c.ruleset!.bestiary!.some((b) => b.key === "bog-candle") && c.ruleset!.items.some((i) => i.key === "reed-charm"));
  assert.ok(c.ruleset!.items.length > SRD5.items.length, "the base rules are all still there");
  for (const f of ["cover", "sprites/oda", "tokens/oda", "sprites/bog-candle", "textures/floor"]) assert.ok(c.picture(f), f);
  // the author's own picture wins over everything
  cpSync(join(CONTENT, "samples/drowned-bell/art/finished/sprites/marta.webp"), join(dir, "art/oda.webp"));
  const again = await build();
  assert.deepEqual(again.failed, []);
  assert.equal(source(again, "oda"), "yours");
  assert.ok(openPackage(readFileSync(file)).picture("sprites/oda")!.ext === ".webp");
});

test("a party file works as player cards", () => {
  const vet = createCharacter(SRD5, { worldId: "w", name: "Old Hob", classKey: "fighter", level: 3, ancestry: "dwarf" }, "ch1");
  vet.inventory.push({ id: "x1", key: "flame-tongue", name: "Flame Tongue", qty: 1, description: "Warm." });
  const f = join(dir, "players/party.json");
  writeFileSync(f, JSON.stringify(exportParty(SRD5, { id: "w", name: "Elsewhere" }, [vet])));
  const hob = checkFolder(dir).folder.data.heroes.find((h) => h.key === "old-hob")!;
  assert.equal(hob.document!.level, 3);
  assert.ok(hob.document!.inventory.some((i) => i.key === "flame-tongue"));
  unlinkSync(f);
});

test("mistakes are named before anything is built", () => {
  const story = join(dir, "story.jsonc"), was = readFileSync(story, "utf8");
  writeFileSync(story, was.replace('"key": "bog-candle"', '"key": "bog-candel"').replace('"to": "oil"', '"to": "oyl"').replace('"skill": "perception"', '"skill": "seeing"'));
  assert.equal(buildMap({ key: "a", name: "A", kind: "cave", seed: "a", width: 30, height: 24 }, "w", SRD5).grid, "hex", "the rules decide");
  assert.equal(buildMap({ key: "a", name: "A", kind: "cave", seed: "a", width: 30, height: 24, grid: "square" }, "w", SRD5).grid, "square", "unless the map does");
  assert.throws(() => checkFolder(dir), (e: Mistake) => e instanceof Mistake && /bog-candel/.test(e.message) && /oyl/.test(e.message) && /seeing/.test(e.message));
  writeFileSync(story, was);
});

test("finished pictures go in as they are", async () => {
  const c = openPackage(readFileSync(join(server.bundles, "lantern-road.campaign"))), was = join(CONTENT, "samples/lantern-road/art/finished");
  for (const f of ["cover.jpg", "sprites/pip.webp", "textures/grass.jpg"]) assert.deepEqual(c.picture(f.replace(/\.\w+$/, ""))!.data, readFileSync(join(was, f)), f);
  const copy = join(work, "lantern-road"), out = join(work, "lantern-road.campaign"), go = (redo?: string[]) => buildFolder(configFor(server.bundles), copy, { say: () => undefined, art: "placeholders", out, redo });
  cpSync(join(CONTENT, "samples/lantern-road"), copy, { recursive: true, filter: (f) => !f.includes(".build") });
  assert.equal(source(await go(["pip"]), "pip"), "finished", "a quick build without painting leaves finished art alone");
  // a picture of the author's own goes before the finished one
  cpSync(join(was, "sprites/hare.webp"), join(copy, "art/pip.webp"));
  const again = await go();
  assert.deepEqual([source(again, "pip"), source(again, "hare")], ["yours", "finished"]);
  assert.notDeepEqual(openPackage(readFileSync(out)).picture("sprites/pip")!.data, c.picture("sprites/pip")!.data);
});

const upload = async (path: string, data: Buffer) => { const r = await fetch(server.url + path, { method: "POST", body: new Uint8Array(data) }); return { status: r.status, body: await r.json() as Record<string, unknown> & { error?: string } }; };

test("a package is added, played, saved mid-fight and resumed", { timeout: 120_000 }, async () => {
  assert.equal((await upload("/api/campaigns", Buffer.from("nonsense, and quite a lot of it, to be sure"))).status, 400);
  const added = await upload("/api/campaigns", readFileSync(file));
  assert.equal(added.status, 200, added.body.error);
  assert.equal(added.body.title, "The Candle Ferry");
  assert.equal((await fetch(`${server.url}${added.body.cover as string}`)).status, 200);
  // the same one again is fine; another one under its name has to be meant
  assert.equal((await upload("/api/campaigns", readFileSync(file))).status, 200);
  const other = openPackage(readFileSync(file)), changed = packCampaign({ data: { ...other.data, title: "The Candle Fairy" }, art: other.art, ruleset: other.ruleset }, []);
  const refused = await upload("/api/campaigns", changed);
  assert.equal(refused.status, 409); assert.match(refused.body.error!, /The Candle Ferry/);
  assert.equal((await upload("/api/campaigns?replace=1", changed)).body.title, "The Candle Fairy");
  assert.equal((await upload("/api/campaigns?replace=1", readFileSync(file))).body.title, "The Candle Ferry");

  const t = await server.api<{ room: string; worldId: string }>("/api/campaigns/candle-ferry/play", {});
  const bot = await new Bot().join(server.url, t.room);
  await hero(bot, "Bryn");
  assert.equal(bot.here, "ferry-house");
  assert.ok(bot.mine[0]!.inventory.some((i) => i.key === "rope") && bot.mine[0]!.coins.gp! >= 5, "gear from the player card");
  assert.ok(bot.npc("Oda").sprite, "Oda has her picture");
  await findNeed(bot, "Pell", /can't forgive himself/);
  await bot.go("landing"); await bot.win();
  await bot.do({ t: "party.rest", kind: "short" });
  await bot.go("oil"); await bot.tryChecks(); await bot.go("ferry-house");
  await recruit(bot, "Pell");
  await bot.do({ t: "party.rest", kind: "long" });
  await bot.go("lamp-room");
  assert.equal(await bot.do({ t: "fight.start", nodeId: "lamp-room" }), null);
  await bot.until(() => !!bot.room.fight?.turn, "a turn", 15000);

  assert.equal(await bot.do({ t: "game.save", label: "Before the keeper" }), null);
  const [row] = await server.api<{ key: string; saves: { file: string; label: string; heroes: string[]; scene: string; sameVersion: boolean }[] }[]>("/api/campaigns").then((l) => l.filter((x) => x.key === "candle-ferry"));
  assert.equal(row!.saves[0]!.label, "Before the keeper");
  assert.equal(row!.saves[0]!.scene, "The Lamp Room");
  assert.equal(row!.saves[0]!.heroes.length, 2);
  assert.ok(row!.saves[0]!.sameVersion);
  assert.ok(readdirSync(server.bundles).some((f) => f.startsWith("candle-ferry.") && f.endsWith("before-the-keeper.save.json")), "the save lies next to the package");
  const before = { tokens: bot.map.tokens.map((x) => [x.name, x.x, x.y, x.hp]).sort(), bag: bot.mine.map((c) => [c.name, c.level, c.hp, c.inventory.length]).sort(), turn: bot.room.fight!.turn!.round, log: bot.log.length };

  const back = await server.api<{ room: string; worldId: string; missing: number }>(`/api/campaigns/candle-ferry/saves/${row!.saves[0]!.file}/resume`, {});
  assert.equal(back.missing, 0);
  assert.notEqual(back.worldId, t.worldId, "the game it was saved from is left alone");
  const b2 = await new Bot().join(server.url, back.room);
  assert.equal(b2.here, "lamp-room");
  assert.equal(b2.room.lobby, false);
  assert.deepEqual(b2.map.tokens.map((x) => [x.name, x.x, x.y, x.hp]).sort(), before.tokens);
  assert.deepEqual(b2.mine.map((c) => [c.name, c.level, c.hp, c.inventory.length]).sort(), before.bag);
  assert.equal(b2.room.fight!.turn!.round, before.turn);
  assert.equal(b2.npc("Pell").stand!.stage, "joined");
  for (const c of b2.mine) assert.equal((await fetch(`${server.url}/api/assets/${c.sprite}/file`)).status, 200, `${c.name}'s picture`);
  assert.ok(b2.map.tokens.filter((x) => x.charId).every((x) => b2.party.some((c) => c.id === x.charId)), "tokens point at the new heroes");
  // and the fight goes on from here to the end of the story
  for (let i = 0; i < 200 && b2.room.fight; i++) { await b2.until(() => !b2.room.fight || !!b2.room.fight.turn, "a turn", 15000); if (b2.room.fight?.turn) await (b2 as unknown as { playTurn(t: unknown): Promise<void> }).playTurn(b2.room.fight.turn); }
  if (b2.node.encounter) await b2.win();
  await b2.go("lit");
  assert.equal(b2.quests[0]!.state.status, "complete");
  assert.ok(bot.room.fight, "the first table is still in its own fight");

  // a save from elsewhere, without its package
  const raw = readFileSync(join(server.bundles, row!.saves[0]!.file), "utf8").replaceAll("candle-ferry", "not-here");
  const lone = await upload("/api/campaigns/resume", Buffer.from(raw));
  assert.equal(lone.status, 200, lone.body.error);
  assert.ok((lone.body.missing as number) > 0, "it says that pictures are missing");
  assert.equal((await upload("/api/campaigns/resume", Buffer.from('{"format":"tta-save"}'))).status, 400);
  assert.equal((await fetch(`${server.url}/api/campaigns/candle-ferry/saves/${encodeURIComponent("../tta.sqlite")}`)).status, 404);
  bot.close(); b2.close();
});

test("heroes are made and repainted before the story, and by latecomers", { timeout: 60_000 }, async () => {
  const t = await server.api<{ room: string }>("/api/campaigns/drowned-bell/play", { mode: "party" });
  const ann = await new Bot().join(server.url, t.room, "Ann"), ben = await new Bot().join(server.url, t.room, "Ben");
  const kestrel = ann.party.find((c) => c.name.includes("Kestrel"))!, me = () => ann.party.find((c) => c.id === kestrel.id)!;
  assert.ok(ann.room.lobby);
  assert.match((await ann.do({ t: "lobby.begin" })) ?? "", /ready first/);

  assert.equal(await ann.do({ t: "pc.claim", charId: kestrel.id }), null);
  assert.equal(me().inParty, false, "picking isn't joining");
  assert.match((await ben.do({ t: "pc.claim", charId: kestrel.id })) ?? "", /Ann is playing/);
  assert.match((await ben.do({ t: "pc.edit", charId: kestrel.id, character: { name: "Mine" } })) ?? "", /someone else/);
  // a new name, look and calling; the sheet follows
  assert.equal(await ann.do({ t: "pc.edit", charId: kestrel.id, character: { name: "Kes Ash", appearance: "Green hair and a tin leg", classKey: "wizard" } }), null);
  assert.deepEqual([me().name, me().classKey, me().level], ["Kes Ash", "wizard", 1]);
  assert.ok(me().inventory.some((i) => i.key === "spellbook") && !me().inventory.some((i) => i.key === "chain-mail"));
  // repainting lights the forge, uses the new words, and keeps the old picture
  const old = me().sprite;
  assert.equal(await ann.do({ t: "pc.paint", charId: kestrel.id }), null);
  await ann.until(() => me().sprite !== old && me().looks!.length >= 1 && me().sprite === me().looks!.at(-1)!.sprite, "the new picture", 20000);
  const jobs = await server.api<{ input: { charId?: string; subject?: string } }[]>("/api/jobs");
  assert.match(jobs.find((j) => j.input.charId === kestrel.id)!.input.subject!, /Kes Ash, .*Wizard.*tin leg/);
  await ann.do({ t: "pc.paint", charId: kestrel.id });
  await ann.until(() => me().looks!.length >= 2, "a second picture", 20000);
  const first = me().looks![0]!.sprite;
  assert.equal(await ann.do({ t: "pc.look", charId: kestrel.id, sprite: first }), null);
  assert.equal(me().sprite, first, "back to an earlier picture");
  assert.ok(await ann.do({ t: "pc.look", charId: kestrel.id, sprite: "somebody-elses" }));

  // changing your mind puts a ready-made hero back as it was
  const nim = ben.party.find((c) => c.name.includes("Nim"))!, hedda = ben.party.find((c) => c.name.includes("Hedda"))!;
  await ben.do({ t: "pc.claim", charId: nim.id });
  await ben.do({ t: "pc.edit", charId: nim.id, character: { name: "Wrong" } });
  await ben.do({ t: "pc.claim", charId: hedda.id });
  assert.equal(ben.party.find((c) => c.id === nim.id)!.name, nim.name);

  assert.equal(await ann.do({ t: "pc.ready", charId: kestrel.id }), null);
  assert.ok(ann.room.lobby && ann.quests.every((q) => q.state.status !== "active"), "the story waits for the others");
  assert.equal(await ann.do({ t: "lobby.begin" }), null);
  await ann.until(() => ann.quests[0]?.state.status === "active", "the story");
  assert.equal(await ann.do({ t: "pc.edit", charId: kestrel.id, character: { name: "Too late" } }) !== null, true);

  // Ben wasn't ready and Cleo comes late: both still get to finish their heroes
  assert.equal(await ben.do({ t: "pc.edit", charId: hedda.id, character: { name: "Hedda the Late" } }), null);
  assert.equal(await ben.do({ t: "pc.ready", charId: hedda.id }), null);
  const cleo = await new Bot().join(server.url, t.room, "Cleo");
  assert.equal(await cleo.do({ t: "pc.create", character: { classKey: "rogue" } }), null);
  const own = cleo.party.find((c) => c.draft && c.playedBy === cleo.you.id)!;
  assert.match((await cleo.do({ t: "pc.ready", charId: own.id })) ?? "", /name/);
  assert.equal(await cleo.do({ t: "pc.edit", charId: own.id, character: { name: "Cleo Quick", skills: ["stealth", "sleight", "acrobatics", "perception"] } }), null);
  assert.equal(await cleo.do({ t: "pc.ready", charId: own.id }), null);
  await cleo.until(() => cleo.map.tokens.some((x) => x.charId === own.id) && cleo.map.tokens.some((x) => x.charId === hedda.id), "both walk in");
  assert.equal(cleo.mine.length, 3);
  for (const b of [ann, ben, cleo]) b.close();
});
