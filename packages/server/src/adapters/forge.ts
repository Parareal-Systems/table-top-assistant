// The forge: the game asset engine (ComfyUI in Docker) making textures,
// portraits and character meshes.
//
// We drive it the way its own skills do: start from its drop-in preset graphs,
// fill only the SUBJECT and ART DIRECTION slots, and queue them with its
// scripts/run_workflow.py, which knows where every node writes its files.
// Ground textures then go through its make_seamless.py so they tile.
//
// "url" mode has only the address of a ComfyUI, on this machine or another. It
// paints everything on one fast graph, and cuts out and tiles the pictures here.
//
// "mock" mode draws placeholder SVGs instead, so the whole platform can be
// tried without the 45 GB image or a GPU.

import { spawn } from "node:child_process";
import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { cropFigure, cutFigure, makeSeamless, toJpeg } from "../pictures.ts";
import { DEFAULT_GRAPH, paint, type Graph, type Node } from "./comfy.ts";
import { createRng } from "@tta/engine";
import { ROOT } from "../config.ts";

export interface ForgeCfg {
  mode: "comfy" | "url" | "mock";
  repo: string;
  comfyUrl: string;
  python: string;
  start: string[];
  stop: string[];
  startTimeoutSec: number;
  meshWorkflow: string;
  /** Text-to-image graph for dialogue sprites and covers (a fast, distilled one). */
  spriteWorkflow: string;
  /** The same for "url" mode. Empty for the one built in. */
  urlWorkflow: string;
  /** The rembg model that cuts sprites out. */
  cutoutModel: string;
  defaultArtDirection: string;
}

export type ImageKind = "texture" | "portrait" | "creature" | "prop";

/** A transparent figure: the sprite shown in dialogue and on character cards,
 *  and the round head crop for map tokens. */
export interface Figure { sprite: string; token: string }

const PRESETS: Record<ImageKind, string> = {
  texture: "workflows/api/preset_ground_texture.json",
  portrait: "workflows/api/preset_concept_character.json",
  creature: "workflows/api/preset_concept_creature.json",
  prop: "workflows/api/preset_concept_prop.json",
};

/** Built surfaces want the words the ground preset bans on purpose (it bans them
 *  so natural ground doesn't come out as a picture of tiles). */
const BUILT = /\b(flagstone|brick|tile|plank|cobble|masonry|stone blocks?|floor|wall|paving|shingle)/i;

export function run(cmd: string, args: string[], cwd: string, onLine?: (line: string) => void, env: Record<string, string> = {}, timeoutMs = 0): Promise<{ code: number; out: string }> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let timer: NodeJS.Timeout | null = null;
    if (timeoutMs) timer = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    const feed = (b: Buffer) => {
      const s = b.toString();
      out += s;
      if (out.length > 200_000) out = out.slice(-100_000);
      if (onLine) for (const l of s.split(/[\r\n]+/)) if (l.trim()) onLine(l);
    };
    p.stdout.on("data", feed);
    p.stderr.on("data", feed);
    p.on("error", (e) => { if (timer) clearTimeout(timer); fail(e); });
    p.on("close", (code) => { if (timer) clearTimeout(timer); ok({ code: code ?? -1, out }); });
  });
}

export const engineAt = (repo: string): boolean => existsSync(join(repo, "scripts/run_workflow.py"));

export class Forge {
  cfg: ForgeCfg;
  private tmp: string;
  constructor(cfg: ForgeCfg, dataDir: string) {
    this.cfg = cfg;
    this.tmp = join(dataDir, "tmp");
    mkdirSync(this.tmp, { recursive: true });
  }

  get mock(): boolean { return this.cfg.mode === "mock"; }
  /** Only the address is known: no scripts, and no starting or stopping it. */
  get byUrl(): boolean { return this.cfg.mode === "url"; }

  /** Whether painting takes the GPU of the service at this address: only if
   *  ComfyUI and it are on the same machine, wherever that is. */
  async sharesGpuWith(url: string): Promise<boolean> {
    if (this.mock) return false;
    return sameMachine(this.cfg.comfyUrl, url);
  }

