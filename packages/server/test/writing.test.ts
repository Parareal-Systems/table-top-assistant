// The storyteller as a hand with the writing: triggers from a sentence, and
// text said another way. A stand-in answers in its place, as badly as models do.

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { MapDoc, Npc, QuestLine, Trigger, World } from "@tta/engine";
import { nearest } from "../src/campaign/draft.ts";
import { justText } from "../src/adapters/llm.ts";
import { TestServer } from "./bot.ts";
import { ParleyStandIn } from "./parley-stand-in.ts";

const parley = new ParleyStandIn(), s = new TestServer();
let w: World, maps: MapDoc[], npcs: Npc[], quests: QuestLine[];
before(async () => {
  const url = await parley.start("127.0.0.2");
  await s.start({ TTA_PARLEY_ENABLED: "1", TTA_PARLEY_URL: url, TTA_PARLEY_VOICE_URL: url, TTA_PARLEY_LLM_URL: `${url}/v1` });
  w = await s.api<World>("/api/worlds", { name: "Copy", from: "drowned-bell", copy: true });
  const of = <T>(k: string) => s.api<T>(`/api/worlds/${w.id}/${k}`);
  npcs = await of<Npc[]>("npcs"); quests = await of<QuestLine[]>("quests");
  maps = await Promise.all((await of<{ id: string }[]>("maps")).map((m) => s.api<MapDoc>(`/api/maps/${m.id}`)));
});
after(async () => { await s.stop(); parley.stop(); });
const draft = (request: string) => s.api<{ trigger: Trigger; problems: string[] }>(`/api/worlds/${w.id}/triggers/draft`, { request });

test("a sentence becomes a trigger that names real things", async () => {
  const map = maps.find((m) => m.objects.some((o) => o.type === "chest" && o.name))!, chest = map.objects.find((o) => o.type === "chest" && o.name)!;
  parley.answers = [`Sure! {"name": "The dead wake", "when": [{"k": "opened", "map": "${map.name.toUpperCase()}", "object": "the ${chest.name!.toLowerCase()}"}],
    "do": [{"k": "narrate", "text": "Something knocks, under the floor."}, {"k": "fight", "title": "The dead wake", "monsters": [{"name": "Skeletons", "count": 3}]}, {"k": "give", "coins": {"gp": 5, "xx": 0}}]}`];
  const { trigger: t, problems } = await draft("when they open the box, the dead wake up");
  assert.deepEqual(problems, []);
  assert.deepEqual(t.when, [{ k: "opened", map: map.id, object: chest.name }]);
  assert.deepEqual(t.do[1], { k: "fight", title: "The dead wake", monsters: [{ key: "skeleton", count: 3 }] });
  assert.deepEqual(t.do[2], { k: "give", coins: { gp: 5 } });
  const asked = parley.asked.at(-1)!;
  assert.ok(asked.includes("when they open the box, the dead wake up") && asked.includes(chest.name!) && asked.includes("Skeleton"));
  assert.ok(!asked.includes(map.id), "it's told names, never ids");
  // it's the same kind of thing as one made by hand
  const saved = await s.api<World>(`/api/worlds/${w.id}/triggers`, { triggers: [...(w.triggers ?? []), t] }, "PUT");
  assert.ok(saved.triggers!.some((x) => x.id === t.id));
  assert.ok(!(await s.api<{ errors: string[] }>(`/api/worlds/${w.id}/check`)).errors.some((e) => e.includes(t.name)));
});

test("told what's wrong, it gets a second try, and what's left is said", async () => {
  const who = npcs[0]!, scene = quests[0]!.nodes[1]!;
  parley.answers = [
    '{"name": "Off they go", "when": [{"k": "npc", "npc": "Nobody Atall"}], "do": [{"k": "explode"}, {"k": "scene", "scene": "Somewhere else"}]}',
    `{"name": "Off they go", "when": [{"k": "npc", "npc": "${who.name.split(" ")[0]}", "is": "was talked to"}], "do": [{"k": "scene", "scene": "${scene.title}"}, {"k": "flags", "set": "Told Them"}]}`,
  ];
  const good = await draft("after they talk, move on");
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.trigger.when, [{ k: "npc", npc: who.id, is: "talked" }]);
  assert.deepEqual(good.trigger.do, [{ k: "scene", scene: scene.id }, { k: "flags", set: ["told_them"] }]);
  assert.ok(/Nobody Atall/.test(parley.asked.at(-1)!) && /explode/.test(parley.asked.at(-1)!), "it hears what was wrong");

  const bad = '{"name": "Odd", "when": [], "do": [{"k": "spawn", "map": "Atlantis", "creature": "a kraken", "count": 99}]}';
  parley.answers = [bad, bad];
  const odd = await draft("a kraken");
  assert.ok(odd.problems.some((p) => p.includes("Atlantis")) && odd.problems.some((p) => p.includes("kraken")), odd.problems.join(" | "));
  assert.equal((odd.trigger.do[0] as { count: number }).count, 20);
  parley.answers = ["I can't help with that.", ""];
  await assert.rejects(draft("nonsense"), /didn't|did not/);
  await assert.rejects(draft("  "), /say what should happen/);
});

test("names are matched when it's clear which one is meant, and never guessed", () => {
  const all = ["The Old Bell Tower", "The Bell", "Sea Cave", "Sea Caves Below"], find = (x: string) => nearest(all, (n) => [n], x);
  assert.equal(find("bell"), "The Bell");
  assert.equal(find("old bell tower"), "The Old Bell Tower");
  assert.equal(find("tower"), "The Old Bell Tower");
  assert.equal(find("sea"), undefined);
  assert.equal(find("well"), undefined);
});

test("a rewrite is only the text, and changes nothing by itself", async () => {
  const who = npcs[0]!, ask = (b: unknown) => s.api<{ text: string }>(`/api/worlds/${w.id}/rewrite`, b);
  parley.answers = ['Here is the rewritten text:\n"Evening. You\'re wet."'];
  assert.equal((await ask({ kind: "line", text: who.greeting, about: `Name: ${who.name}`, how: "shorter" })).text, "Evening. You're wet.");
  const asked = parley.asked.at(-1)!;
  assert.ok(asked.includes(who.greeting) && asked.includes("shorter") && asked.includes(`Name: ${who.name}`));
  assert.equal((await s.api<Npc[]>(`/api/worlds/${w.id}/npcs`)).find((n) => n.id === who.id)!.greeting, who.greeting);
  parley.answers = ["A cold place."];
  await ask({ kind: "tone", text: "" });
  assert.ok(/There is no text yet/.test(parley.asked.at(-1)!));
  parley.answers = [""];
  await assert.rejects(ask({ kind: "line", text: "x" }), /nothing to say/);
  await assert.rejects(ask({ kind: "constructor", text: "x" }), /no such kind/);
  assert.equal(justText('"Come in," she says, "and shut it."'), '"Come in," she says, "and shut it."', "quotes that belong to the text stay");
});
