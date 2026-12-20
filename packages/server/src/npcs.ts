// NPCs: drafting them (LLM or tables), casting a Parley voice, and keeping
// each NPC's Parley character and scenario in step with its card here.

import { generateNpc, type LoreEntry, type Npc, type Ruleset, type World } from "@tta/engine";
import type { Llm, WorldBrief } from "./adapters/llm.ts";
import { npcPrompt } from "./adapters/llm.ts";
import type { Parley } from "./adapters/parley.ts";
import { newId, type Store } from "./db.ts";
import { castVoice, choices, effectFor, isBreeze, type Part, type VoiceChoice } from "./voices.ts";

export function worldBrief(store: Store, world: World): WorldBrief {
  const rs = store.get<Ruleset>("ruleset", world.rulesetId);
  const lore = store.list<LoreEntry>("lore", world.id).filter((l) => l.visibility === "public");
  return { name: world.name, tagline: world.tagline, tone: world.tone, rulesetName: rs?.name ?? "", lore: lore.map((l) => ({ title: l.title, body: l.body })) };
}

/** What still has to be deleted from Parley. */
const LEFT = "parley.leftovers";
/** The Parley character that reads the story. */
const NARRATOR = "parley.narrator";
/** Which Parley the numbers of characters, scenes and chats we keep belong to. */
const HOME = "parley.home";
interface Home { url: string; id: string }
const tellerName = "Table Narrator";
const sceneName = (world: World, npc: Npc) => `TTA · ${world.name} · ${npc.name}`.slice(0, 100);

export class NpcService {
  private store: Store;
  private parley: Parley;
  private llm: Llm;
  constructor(store: Store, parley: Parley, llm: Llm) {
    this.store = store; this.parley = parley; this.llm = llm;
    if (parley.cfg.enabled && !store.meta<Home>(HOME)) store.meta<Home>(HOME, { url: parley.cfg.url, id: newId("pa") });
  }

  private settling?: Promise<string>;
  /** In another Parley the same numbers are somebody else, whom we would
   *  overwrite. So after a move, only those that are plainly ours there are
   *  kept, and the rest are made anew. Answers which Parley this is. */
  home(): Promise<string> {
    const was = this.store.meta<Home>(HOME);
    if (was?.url === this.parley.cfg.url) return Promise.resolve(was.id);
    return (this.settling ??= this.settle(was).finally(() => { this.settling = undefined; }));
  }
  private async settle(was: Home | undefined): Promise<string> {
    const url = this.parley.cfg.url, there = await this.parley.everyone();
    const ours = (id: number | undefined, name: string, world = "") => there.characters.some((c) => c.id === id && c.name === name.slice(0, 100) && !!c.tags?.includes("table-top") && (!world || c.tags.includes(world.slice(0, 40))));
    let all = 0, kept = 0;
    const count = (ok: boolean) => { all++; if (ok) kept++; return ok; };
    for (const world of this.store.list<World>("world")) for (const n of this.store.list<Npc>("npc", world.id)) {
      if (!n.parleyId && !n.parleyScenarioId) continue;
      const me = count(ours(n.parleyId, n.name, world.name)), scene = there.scenarios.some((s) => s.id === n.parleyScenarioId && s.name === sceneName(world, n));
      if (!me || !scene) this.store.put("npc", { ...n, ...(me ? {} : { parleyId: undefined }), ...(scene ? {} : { parleyScenarioId: undefined }) });
    }
    const teller = this.store.meta<number>(NARRATOR);
    if (teller && !count(ours(teller, tellerName))) this.store.meta(NARRATOR, 0);
    // the same Parley at another address: what waits to be deleted there, and its chats, are still ours
    const same = all > 0 && kept === all;
    if (!same) this.store.meta(LEFT, []);
    const id = same && was ? was.id : newId("pa");
    this.store.meta<Home>(HOME, { url, id });
    return id;
  }
  /** Another Parley, or none. */
  moved(): void { this.teller = undefined; }

  /** The voices an NPC can have, with a hint of who they suit. */
  async voices(): Promise<VoiceChoice[]> {
    return choices(await this.parley.voices().catch(() => []));
  }