  /** What is missing before the forge can run, or null. */
  problem(): string | null {
    if (this.mock) return null;
    if (this.byUrl) return this.cfg.comfyUrl ? null : "no ComfyUI is connected";
    if (!engineAt(this.cfg.repo)) return `the game asset engine is not at ${this.cfg.repo}`;
    return null;
  }

  /** The same, and whether ComfyUI answers if starting it isn't up to us. */
  async missing(): Promise<string | null> {
    const p = this.problem();
    if (p || !this.byUrl) return p;
    return (await this.health()).up ? null : `ComfyUI isn't answering at ${this.cfg.comfyUrl}. Start it there first`;
  }

  async health(): Promise<{ up: boolean; busy?: number; vramFreeGb?: number; error?: string }> {
    if (this.mock) return { up: true };
    if (this.byUrl && !this.cfg.comfyUrl) return { up: false };
    try {
      const st = await (await fetch(`${this.cfg.comfyUrl}/system_stats`, { signal: AbortSignal.timeout(2500) })).json() as { devices?: { vram_free?: number }[] };
      const q = await (await fetch(`${this.cfg.comfyUrl}/queue`, { signal: AbortSignal.timeout(2500) })).json() as { queue_running?: unknown[]; queue_pending?: unknown[] };
      return { up: true, busy: (q.queue_running?.length ?? 0) + (q.queue_pending?.length ?? 0), vramFreeGb: st.devices?.[0]?.vram_free ? st.devices[0].vram_free / 2 ** 30 : undefined };
    } catch (e) {
      return { up: false, error: (e as Error).message };
    }
  }

  async start(progress: (detail: string, frac: number | null) => void): Promise<void> {
    if (this.mock) { progress("Mock forge: nothing to start", 1); return; }
    const p = this.problem();
    if (p) throw new Error(p);
    if ((await this.health()).up) { progress("ComfyUI is already running", 1); return; }
    if (this.byUrl) throw new Error((await this.missing())!);
    progress("Starting the ComfyUI container", null);
    const [cmd, ...args] = this.cfg.start;
    const r = await run(cmd!, args, this.cfg.repo, (l) => progress(l.slice(0, 160), null), {}, 600_000);
    if (r.code !== 0) throw new Error(`could not start ComfyUI: ${r.out.trim().split("\n").slice(-3).join(" ")}`);
    const t0 = Date.now();
    while (Date.now() - t0 < this.cfg.startTimeoutSec * 1000) {
      const h = await this.health();
      if (h.up) { progress("ComfyUI is answering", 1); return; }
      const waited = (Date.now() - t0) / 1000;
      progress(`Waiting for ComfyUI to load its node packs (${Math.round(waited)} s)`, Math.min(0.95, waited / 120));
      await sleep(3000);
    }
    throw new Error(`ComfyUI did not answer within ${this.cfg.startTimeoutSec} s`);
  }

