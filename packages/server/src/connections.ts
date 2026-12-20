// Which Parley, Ollama and ComfyUI this app uses. The server is started with an
// address for each, or none; the host can pick another in the app, and that
// choice is kept with the worlds. None needs another: Parley gives voices and
// the storyteller, Ollama the storyteller alone, ComfyUI gives pictures.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { engineAt } from "./adapters/forge.ts";
import { firstOf, modelsIn } from "./adapters/ollama.ts";
import { address, parleyAt, type Config } from "./config.ts";
import type { Store } from "./db.ts";
import { HttpError } from "./http.ts";

/** What was chosen in the app. An empty address is "none, thank you". */
interface Chosen {
  parley?: { url: string; token: string };
  ollama?: { url: string; model: string };
  comfy?: { url: string; workflow: string | null };
}
/** What the app may know. The token stays here: it only hears whether there is one. */
export interface Connections {
  /** `url`: empty when there is none. `given`: what the server was started with, if that isn't
   *  what's in use. `suggest`: where to look first. */
  parley: { url: string; token: boolean; given: string; suggest: string };
  ollama: { url: string; model: string; given: string; suggest: string };
  /** `engine`: painted by the asset engine, from its folder, which is started when it's needed. */
  comfy: { url: string; workflow: string | null; given: string; suggest: string; engine: boolean };
}
export interface Change {
  /** null: back to what the server was started with. */
  parley?: { url: string; token?: string } | null;
  /** Without a model: the one it had, or the first that can talk. */
  ollama?: { url: string; model?: string } | null;
  comfy?: { url: string; workflow?: { name: string; text: string } | null } | null;
}

const KEY = "connections";

export class Connecting {
  private cfg: Config;
  private store: Store;
  private given: Pick<Config, "parley" | "ollama" | "forge">;
  constructor(cfg: Config, store: Store) {
    this.cfg = cfg;
    this.store = store;
    this.given = structuredClone({ parley: cfg.parley, ollama: cfg.ollama, forge: cfg.forge });
    this.apply();
  }

  private get chosen(): Chosen { return this.store.meta<Chosen>(KEY) ?? {}; }
  private get flow(): string { return join(this.cfg.dataDir, "workflow.json"); }

  /** Writes into the settings everybody already holds. */
  private apply(): void {
    const { parley: p, ollama: o, comfy: c } = this.chosen, { parley, ollama, forge } = this.given;
    Object.assign(this.cfg.ollama, ollama, o ?? {});
    Object.assign(this.cfg.parley, parley, !p ? {} : !p.url ? { enabled: false } : { enabled: true, token: p.token, ...(this.cfg.page ? fromPage(p.url) : p.url === parley.url ? {} : parleyAt(p.url)) });
    Object.assign(this.cfg.forge, forge, !c ? {} : { mode: "url", comfyUrl: c.url, urlWorkflow: c.workflow ? this.flow : forge.urlWorkflow });
  }

  view(): Connections {
    const { parley, ollama, forge } = this.cfg, c = this.chosen, { parley: p, ollama: o, forge: f } = this.given;
    const byUrl = forge.mode === "url", engine = f.mode === "mock" || (f.mode === "comfy" && engineAt(f.repo));
    return {
      parley: { url: parley.enabled ? parley.url : "", token: parley.enabled && !!parley.token, given: c.parley && p.enabled && (c.parley.url !== p.url) ? p.url : "", suggest: p.url },
      ollama: { url: ollama.url, model: ollama.model, given: c.ollama && o.url && c.ollama.url !== o.url ? o.url : "", suggest: o.url || "http://127.0.0.1:11434" },
      comfy: {
        url: byUrl ? forge.comfyUrl : "", workflow: c.comfy ? c.comfy.workflow : byUrl && forge.urlWorkflow ? forge.urlWorkflow.split("/").pop()! : null,
        given: !c.comfy ? "" : engine ? "the game asset engine" : f.mode === "url" && f.comfyUrl !== c.comfy.url ? f.comfyUrl : "", suggest: f.comfyUrl || "http://127.0.0.1:8188", engine: !byUrl && engine,
      },
    };
  }