  /** A new NPC draft. Uses the LLM when it is free, otherwise the tables. */
  async draft(world: World, hints: string, useLlm: boolean): Promise<{ npc: Partial<Npc>; source: "llm" | "tables"; note?: string }> {
    const rs = this.store.get<Ruleset>("ruleset", world.rulesetId);
    const flavor = rs?.style === "wargame" || /grim|gothic|far future|hive/i.test(world.tone) ? "grimdark" : "fantasy";
    const seed = generateNpc({ seed: `${world.seed}/${Date.now()}/${Math.random()}`, flavor });
    const names: string[] = await this.parley.voices().catch(() => []), narrator = this.parley.cfg.narratorVoice;
    const voices = choices(names).filter((v) => v.builtin && v.voice !== narrator);
    const cast = (n: Partial<Npc>) => castVoice({ ...seed, ...n }, names, this.others(world.id), narrator);
    const { tags: _seedTags, ...sketch } = seed;
    if (useLlm) {
      try {
        const j = await this.llm.json<Partial<Npc> & { voice?: string }>(npcPrompt(worldBrief(this.store, world), sketch, hints, voices), { maxTokens: 600 });
        const card = clean(j), part = cast(card);
        const npc = { ...seed, ...card, ...part, ...(voices.some((v) => v.voice === j.voice) ? { voice: j.voice } : {}) };
        if (voices.some((v) => v.voice === npc.voiceStyle)) npc.voiceStyle = seed.voiceStyle;
        npc.tags = [flavor, ...(npc.role ?? "").toLowerCase().split(/\s+/).slice(-1)].filter(Boolean);
        return { npc, source: "llm" };
      } catch (e) {
        return { npc: { ...seed, ...cast({}) }, source: "tables", note: `The storyteller is unavailable (${(e as Error).message}); drafted from tables.` };
      }
    }
    return { npc: { ...seed, ...cast({}) }, source: "tables" };
  }

  private syncing = new Map<string, Promise<Npc>>();
  /** Creates or updates the NPC's Parley character and scenario. One at a time
   *  for each NPC: two at once would make two characters, and lose one of them. */
  sync(npc: Npc): Promise<Npc> {
    const run = (this.syncing.get(npc.id) ?? Promise.resolve()).then(() => this.push(npc), () => this.push(npc));
    this.syncing.set(npc.id, run);
    const done = () => { if (this.syncing.get(npc.id) === run) this.syncing.delete(npc.id); };
    run.then(done, done);
    return run;
  }
  private async push(given: Npc): Promise<Npc> {
    await this.home();
    const world = this.store.get<World>("world", given.worldId), stored = this.store.get<Npc>("npc", given.id);
    if (!world || !stored) throw new Error(`${given.name} is gone`);
    const npc = { ...given, parleyId: stored.parleyId, parleyScenarioId: stored.parleyScenarioId };
    void this.sweep();
    const had = npc.voice, hadFx = npc.fx, part = await this.part(npc);
    const fields = cardFields({ ...npc, ...part }, world);
    npc.parleyId = await this.parley.upsertCharacter(npc.parleyId, fields);
    const lore = this.store.list<LoreEntry>("lore", world.id)
      .filter((l) => l.visibility === "public" || (l.knownBy ?? []).includes(npc.id) || npc.knows.includes(l.id))
      .slice(0, 100)
      .map((l) => ({
        keys: (l.keys.length ? l.keys : [l.title]).map((k) => k.slice(0, 100)).filter(Boolean).slice(0, 20),
        text: `${l.title}: ${l.body}`.slice(0, 2000),
      }))
      .filter((l) => l.keys.length);
    const scenario = {
      name: sceneName(world, npc),
      setting: `${world.name}${world.tagline ? `: ${world.tagline}` : ""}. ${world.tone ? `Tone: ${world.tone}.` : ""}${npc.location ? ` {{char}} is at ${npc.location}.` : ""} A group of adventurers ({{user}}) has come to talk; each of their lines starts with the speaker's name.`.slice(0, 8000),
      lore,
    };
    npc.parleyScenarioId = await this.parley.upsertScenario(npc.parleyScenarioId, scenario);
    // this took a while: keep whatever else changed on the NPC in the meantime
    const now = this.store.get<Npc>("npc", npc.id);
    if (!now) { this.unlink(npc); throw new Error(`${npc.name} is gone`); }
    const changed = now.voice !== had || now.fx !== hadFx;
    return this.store.put("npc", { ...now, ...(changed ? {} : part), parleyId: npc.parleyId, parleyScenarioId: npc.parleyScenarioId });
  }