  /** Frees ComfyUI's models, then stops the container (its Hunyuan pipelines
   *  are only released by a restart, per the asset engine's notes). Refuses to
   *  stop while other people's jobs are queued there. */
  async stop(progress: (detail: string) => void): Promise<void> {
    if (this.mock) return;
    const h = await this.health();
    if (!h.up) { progress("ComfyUI is not running"); return; }
    if (h.busy && this.byUrl) { progress("ComfyUI goes on with somebody else's pictures"); return; }
    if (h.busy) throw new Error(`ComfyUI still has ${h.busy} job(s) queued that are not ours; not stopping it`);
    progress("Unloading ComfyUI's models");
    await fetch(`${this.cfg.comfyUrl}/free`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(10000) }).catch(() => undefined);
    if (this.byUrl) return;
    progress("Stopping the ComfyUI container");
    const [cmd, ...args] = this.cfg.stop;
    const r = await run(cmd!, args, this.cfg.repo, undefined, {}, 120_000);
    if (r.code !== 0) throw new Error(`could not stop ComfyUI: ${r.out.trim().split("\n").slice(-2).join(" ")}`);
  }

  /** Runs one image preset. Returns the absolute path of the picture. */
  async image(kind: ImageKind, subject: string, artDirection: string, name: string, onLine: (l: string) => void, outDir: string): Promise<string> {
    if (this.mock) return this.mockImage(kind, subject, name, outDir);
    if (this.byUrl) {
      const art = artDirection || this.cfg.defaultArtDirection;
      if (kind !== "texture") return this.picture(kind === "prop" ? propPrompt(subject, art) : spritePrompt(kind === "creature" ? "creature" : "person", subject, art), { width: 768, height: 1024 }, name, onLine);
      const to = join(outDir, `${name}.jpg`);
      await makeSeamless(await this.picture(groundPrompt(subject, art), GROUND_SIZE, name, onLine), to, 1024);
      return to;
    }
    const graph = JSON.parse(readFileSync(join(this.cfg.repo, PRESETS[kind]), "utf8")) as Record<string, { class_type?: string; inputs: Record<string, unknown>; _meta?: { title?: string } }>;
    const art = (artDirection || this.cfg.defaultArtDirection).replace(/[<>]/g, "");
    const subj = subject.replace(/[<>]/g, "").trim();
    for (const node of Object.values(graph)) {
      if (!node || typeof node !== "object" || !node.class_type) continue;
      const title = node._meta?.title;
      if (title === "Positive" && typeof node.inputs.text === "string") {
        node.inputs.text = node.inputs.text
          .replace(/<<< SUBJECT:[^>]*>>>/, subj)
          .replace(/<<< ART DIRECTION:[^>]*>>>/, art);
      }
      if (title === "Negative" && kind === "texture" && BUILT.test(subj) && typeof node.inputs.text === "string") {
        node.inputs.text = node.inputs.text.replace(/,\s*mosaic, tiles, bricks/, "");
      }
      if (node.class_type === "SaveImage") node.inputs.filename_prefix = `tta/${kind}/${name}`;
      if (node.class_type === "KSampler" && typeof node.inputs.seed === "number") node.inputs.seed = Math.floor(Math.random() * 2 ** 31);
    }
    const file = join(this.tmp, `graph-${name}.json`);
    writeFileSync(file, JSON.stringify(graph));
    const outputs = await this.runWorkflow([file, "--retries", "2"], onLine);
    const png = outputs.find((p) => /\.(png|jpe?g|webp)$/i.test(p));
    if (!png) throw new Error("the workflow wrote no picture");
    if (kind !== "texture") return png;
    // make it tile
    const tiled = join(outDir, `${name}.jpg`);
    const r = await run(this.cfg.python, ["scripts/make_seamless.py", png, "--out", tiled, "--size", "1024", "--check"], this.cfg.repo, onLine, {}, 300_000);
    if (r.code !== 0 || !existsSync(tiled)) {
      onLine("make_seamless.py failed; keeping the untiled picture");
      return png;
    }
    return tiled;
  }

  /** One picture from a full prompt, on the configured fast graph. */
  async picture(prompt: string, size: { width: number; height: number }, name: string, onLine: (l: string) => void): Promise<string> {
    const r = await this.pictures([{ prompt, ...size, name }], onLine);
    return r.get(name)!;
  }

  /** Several pictures in one graph, so the models load once for all of them:
   *  on a card they barely fit, loading takes far longer than painting. */
  async pictures(list: { prompt: string; width: number; height: number; name: string }[], onLine: (l: string) => void, partial = false): Promise<Map<string, string>> {
    const given = this.byUrl ? this.cfg.urlWorkflow && resolve(ROOT, this.cfg.urlWorkflow) : join(this.cfg.repo, this.cfg.spriteWorkflow);
    const src = given ? JSON.parse(readFileSync(given, "utf8")) as Graph : DEFAULT_GRAPH;
    const nodes = Object.entries(src).filter(([, n]) => n && typeof n === "object" && n.class_type);
    const shared = new Set(nodes.filter(([, n]) => /Loader|ModelSampling/.test(n.class_type!)).map(([id]) => id));
    const isPrompt = (n: Node) => n.class_type === "CLIPTextEncode" && /^(positive|prompt)$/i.test(n._meta?.title ?? "");
    if (!nodes.some(([, n]) => isPrompt(n))) throw new Error(`${given} has no CLIPTextEncode node titled "Prompt" or "Positive". Export it from ComfyUI in API format`);
    const graph: Graph = {};
    for (const [id, n] of nodes) if (shared.has(id)) graph[id] = n;
    list.forEach((pic, i) => {
      for (const [id, n] of nodes) {
        if (shared.has(id)) continue;
        const c = structuredClone(n);
        for (const [k, v] of Object.entries(c.inputs)) if (Array.isArray(v) && typeof v[0] === "string" && !shared.has(v[0])) c.inputs[k] = [`${i}x${v[0]}`, v[1]];
        if (isPrompt(c)) c.inputs.text = pic.prompt;
        if (/Empty.*Latent/.test(c.class_type!)) { c.inputs.width = pic.width; c.inputs.height = pic.height; }
        if (c.class_type === "SaveImage") c.inputs.filename_prefix = `tta/picture/${pic.name}`;
        if (c.class_type === "KSampler") c.inputs.seed = Math.floor(Math.random() * 2 ** 31);
        graph[`${i}x${id}`] = c;
      }
    });
    if (this.byUrl) {
      const { files, error } = await paint(this.cfg.comfyUrl, graph, this.tmp, onLine), made = new Map<string, string>();
      list.forEach((pic, i) => { const f = [...files].find(([node]) => node.startsWith(`${i}x`))?.[1]; if (f) made.set(pic.name, f); });
      if (made.size < list.length && (!partial || !made.size)) throw new Error(error ?? "ComfyUI saved no picture");
      return made;
    }
    const file = join(this.tmp, `graph-${list[0]!.name}-${list.length}.json`);
    writeFileSync(file, JSON.stringify(graph));
    const started = Date.now() - 2000;
    const out = new Map<string, string>();
    let written: string[];
    try { written = await this.runWorkflow([file, "--retries", "2"], onLine); } catch (e) {
      // the graph saves each picture as it's done: keep those if the rest ran out of memory
      if (!partial) throw e;
      for (const pic of list) { const f = this.painted(pic.name, started); if (f) out.set(pic.name, f); }
      if (!out.size) throw e;
      onLine(`stopped after ${out.size} of ${list.length}: ${(e as Error).message.slice(-160)}`);
      return out;
    }
    for (const pic of list) {
      const f = written.find((p) => basename(p).startsWith(`${pic.name}_`));
      if (!f) throw new Error(`the workflow wrote no picture for ${pic.name}`);
      out.set(pic.name, f);
    }
    return out;
  }

  /** A character or creature on a transparent background, with its token. */
  async figure(kind: "person" | "creature", subject: string, artDirection: string, name: string, onLine: (l: string) => void, outDir: string): Promise<Figure> {
    if (this.mock) return this.mockFigure(subject, name, outDir);
    const png = await this.picture(spritePrompt(kind, subject, artDirection || this.cfg.defaultArtDirection), { width: 768, height: 1024 }, name, onLine);
    return this.cutout(png, name, onLine, outDir, kind === "creature");
  }

  /** The wide picture on the start page. */
  async cover(subject: string, artDirection: string, name: string, onLine: (l: string) => void, outDir: string): Promise<string> {
    if (this.mock) return this.mockCover(subject, name, outDir);
    const png = await this.picture(coverPrompt(subject, artDirection || this.cfg.defaultArtDirection), COVER_SIZE, name, onLine), to = join(outDir, `${name}.jpg`);
    await this.toJpeg(png, to);
    return to;
  }

  /** Any picture as a JPEG of at most 1600 pixels a side. */
  toJpeg(from: string, to: string): Promise<void> { return toJpeg(from, to); }

  /** A figure without its backdrop. One that's see-through already is only
   *  cropped. The rest are cut out by the asset engine's rembg, or here when
   *  it's not around, which takes a plain backdrop. */
  async cutout(png: string, name: string, onLine: (l: string) => void, outDir: string, creature = false): Promise<Figure> {
    const sprite = join(outDir, `${name}.sprite.webp`), token = join(outDir, `${name}.token.webp`);
    if (await cropFigure(png, sprite, token, creature)) return { sprite, token };
    if (this.byUrl || this.problem()) {
      if (await cutFigure(png, sprite, token, creature)) return { sprite, token };
      throw new Error("it needs a plain or a see-through background");
    }
    const args = [join(ROOT, "scripts/cutout.py"), png, "--engine", this.cfg.repo, "--sprite", sprite, "--token", token, "--model", this.cfg.cutoutModel];
    const r = await run(this.cfg.python, creature ? [...args, "--creature"] : args, this.cfg.repo, onLine, {}, 600_000);
    if (r.code !== 0 || !existsSync(sprite)) throw new Error(`the cut-out failed: ${r.out.trim().split("\n").slice(-2).join(" ")}`);
    return { sprite, token };
  }

  /** Image to mesh with the configured graph (TRELLIS by default). */
  async mesh(image: string, name: string, onLine: (l: string) => void, outDir: string, faces?: number): Promise<string> {
    if (this.mock || this.byUrl) throw new Error("3D meshes need the asset engine itself; set forge.mode to \"comfy\"");
    const graph = JSON.parse(readFileSync(join(this.cfg.repo, this.cfg.meshWorkflow), "utf8")) as Record<string, { class_type?: string; inputs: Record<string, unknown> }>;
    for (const node of Object.values(graph)) {
      if (!node || typeof node !== "object" || !node.class_type) continue;
      if (/Save 3D Mesh/.test(node.class_type)) node.inputs.save_path = `mesh/tta/${name}_%Y-%m-%d-%H-%M-%S.glb`;
      if (faces && /Decimate/.test(node.class_type) && typeof node.inputs.target === "number") node.inputs.target = faces;
    }
    const file = join(this.tmp, `graph-${name}.json`);
    writeFileSync(file, JSON.stringify(graph));
    const outputs = await this.runWorkflow([file, "--image", image, "--retries", "2"], onLine);
    const glb = outputs.find((p) => /\.glb$/i.test(p));
    if (!glb) throw new Error("the workflow wrote no mesh");
    const dest = join(outDir, `${name}.glb`);
    copyFileSync(glb, dest);
    return dest;
  }

  /** The newest picture of that name in the engine's output folder. */
  painted(name: string, since = 0): string | undefined {
    const dir = join(this.cfg.repo, "output/tta/picture");
    if (!existsSync(dir)) return undefined;
    return readdirSync(dir).filter((f) => f.startsWith(`${name}_`) && f.endsWith(".png")).map((f) => ({ f: join(dir, f), at: statSync(join(dir, f)).mtimeMs })).filter((x) => x.at >= since).sort((a, b) => b.at - a.at)[0]?.f;
  }

  private async runWorkflow(args: string[], onLine: (l: string) => void): Promise<string[]> {
    const outputs: string[] = [];
    const r = await run(this.cfg.python, ["scripts/run_workflow.py", ...args], this.cfg.repo, (l) => {
      const m = /^\s*(output\/\S+?\.(?:png|jpe?g|webp|glb|obj|ply|fbx))\b/i.exec(l);
      if (m) outputs.push(resolve(this.cfg.repo, m[1]!));
      onLine(l);
    }, { COMFY_URL: this.cfg.comfyUrl }, 30 * 60_000);
    if (r.code !== 0) throw new Error(`run_workflow.py failed: ${r.out.trim().split("\n").slice(-4).join(" | ")}`);
    return outputs.filter((p) => existsSync(p));
  }

  // ---------------------------------------------------------------- mock art

  private mockFigure(subject: string, name: string, outDir: string): Figure {
    const h = createRng(`${name}/${subject}`).int(0, 359);
    const initials = subject.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).slice(0, 2).map((w) => w[0]).join("") || "?";
    const body = `<ellipse cx="276" cy="200" rx="92" ry="110" fill="hsl(${h},24%,66%)"/><path d="M90 736 C 100 380, 452 380, 462 736 Z" fill="hsl(${h},32%,42%)"/><text x="276" y="226" font-family="Georgia,serif" font-size="84" text-anchor="middle" fill="hsl(${h},40%,18%)">${escapeXml(initials)}</text>`;
    const sprite = join(outDir, `${name}.sprite.svg`), token = join(outDir, `${name}.token.svg`);
    writeFileSync(sprite, `<svg xmlns="http://www.w3.org/2000/svg" width="552" height="736" viewBox="0 0 552 736">${body}</svg>`);
    writeFileSync(token, `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="96 50 360 360">${body}</svg>`);
    return { sprite, token };
  }

  private mockCover(subject: string, name: string, outDir: string): string {
    const rng = createRng(`${name}/${subject}`), h = rng.int(0, 359), file = join(outDir, `${name}.svg`);
    const ridge = (y: number, l: number) => `<path d="M0 672 V${y} ${Array.from({ length: 9 }, (_, i) => `L${(i + 1) * 132} ${y + rng.int(-70, 70)}`).join(" ")} V672 Z" fill="hsl(${h},26%,${l}%)"/>`;
    writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" width="1184" height="672" viewBox="0 0 1184 672"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${(h + 30) % 360},32%,24%)"/><stop offset="1" stop-color="hsl(${h},40%,56%)"/></linearGradient></defs><rect width="1184" height="672" fill="url(#g)"/><circle cx="${rng.int(180, 1000)}" cy="150" r="46" fill="hsl(${(h + 40) % 360},60%,82%)"/>${ridge(330, 34)}${ridge(430, 22)}${ridge(540, 12)}</svg>`);
    return file;
  }

  private mockImage(kind: ImageKind, subject: string, name: string, outDir: string): string {
    const rng = createRng(`${name}/${subject}`);
    const file = join(outDir, `${name}.svg`);
    if (kind === "texture") {
      const hue = colourFor(subject, rng);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${(0.02 + rng.next() * 0.06).toFixed(3)}" numOctaves="4" seed="${rng.int(1, 999)}" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="table" tableValues="0 0.55"/></feComponentTransfer></filter>
<rect width="512" height="512" fill="${hue}"/><rect width="512" height="512" filter="url(#n)" style="mix-blend-mode:multiply"/></svg>`;
      writeFileSync(file, svg);
      return file;
    }
    const initials = subject.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).slice(0, 2).map((w) => w[0]).join("") || "?";
    const h = rng.int(0, 359);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="552" height="736" viewBox="0 0 552 736">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h},35%,32%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360},30%,12%)"/></linearGradient></defs>