  /** Looks whether somebody is there before it changes anything. */
  async change(b: Change): Promise<void> {
    const now = this.chosen;
    if (b.parley !== undefined) {
      if (b.parley === null) delete now.parley;
      else if (!b.parley.url) now.parley = { url: "", token: "" };
      else {
        const url = read(b.parley.url, "Parley", "http://192.168.1.20:8781"), same = url === this.cfg.parley.url;
        // it isn't shown, so saving the same address again without one keeps it
        const token = b.parley.token || (same ? this.cfg.parley.token : "");
        // the browser has looked already: only it can say why it wasn't let in
        if (!this.cfg.page) await findParley(url, token);
        now.parley = { url, token };
      }
    }
    if (b.ollama !== undefined) {
      if (b.ollama === null) delete now.ollama;
      else if (!b.ollama.url) now.ollama = { url: "", model: "" };
      else {
        const url = read(b.ollama.url, "Ollama", "http://192.168.1.20:11434"), items = await findOllama(url), want = b.ollama.model || this.cfg.ollama.model;
        if (b.ollama.model && !items.some((i) => i.id === want)) throw new HttpError(400, `Ollama has no model called "${want}"`);
        now.ollama = { url, model: items.some((i) => i.id === want) ? want : firstOf(items) };
        if (!now.ollama.model) throw new HttpError(502, "Ollama is there, but it has no model that can talk. Get one first, such as: ollama pull qwen3.5:9b");
      }
    }
    if (b.comfy !== undefined) {
      if (b.comfy === null) delete now.comfy;
      else if (!b.comfy.url) now.comfy = { url: "", workflow: now.comfy?.workflow ?? null };
      else {
        const url = read(b.comfy.url, "ComfyUI", "http://192.168.1.20:8188");
        if (!this.cfg.page) await findComfy(url);
        if (b.comfy.workflow) writeFileSync(this.flow, b.comfy.workflow.text);
        now.comfy = { url, workflow: b.comfy.workflow === undefined ? now.comfy?.workflow ?? null : b.comfy.workflow?.name ?? null };
      }
    }
    this.store.meta(KEY, now);
    this.apply();
  }
}

/** Parley lets the sites it's told about in at its own address, so its voices are
 *  asked for there. Its language model has no such list: no page gets through. */
const fromPage = (url: string): Pick<Config["parley"], "url" | "voiceUrl" | "llmUrl"> => ({ url, voiceUrl: `${url}/voice`, llmUrl: "" });

function read(given: string, whose: string, like: string): string {
  try { return address(given.trim(), whose, like); } catch (e) { throw new HttpError(400, (e as Error).message); }
}

async function ask(url: string, path: string, whose: string, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> | null }> {
  let res: Response;
  try { res = await fetch(`${url}${path}`, { headers, signal: AbortSignal.timeout(8000) }); }
  catch {
    const inside = /^(localhost|127\.|\[::1\])/.test(new URL(url).hostname);
    throw new HttpError(502, `Nothing answers at ${url}. Is ${whose} running?${inside ? " If this app runs in a container with a network of its own, that address means the container itself" : ""}`);
  }
  const body = await res.json().catch(() => null) as unknown;
  return { status: res.status, body: body && typeof body === "object" ? body as Record<string, unknown> : null };
}
async function findParley(url: string, token: string): Promise<void> {
  const r = await ask(url, "/api/models", "Parley", token ? { Authorization: `Bearer ${token}` } : {});
  if (r.status === 401) throw new HttpError(502, token ? "Parley doesn't accept that token" : "Parley asks for a token");
  if (r.status !== 200 || !r.body || !("current" in r.body) || !("status" in r.body)) throw new HttpError(502, `Something answers at ${url}, but it isn't Parley${typeof r.body?.error === "string" ? `: ${r.body.error.slice(0, 200)}` : ` (HTTP ${r.status})`}`);
}
async function findOllama(url: string): Promise<NonNullable<ReturnType<typeof modelsIn>>> {
  const r = await ask(url, "/api/tags", "Ollama"), items = modelsIn(r.body);
  if (r.status !== 200 || !items) throw new HttpError(502, `Something answers at ${url}, but it isn't Ollama (HTTP ${r.status})`);
  return items;
}
async function findComfy(url: string): Promise<void> {
  const r = await ask(url, "/system_stats", "ComfyUI");
  if (r.status !== 200 || !Array.isArray(r.body?.devices)) throw new HttpError(502, `Something answers at ${url}, but it isn't ComfyUI (HTTP ${r.status})`);
}