  private others(worldId: string, except?: string): Part[] {
    return this.store.list<Npc>("npc", worldId).filter((n) => n.id !== except).map((n) => ({ voice: n.voice, fx: n.fx }));
  }

  /** The voice and effect an NPC speaks with: what was picked, if this Parley
   *  has it, or else one that suits them. */
  private async part(npc: Npc): Promise<Part> {
    const names: string[] = await this.parley.voices().catch(() => []);
    if (isBreeze(npc.voice) && (!names.length || names.includes(npc.voice))) return { voice: npc.voice, fx: npc.fx || effectFor(npc) };
    // a voice from another engine becomes the Breeze voice made of the same recording, if there is one
    const twin = `breeze: ${(npc.voice ?? "").replace(/^(clone|trained):\s*/, "").replace(/\.wav$/, "")}`;
    if (names.includes(twin)) return { voice: twin, fx: npc.fx || effectFor(npc) };
    return { voice: undefined, fx: npc.fx, ...castVoice(npc, names, this.others(npc.worldId, npc.id), this.parley.cfg.narratorVoice) };
  }

  private teller?: Promise<number>;
  /** Reads a line of the story out loud. Parley ties a voice to a character, so
   *  the narrator is one too. */
  async tell(text: string): Promise<{ audio: string; duration: number; text: string }> {
    try { return await this.parley.speak(text, await (this.teller ??= this.makeTeller())); }
    catch (e) { this.teller = undefined; throw e; }
  }
  private async makeTeller(): Promise<number> {
    await this.home();
    const names = await this.parley.voices(), want = this.parley.cfg.narratorVoice;
    const voice = isBreeze(want) && names.includes(want) ? want : castVoice({ name: "Narrator", role: "narrator", ancestry: "", casting: { sex: "man", age: 50 } }, names, []).voice;
    if (!voice) throw new Error("Parley's Breeze voices are switched off");
    const id = await this.parley.upsertCharacter(this.store.meta<number>(NARRATOR) || undefined, {
      name: tellerName, description: "{{char}} reads the story out loud for Table Top Assistant.", first_mes: "Once more, then.",
      creator_notes: "Made by Table Top Assistant. The voice is its setting parley.narratorVoice.", tags: ["table-top"], voice: { voice, fx: null },
    });
    this.store.meta(NARRATOR, id);
    return id;
  }

  /** Somebody is gone from here, so they go from Parley too. Call it before
   *  (or after) deleting them; it doesn't wait for Parley. */
  unlink(...npcs: Npc[]): void {
    const gone = npcs.flatMap((n) => [...(n.parleyId ? [`characters/${n.parleyId}`] : []), ...(n.parleyScenarioId ? [`scenarios/${n.parleyScenarioId}`] : [])]);
    if (!gone.length) return;
    this.store.meta(LEFT, [...new Set([...(this.store.meta<string[]>(LEFT) ?? []), ...gone])]);
    void this.sweep();
  }

  /** Parley may be asleep when somebody is deleted, so the list waits for it. */
  async sweep(): Promise<void> {
    if (!this.store.meta<string[]>(LEFT)?.length || !(await this.home().catch(() => ""))) return;
    for (const what of this.store.meta<string[]>(LEFT) ?? []) {
      const [kind, id] = what.split("/") as ["characters" | "scenarios", string];
      if (!(await this.parley.forget(kind, Number(id)))) return;
      this.store.meta(LEFT, (this.store.meta<string[]>(LEFT) ?? []).filter((x) => x !== what));
    }
  }
}

/** What Ollama is told about who it speaks for: the card Parley would get, with
 *  the lore that came up, since it keeps no characters of its own. */
export function persona(npc: Npc, world: World, lore: LoreEntry[], talk: string, now: string[]): string {
  const c = cardFields(npc, world) as Record<"description" | "personality" | "scenario" | "mes_example" | "post_history_instructions", string>, said = talk.toLowerCase();
  const knows = lore.filter((l) => (l.visibility === "public" || (l.knownBy ?? []).includes(npc.id) || npc.knows.includes(l.id)) && (l.keys.length ? l.keys : [l.title]).some((k) => k && said.includes(k.toLowerCase()))).slice(0, 6);
  return [
    c.description, c.personality, c.scenario, world.tone ? `Tone of the world: ${world.tone}` : "",
    knows.length ? `What {{char}} knows about this:\n${knows.map((l) => `- ${l.title}: ${l.body.slice(0, 700)}`).join("\n")}` : "",
    ...now, `How {{char}} sounds:\n${c.mes_example.replace("<START>\n", "")}`, c.post_history_instructions,
  ].filter(Boolean).join("\n\n").replaceAll("{{char}}", npc.name).replaceAll("{{user}}", "the players");
}