<rect width="552" height="736" fill="url(#g)"/>
<ellipse cx="276" cy="250" rx="92" ry="110" fill="hsl(${h},20%,70%)" opacity=".85"/>
<path d="M120 736 C 130 470, 422 470, 432 736 Z" fill="hsl(${h},25%,55%)" opacity=".85"/>
<text x="276" y="275" font-family="Georgia,serif" font-size="96" text-anchor="middle" fill="hsl(${h},40%,18%)">${escapeXml(initials)}</text>
<text x="276" y="700" font-family="Georgia,serif" font-size="22" text-anchor="middle" fill="#ddd" opacity=".7">placeholder portrait (mock forge)</text></svg>`;
    writeFileSync(file, svg);
    return file;
  }
}

export const COVER_SIZE = { width: 1184, height: 672 };
export const coverPrompt = (subject: string, artDirection: string): string => `${subject.trim().replace(/[.\s]+$/, "")}. ${artDirection}. Wide cinematic establishing shot, atmospheric depth, no text, no border.`;

export const GROUND_SIZE = { width: 896, height: 896 };
export const groundPrompt = (subject: string, artDirection: string): string => `A seamless tileable ground texture of ${subject}, seen from directly overhead looking straight down. Fine even detail spread uniformly across the whole frame, the same density everywhere, no focal point, like a close crop of a much larger surface. Flat shadowless overcast light, painted game texture, crisp small-scale detail. ${artDirection.split(",").slice(0, 2).join(",")}. No horizon, no objects, no people, no text, no border, no vignette.`;
const propPrompt = (subject: string, artDirection: string): string => `${subject.trim().replace(/[.\s]+$/, "")}. One single object, all of it in frame with clear space around it. ${artDirection}. Plain flat light grey studio background, no cast shadow, no border, no text.`;

/** A prompt whose picture cuts out cleanly: one figure, all of it in frame,
 *  on a flat backdrop. */
export function spritePrompt(kind: "person" | "creature", subject: string, artDirection: string): string {
  const s = subject.trim().replace(/[.\s]+$/, "");
  const framing = kind === "person"
    ? "Waist-up character portrait of one single figure, body turned slightly, face and both eyes clearly visible and looking at the viewer, the whole head in frame with clear space above it, arms and hands visible"
    : "One single creature, its full body in frame from head to feet with clear space on every side, dynamic three-quarter view";
  return `${s}. ${framing}. ${artDirection}. Plain flat light grey studio background with nothing else in it, soft even lighting, crisp clean silhouette edges, no cast shadow, no border, no text.`;
}

function colourFor(subject: string, rng: ReturnType<typeof createRng>): string {
  const s = subject.toLowerCase();
  const table: [RegExp, string][] = [
    [/lava|magma/, "#b8461d"], [/snow|ice|frost/, "#dfe7ee"], [/sand|desert|dune/, "#c9b07a"], [/water|sea|lake|river/, "#3b6f93"],
    [/grass|meadow|moss/, "#5e8a3c"], [/forest|leaf|leaves|canopy/, "#365d2c"], [/wood|plank/, "#8a5f3a"], [/swamp|mud|bog/, "#4d5a3a"],
    [/ash|waste|rubble|concrete/, "#6c655d"], [/dirt|road|earth|soil/, "#8f7a58"], [/rock|stone|wall|cave|flag/, "#6f6a62"],
  ];
  for (const [re, c] of table) if (re.test(s)) return c;
  return `hsl(${rng.int(0, 359)},25%,45%)`;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export { basename };

/** Which machine an address is on: "here" for loopback, Docker's name for the
 *  host, one of this machine's own addresses or one given in TTA_HOST_IP (a
 *  container can't see the host's); otherwise the addresses its name has. */
export async function machineOf(url: string, extra = process.env.TTA_HOST_IP ?? ""): Promise<Set<string> | null> {
  let host: string;
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, ""); } catch { return null; }
  if (!host) return null;
  if (/^(localhost|host\.docker\.internal)$/i.test(host)) return new Set(["here"]);
  const mine = new Set([...Object.values(networkInterfaces()).flat().map((a) => a?.address), ...extra.split(",").map((s) => s.trim())].filter(Boolean));
  try {
    const all = (await lookup(host, { all: true })).map((a) => a.address);
    return all.some((a) => /^(127\.|::1$|::ffff:127\.)/.test(a) || mine.has(a)) ? new Set(["here"]) : new Set(all);
  } catch { return null; }
}

/** Whether two services are on one machine, and so share its GPU. Not knowing
 *  counts as yes: making room needlessly is slower, not making it breaks. */
export async function sameMachine(a: string, b: string, extra?: string): Promise<boolean> {
  const [x, y] = await Promise.all([machineOf(a, extra), machineOf(b, extra)]);
  return !x || !y || [...x].some((m) => y.has(m));
}
