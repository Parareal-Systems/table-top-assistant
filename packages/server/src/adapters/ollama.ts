// A language model of your own in Ollama, for when Parley isn't there: people
// answer in their own words, in writing, and the storyteller can draft things.
// It has no voices. Its own API is used rather than the OpenAI-like one, because
// only there can thinking be switched off and the context made long enough.

export interface OllamaCfg { /** Empty: none is connected. */ url: string; model: string }
export interface OllamaModel { id: string; size_gb: number | null; /** Runs at a company, not here. */ hosted: boolean }
export interface OllamaStatus { up: boolean; error?: string; model: string; items: OllamaModel[] }
export interface Line { role: "system" | "user" | "assistant"; content: string }

/** Room for who somebody is, what they know and the last lines of the talk. */
const CONTEXT = 8192;

export class Ollama {
  readonly cfg: OllamaCfg;
  constructor(cfg: OllamaCfg) { this.cfg = cfg; }

  get on(): boolean { return !!this.cfg.url && !!this.cfg.model; }

  async status(): Promise<OllamaStatus> {
    const { url, model } = this.cfg;
    if (!url) return { up: false, model: "", items: [] };
    try {
      const r = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const items = modelsIn(await r.json()) ?? [];
      // an address alone is enough to begin with
      if (!model && this.cfg.url === url) this.cfg.model = firstOf(items);
      return { up: true, model: this.cfg.model, items };
    } catch (e) { return { up: false, error: (e as Error).message, model, items: [] }; }
  }

  async chat(messages: Line[], o: { json?: boolean; maxTokens?: number; temperature?: number; signal?: AbortSignal } = {}): Promise<string> {
    const late = AbortSignal.timeout(180_000);
    const r = await fetch(`${this.cfg.url}/api/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: o.signal ? AbortSignal.any([o.signal, late]) : late,
      body: JSON.stringify({
        model: this.cfg.model, messages, stream: false, think: false, ...(o.json ? { format: "json" } : {}),
        options: { num_ctx: CONTEXT, num_predict: o.maxTokens ?? 900, temperature: o.temperature ?? 0.85 },
      }),
    });
    const j = await r.json().catch(() => null) as { message?: { content?: string }; error?: string } | null;
    if (!r.ok) throw new Error(`Ollama: ${j?.error ?? `HTTP ${r.status}`}`);
    return (j?.message?.content ?? "").replace(/^[\s\S]*<\/think>/, "").trim();
  }

  /** What it holds on the GPU right now, whoever asked for it. */
  async loaded(): Promise<{ id: string; gb: number }[]> {
    const r = await fetch(`${this.cfg.url}/api/ps`, { signal: AbortSignal.timeout(2000) }), j = await r.json() as { models?: { name: string; size_vram?: number }[] };
    return (j.models ?? []).filter((m) => m.size_vram).map((m) => ({ id: m.name, gb: m.size_vram! / 1e9 }));
  }

  /** Takes the model off the GPU, to make room for painting. The next question loads it again. */
  async unload(): Promise<void> {
    const r = await fetch(`${this.cfg.url}/api/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: this.cfg.model, keep_alive: 0 }), signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`Ollama answered HTTP ${r.status}`);
  }
}

/** The models in an answer to /api/tags, or undefined if it isn't one. Those that only make embeddings can't talk. */
export function modelsIn(body: unknown): OllamaModel[] | undefined {
  const list = (body as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return undefined;
  return (list as { name?: string; size?: number; details?: { family?: string } }[])
    .filter((m) => m.name && !/bert/i.test(m.details?.family ?? "") && !/embed|minilm|\bbge\b/i.test(m.name))
    .map((m) => ({ id: m.name!, size_gb: m.size ? m.size / 1e9 : null, hosted: /[:-]cloud$/.test(m.name!) }));
}

/** The one to begin with: not one made for code, and never one that runs at a company. */
export const firstOf = (items: OllamaModel[]): string => { const own = items.filter((m) => !m.hosted); return (own.find((m) => !/code/i.test(m.id)) ?? own[0])?.id ?? ""; };
