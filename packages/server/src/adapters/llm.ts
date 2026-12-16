// Structured writing with the language model Parley runs.
//
// Parley's own protocol is for talking as a character, so for drafting NPC
// cards, lore, quest lines and loading-screen tales we ask the same model
// directly on its OpenAI-compatible endpoint (llama.cpp), always naming the model
// Parley has loaded. We never ask while Parley has lent the GPU out: a request
// naming a model would make the router load it again behind the hold's back.

import type { Parley } from "./parley.ts";

export interface LlmGate { allowed(): { ok: boolean; reason?: string } }

export class Llm {
  private parley: Parley;
  private gate: LlmGate;
  private busy = Promise.resolve();

  constructor(parley: Parley, gate: LlmGate) { this.parley = parley; this.gate = gate; }

  async available(): Promise<{ ok: boolean; reason?: string; model?: string }> {
    const g = this.gate.allowed();
    if (!g.ok) return g;
    const st = await this.parley.status();
    if (!st.up) return { ok: false, reason: `Parley is not answering (${st.error ?? "down"})` };
    if (st.hold?.held) return { ok: false, reason: `Parley has lent the GPU to ${st.hold.by}` };
    if (!st.model?.current || st.model.status !== "loaded") return { ok: false, reason: `Parley's model is ${st.model?.status ?? "missing"}` };
    return { ok: true, model: st.model.current };
  }

  /** One completion. Requests are serialised: llama.cpp has a single slot that
   *  Parley's own replies also need. */
  async complete(prompt: string, opts: { json?: boolean; maxTokens?: number; temperature?: number } = {}): Promise<string> {
    const run = async () => {
      const a = await this.available();
      if (!a.ok) throw new Error(a.reason);
      if (a.model!.includes(":")) throw new Error("Parley is using a hosted model; drafting needs the local one");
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
    };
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
