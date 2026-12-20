// Paints a list of pictures in one sitting: borrows the GPU from Parley, starts
// the asset engine, paints in batches, cuts out or tiles each picture, and puts
// everything back the way it was.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { COVER_SIZE, Forge, GROUND_SIZE, coverPrompt, groundPrompt, spritePrompt } from "../adapters/forge.ts";
import { Ollama } from "../adapters/ollama.ts";
import { Parley } from "../adapters/parley.ts";
import { ROOT, type Config } from "../config.ts";
import { makeSeamless } from "../pictures.ts";
import { Resources } from "../resources.ts";
import { Store } from "../db.ts";

export type Say = (line: string) => void;
/** One picture. `out` files are written without an ending; the finisher adds it. */
export type PaintJob =
  | { id: string; kind: "figure"; creature: boolean; subject: string; sprite: string; token: string }
  | { id: string; kind: "cover"; subject: string; out: string }
  | { id: string; kind: "texture"; subject: string; out: string };

export function painter(cfg: Config) {
  const work = mkdtempSync(join(process.env.TTA_TMP ?? tmpdir(), "tta-art-"));
  return { work, forge: new Forge(cfg.forge, work) };
}

function promptOf(j: PaintJob, art: string): { prompt: string; width: number; height: number } {
  if (j.kind === "figure") return { prompt: spritePrompt(j.creature ? "creature" : "person", j.subject, art), width: 768, height: 1024 };
  if (j.kind === "cover") return { prompt: coverPrompt(j.subject, art), ...COVER_SIZE };
  return { prompt: groundPrompt(j.subject, art), ...GROUND_SIZE };
}

/** Turns a raw picture (painted, or the author's own) into the files the game uses. */
export async function finishPicture(cfg: Config, forge: Forge, work: string, j: PaintJob, png: string, say: Say): Promise<void> {
  if (j.kind === "figure") {
    const fig = await forge.cutout(png, j.id.replace(/[^\w-]/g, "-"), (l) => say(`    ${l}`), work, j.creature);
    for (const [from, to] of [[fig.sprite, j.sprite], [fig.token, j.token]] as const) { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, `${to}.webp`); }
    return;
  }
  mkdirSync(dirname(j.out), { recursive: true });
  const to = `${j.out}.jpg`;
  if (j.kind === "cover") return forge.toJpeg(png, to);
  await makeSeamless(png, to);
}

/** The Ollama to make room: the one in the settings, or the one picked in the app where that keeps its worlds here.
 *  Any other is somebody else's, so it's only mentioned. */
export async function ollamaFor(cfg: Config, say: Say): Promise<Ollama> {
  const file = join(cfg.dataDir, "tta.sqlite");
  if (!cfg.ollama.url && existsSync(file)) {
    try { const o = new Store(file).meta<{ ollama?: Config["ollama"] }>("connections")?.ollama; if (o?.url) return new Ollama({ ...o }); } catch { /* not readable from here */ }
  }
  const mine = new Ollama({ ...cfg.ollama });
  if (mine.cfg.url) { await mine.status(); return mine; } // finds a model if none is named
  const there = await new Ollama({ url: "http://127.0.0.1:11434", model: "" }).loaded().catch(() => []);
  if (there.length) say(`note: Ollama has ${there.map((m) => `${m.id} (${m.gb.toFixed(1)} GB)`).join(", ")} on the GPU, which leaves less for painting. With TTA_OLLAMA_URL and TTA_OLLAMA_MODEL set, its model is unloaded first`);
  return mine;
}

export interface PaintOptions { artDirection: (j: PaintJob) => string; say: Say; reason: string; /** Keep each raw picture here, so a bad cut can be redone without repainting. */ raw?: (j: PaintJob) => string; keepForge?: boolean; prefix?: string; done?: (j: PaintJob) => void }

/** Returns the ids that failed. */
export async function paintAll(cfg: Config, jobs: PaintJob[], o: PaintOptions): Promise<string[]> {
  if (!jobs.length) return [];
  const { say } = o, { work, forge } = painter(cfg);
  const parley = new Parley(cfg.parley), res = new Resources(cfg, parley, forge, {}, () => undefined, await ollamaFor(cfg, say));
  const name = (j: PaintJob) => `${o.prefix ?? ""}${j.id}`.replace(/[^\w-]/g, "-");
  const failed: string[] = [], done = new Set<string>();
  const finish = async (j: PaintJob, png: string) => {
    done.add(j.id);
    try {
      if (o.raw) { const f = o.raw(j); mkdirSync(dirname(f), { recursive: true }); copyFileSync(png, f); }
      await finishPicture(cfg, forge, work, j, png, say);
      o.done?.(j);
      say(`${done.size}/${jobs.length} ${j.id}`);
    } catch (e) { failed.push(j.id); say(`${j.id} FAILED: ${(e as Error).message}`); }
  };
  let last = "";
  res.onChange((s) => {
    const step = s.transition?.steps.find((x) => x.state === "running"), line = step ? `${step.label}${step.detail ? `: ${step.detail}` : ""}` : "";
    if (line && line !== last) say(line);
    last = line;
  });
  await res.init();
  res.state.mode = "table"; // a hold left by an earlier run would skip the switch, and with it the voices
  // Stopped halfway: still give the GPU and the voices back.
  const stop = (sig: string) => { say(`${sig}: giving the GPU back`); void res.switchTo("table", "stopped early").finally(() => process.exit(1)); };
  const onInt = () => stop("SIGINT"), onTerm = () => stop("SIGTERM");
  process.once("SIGINT", onInt); process.once("SIGTERM", onTerm);
  try {
    await res.switchTo("forge", o.reason);
    if (res.state.error) throw new Error(res.state.error);
    const queue = [...jobs].sort((a, b) => promptOf(a, "").width - promptOf(b, "").width); // same size together: less memory churn
    let empty = 0;
    while (queue.length && empty < 3) {
      const batch = queue.splice(0, 25), t0 = Date.now();
      let pics = new Map<string, string>();
      try { pics = await forge.pictures(batch.map((j) => ({ name: name(j), ...promptOf(j, o.artDirection(j)) })), (l) => { if (l.startsWith("stopped")) say(l); }, true); } catch (e) { say(`batch FAILED: ${(e as Error).message}`); }
      say(`painted ${pics.size} of ${batch.length} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      empty = pics.size ? 0 : empty + 1;
      for (const j of batch) { const png = pics.get(name(j)); if (png) await finish(j, png); else queue.push(j); }
    }
    failed.push(...queue.map((j) => j.id));
  } finally {
    if (!o.keepForge) { await res.switchTo("table", "the paintings are done"); say(res.state.error ?? "the voices have the GPU again"); }
    process.off("SIGINT", onInt); process.off("SIGTERM", onTerm);
    res.stop();
    parley.close();
  }
  return failed;
}