/** Only what's said: models like to put a name, quotation marks or stage directions around it. */
export function spoken(answer: string, name: string): string {
  let t = answer.trim().replace(/\*[^*\n]+\*/g, " ");
  for (const n of [name, name.split(" ")[0]!]) if (t.trimStart().toLowerCase().startsWith(`${n.toLowerCase()}:`)) t = t.trimStart().slice(n.length + 1);
  t = t.replace(/\s+/g, " ").trim();
  return (/^["“]([^"“”]*)["”]$/.exec(t)?.[1] ?? t).trim();
}

export function cardFields(npc: Npc, world: World): Record<string, unknown> {
  const desc = [
    `${npc.name} is ${article(npc.role)} ${npc.role}${npc.ancestry ? `, ${npc.ancestry}` : ""}, in the world of ${world.name}.`,
    npc.appearance,
    npc.faction ? `Belongs to ${npc.faction}.` : "",
    npc.location ? `Usually found at ${npc.location}.` : "",
    npc.secrets ? `Secret (only revealed to people {{char}} trusts, or under real pressure): ${npc.secrets}` : "",
  ].filter(Boolean).join(" ");
  return {
    name: npc.name.slice(0, 100),
    description: desc.slice(0, 32000),
    personality: `${npc.personality} ${npc.motivation} Way of speaking: ${npc.voiceStyle}. Attitude to strangers: ${npc.disposition}.`.slice(0, 32000),
    scenario: `This is a tabletop game. {{char}} speaks out loud to the players, so answers are short: one to three sentences, in {{char}}'s own words, never narrating for the players.`,
    first_mes: npc.greeting || "Yes?",
    mes_example: example(npc),
    // Left alone, the model gives everybody the same solemn fantasy voice, full of
    // sayings, and sends the players on errands that don't exist.
    post_history_instructions: `Answer as {{char}} speaking out loud, in the first person: only {{char}}'s spoken words, one to three sentences. No narration, no describing what anyone does, no speaking for {{user}}. Sound like {{char}}'s earlier lines (${npc.voiceStyle || "plain and natural"}). Talk like an ordinary person: answer what was asked first, in everyday words. No proverbs, no metaphors, no poetic images: never call silence heavy or trust a coin. Small everyday remarks are fine, but don't invent places, people, jobs, trouble or history: if {{char}} hasn't been told about something, {{char}} says so.`.slice(0, 2000),
    creator_notes: "Made by Table Top Assistant. Edit this character there: changes made here are overwritten.",
    tags: ["table-top", world.name.slice(0, 40)],
    voice: { voice: npc.voice ?? null, fx: npc.fx && npc.fx !== "none" ? npc.fx : null },
  };
}

function article(word: string): string { return /^[aeiou]/i.test(word) ? "an" : "a"; }

function clean(j: Partial<Npc>): Partial<Npc> {
  const out: Partial<Npc> = {};
  const keys: (keyof Npc)[] = ["name", "role", "ancestry", "appearance", "personality", "voiceStyle", "motivation", "secrets", "greeting", "faction", "location"];
  for (const k of keys) if (typeof j[k] === "string" && (j[k] as string).trim()) (out as Record<string, unknown>)[k] = (j[k] as string).trim().slice(0, 1200);
  if (j.disposition === "friendly" || j.disposition === "neutral" || j.disposition === "hostile") out.disposition = j.disposition;
  return out;
}

/** Example lines steer small models towards speech, not prose, and they copy how
 *  those lines sound. So they're the person's own: the greeting, and the answers
 *  anybody gets. Never one that has to be earned, or that tells what they need. */
function example(npc: Npc): string {
  const hello = npc.greeting || (npc.disposition === "hostile" ? "What do you want?" : "Good day to you.");
  const answers = (npc.topics ?? []).filter((t) => !t.reveals && !t.needs && !t.when && t.reply).sort((a, b) => b.reply.length - a.reply.length).slice(0, 3);
  return ["<START>", "{{user}}: Mara: Good evening.", `{{char}}: ${hello}`, ...answers.flatMap((t) => [`{{user}}: Mara: ${t.ask}`, `{{char}}: ${t.reply}`])].join("\n");
}
