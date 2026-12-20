// Structured writing with the language model Parley runs, or else the one in Ollama.
//
// Parley's own protocol is for talking as a character, so for drafting NPC
// cards, lore, quest lines and loading-screen tales we ask the same model
// directly on its OpenAI-compatible endpoint (llama.cpp), always naming the model
// Parley has loaded. We never ask while Parley has lent the GPU out: a request
// naming a model would make the router load it again behind the hold's back.

import type { Line, Ollama } from "./ollama.ts";
import type { Parley } from "./parley.ts";

export interface LlmGate { allowed(whose: "parley" | "ollama"): { ok: boolean; reason?: string } }
interface Ready { ok: boolean; reason?: string; model?: string; by?: "parley" | "ollama" }

export class Llm {
  private parley: Parley;
  private gate: LlmGate;
  private ollama: Ollama | undefined;
  private busy = Promise.resolve();

  constructor(parley: Parley, gate: LlmGate, ollama?: Ollama) { this.parley = parley; this.gate = gate; this.ollama = ollama; }

  /** Parley's model if it can be asked, or else Ollama's. */
  async available(): Promise<Ready> {
    const o = this.written();
    if (!this.parley.cfg.enabled && this.ollama?.on) return o;
    const p = await this.parleys();
    return p.ok || !this.ollama?.on ? p : o;
  }

  /** Whether Ollama can answer for people right now. */
  written(): Ready {
    if (!this.ollama?.on) return { ok: false, reason: "Ollama isn't connected" };
    const g = this.gate.allowed("ollama");
    return g.ok ? { ok: true, model: this.ollama.cfg.model, by: "ollama" } : g;
  }

  private async parleys(): Promise<Ready> {
    const g = this.gate.allowed("parley");
    if (!g.ok) return g;
    if (!this.parley.cfg.llmUrl) return { ok: false, reason: "only the app itself reaches Parley's language model, not a page" };
    const st = await this.parley.status();
    if (!st.up) return { ok: false, reason: `Parley is not answering (${st.error ?? "down"})` };
    if (st.hold?.held) return { ok: false, reason: `Parley has lent the GPU to ${st.hold.by}` };
    if (st.model?.status === "loading") return { ok: false, reason: `Parley is still loading ${st.model.current ?? "its language model"}. Try again in a moment` };
    if (!st.model?.current || st.model.status !== "loaded") return { ok: false, reason: "Parley has no language model loaded. Pick one under Voices, at the top right" };
    if (st.model.current.includes(":")) return { ok: false, reason: "Parley is using a hosted model; drafting needs the local one" };
    return { ok: true, model: st.model.current, by: "parley" };
  }

  /** One completion. Requests are serialised: llama.cpp has a single slot that
   *  Parley's own replies also need. */
  async complete(prompt: string, opts: { json?: boolean; maxTokens?: number; temperature?: number } = {}): Promise<string> {
    return this.queued(async () => {
      const a = await this.available();
      if (!a.ok) throw new Error(a.reason);
      if (a.by === "ollama") return this.ollama!.chat([{ role: "user", content: prompt }], opts);
      const res = await fetch(`${this.parley.cfg.llmUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(180_000),
        body: JSON.stringify({
          model: a.model,
          // One user message: some chat templates (Mistral family) have no system role.
          messages: [{ role: "user", content: prompt }],
          max_tokens: opts.maxTokens ?? 900,
          temperature: opts.temperature ?? 0.85,
          ...(opts.json ? { response_format: { type: "json_object" } } : {}),
        }),
      });
      if (!res.ok) throw new Error(`the model answered HTTP ${res.status}`);
      const j = await res.json() as { choices?: { message?: { content?: string } }[] };
      return j.choices?.[0]?.message?.content ?? "";
    });
  }

  /** The next line of a conversation, from Ollama. */
  async reply(messages: Line[], signal: AbortSignal): Promise<string> {
    return this.queued(async () => {
      signal.throwIfAborted();
      const a = this.written();
      if (!a.ok) throw new Error(a.reason);
      return this.ollama!.chat(messages, { maxTokens: 220, temperature: 0.8, signal });
    });
  }

  private queued<T>(run: () => Promise<T>): Promise<T> {
    const p = this.busy.then(run, run);
    this.busy = p.then(() => undefined, () => undefined);
    return p;
  }

  async json<T>(prompt: string, opts: { maxTokens?: number; temperature?: number } = {}): Promise<T> {
    const text = await this.complete(`${prompt}\n\nAnswer with one JSON object only, no other text.`, { ...opts, json: true });
    return parseJsonLoose<T>(text);
  }
}

export function parseJsonLoose<T>(text: string): T {
  const t = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(t) as T; } catch { /* look for the object */ }
  const start = t.indexOf("{"), end = t.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1)) as T;
  throw new Error("the model did not answer with JSON");
}

// ------------------------------------------------------------------ prompts

export interface WorldBrief { name: string; tagline: string; tone: string; rulesetName: string; lore: { title: string; body: string }[] }

function worldBlock(w: WorldBrief): string {
  const lore = w.lore.slice(0, 12).map((l) => `- ${l.title}: ${l.body.slice(0, 240).replace(/\s+/g, " ")}`).join("\n");
  return `World: ${w.name}${w.tagline ? ` (${w.tagline})` : ""}
Tone: ${w.tone || "adventure"}
Game: ${w.rulesetName}
${lore ? `Known lore:\n${lore}` : ""}`;
}

export function npcPrompt(w: WorldBrief, seed: Record<string, unknown>, hints: string, voices: { voice: string; hint: string }[]): string {
  const vlist = voices.slice(0, 70).map((v) => `${v.voice} (${v.hint || "any"})`).join("; ");
  return `You write non-player characters for a tabletop game. The group talks to them out loud, so they must be easy to play and quick to grasp.

${worldBlock(w)}

Start from this rough sketch and make it fit the world (keep what fits, change what doesn't):
${JSON.stringify(seed)}
${hints ? `\nThe game master asked for: ${hints}\n` : ""}
Rules:
- A plain person with an ordinary life in this world, not a cliché. Give them one concrete want and one secret.
- "greeting" is their first spoken line to a group of strangers: one or two sentences, in their own voice.
- "voice" must be exactly one name from the list below, picked to match their age, sex and manner.
- "voiceStyle" is how they talk (pace, accent, verbal habits), never a voice name.
- Keep each text field under 50 words.

Voices:
${vlist || "(no voice list: use null)"}

JSON keys: name, role, ancestry, appearance, personality, voiceStyle, motivation, secrets, greeting, faction, location, disposition ("friendly", "neutral" or "hostile"), voice.`;
}

export function lorePrompt(w: WorldBrief, request: string, existing: string[]): string {
  return `You help a game master build a setting for a tabletop game.

${worldBlock(w)}
${existing.length ? `Entries that already exist (don't repeat them): ${existing.slice(0, 40).join(", ")}` : ""}

Write one new lore entry about: ${request}
Make it concrete and usable at the table: names, a hook the players can follow, one detail that is not what it seems. 80-180 words.

JSON keys: title, category (one of place, faction, person, history, item, creature, religion, custom), keys (3-6 words or names that would come up when someone talks about it), tags (2-4), body, secret (one sentence only the game master knows, or "").`;
}

export function questPrompt(w: WorldBrief, request: string, npcs: string[], places: string[]): string {
  return `You design branching quest lines for a tabletop game master.

${worldBlock(w)}
${npcs.length ? `Characters available: ${npcs.slice(0, 20).join(", ")}` : ""}
${places.length ? `Places available: ${places.slice(0, 20).join(", ")}` : ""}

Design a quest about: ${request}

Make a graph of 6 to 10 nodes with one start and at least two different endings. At least one choice must matter later: set a flag on one branch and make a later edge depend on it. Node types: start, scene, choice, combat, social, explore, reward, ending.
Flags are short snake_case words. A condition is a flag expression: "flag", "!flag", "a & b", "a | b", or "" for always.

JSON:
{"title": "...", "summary": "two sentences",
 "nodes": [{"key": "n1", "type": "start", "title": "...", "text": "what the players see (2-3 sentences)", "dmNotes": "secrets, stats, how it can go", "setFlags": ["..."], "narrate": "one atmospheric sentence read aloud when the scene starts"}],
 "edges": [{"from": "n1", "to": "n2", "label": "what the players do", "condition": ""}]}`;
}

/** What a piece of text is for, so a rewrite stays the same kind of thing. */
const TEXTS = {
  looks: "what somebody or something looks like. Only what can be seen, concrete enough to paint from: build, face, hair, clothes, what they carry",
  manner: "what somebody is like to deal with: how they behave, not a list of virtues",
  talk: "how somebody talks: pace, words, habits. It describes their speech; it isn't a line they say",
  wants: "what somebody wants, and why",
  secret: "a secret only the game master knows",
  line: "words somebody says out loud. Write what comes out of their mouth and nothing else: no quotation marks, no stage directions. It has to sound like a real person talking: contractions, plain words, unfinished thoughts are fine. No proverbs, no metaphors, no speeches",
  hints: "things somebody lets slip before they trust anybody, one to a line. Keep one to a line. Each is something they'd really say out loud",
  narration: "what the narrator reads aloud to the players: present tense, only what can be seen, heard and smelled. Never what the players think, feel or do",
  scene: "what the players find when a scene starts",
  notes: "notes for the game master: short, practical, nothing for show",
  lore: "an entry in the setting's lore, concrete enough to use at the table",
  blurb: "what a campaign is about, for players choosing one. No spoilers",
  tone: "the tone of a setting: what it feels like to be there",
  story: "where a hero comes from and why they're here",
  summary: "a short description that players read",
} as const;
export type TextKind = keyof typeof TEXTS;
export const isTextKind = (k: unknown): k is TextKind => typeof k === "string" && Object.hasOwn(TEXTS, k);

export function rewritePrompt(w: WorldBrief, t: { kind: TextKind; text: string; about?: string; how?: string }): string {
  const text = t.text.trim(), words = text.split(/\s+/).length;
  return `You help a game master with the writing for a tabletop game.

${worldBlock(w)}
${t.about ? `\nWhat this belongs to:\n${t.about}\n` : ""}
The text is ${TEXTS[t.kind]}.
${text ? `\nThe text now:\n${text}\n` : "\nThere is no text yet. Write it.\n"}
${text ? `Rewrite it. ${t.how ? `The game master wants: ${t.how}` : "Make it clearer and more particular, in plain words."}
Keep every fact, name and number in it, and add no new ones unless you were asked to. ${t.how ? "" : `Keep it about as long as it is (${words} words).`}` : `${t.how ? `The game master wants: ${t.how}\n` : ""}Keep it short: at most 50 words.`}
Write like a good novelist's notes, not like an advertisement: ordinary words, concrete details, no clichés, no piled-up adjectives.

Answer with the new text only. No heading, no quotation marks around it, no comment.`;
}

/** Models like to announce and to quote what they were asked for. */
export function justText(answer: string): string {
  const t = answer.trim().replace(/^```\w*\n?|\n?```$/g, "").replace(/^(here(?:'s| is| are)\b[^\n]*:|(?:new|rewritten|revised) (?:text|version)\s*:)\s*/i, "").trim();
  const quoted = /^(["“])([^"“”]*)["”]$/s.exec(t);
  return (quoted ? quoted[2]! : t).trim();
}

export function talesPrompt(w: WorldBrief): string {
  return `${worldBlock(w)}

Write 8 short in-world snippets shown on a loading screen while the game master's machine switches tasks: rumours overheard in a tavern, proverbs, graffiti, a line from a song, a notice on a board. Each 8-25 words, in the world's voice, no spoilers. JSON: {"tales": ["...", "..."]}`;
}

export function dmPrompt(w: WorldBrief, scene: string, recent: string[], action: string, players: string[]): string {
  return `You are the game master of a tabletop game for ${players.length > 1 ? `the players ${players.join(", ")}` : "one player"}.

${worldBlock(w)}

Current scene: ${scene || "the adventure is just beginning"}
Recent events:
${recent.slice(-12).join("\n") || "(nothing yet)"}

The player${players.length > 1 ? "s" : ""}: ${action}

Narrate what happens next in two to four vivid sentences, second person, present tense. Be fair: when the outcome is uncertain, ask for a roll instead of deciding. Then offer up to three short options.
JSON keys: narration, roll (null, or {"what": "e.g. Stealth check", "dc": 12}), options (list of short strings), flags (list of new snake_case story flags, may be empty).`;
}
