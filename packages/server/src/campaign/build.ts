// Builds a campaign folder into one .campaign file: checks it, finds or paints
// every picture, and packs. Pictures are kept in <folder>/.build, so a second
// build only does what changed. Finished ones in <folder>/art/finished go in as
// they are.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { TERRAIN, type MapDoc } from "@tta/engine";
import type { Config } from "../config.ts";
import { checkCampaign } from "./check.ts";
import { Mistake, readFolder, type Folder } from "./folder.ts";
import { ENDS, Library, PACKAGE_EXT, hash, packCampaign, painted, writeSafely, type Campaign } from "./library.ts";
import { finishPicture, paintAll, painter, type PaintJob, type Say } from "./paint.ts";

export interface BuildOptions { say: Say; /** paint with the asset engine, draw placeholders, or leave gaps */ art: "paint" | "placeholders" | "skip"; redo?: string[]; keepForge?: boolean; out?: string }
export interface BuildResult { file: string; bytes: number; key: string; title: string; warnings: string[]; pictures: { key: string; source: "yours" | "finished" | "native" | "painted" | "kept" | "placeholder" | "missing"; from?: string }[]; failed: string[] }

const IMAGE = [".png", ".webp", ".jpg", ".jpeg"];

/** Reads and checks a folder without building anything. */
export function checkFolder(dir: string): { folder: Folder; warnings: string[]; maps: Map<string, MapDoc> } {
  const folder = readFolder(dir), r = checkCampaign(folder.data, folder.ruleset);
  if (r.errors.length) throw new Mistake(r.errors);
  return { folder, warnings: r.warnings, maps: r.maps };
}

export async function buildFolder(cfg: Config, dir: string, o: BuildOptions): Promise<BuildResult> {
  const { say } = o, { folder, warnings, maps } = checkFolder(dir), key = folder.data.key;
  const cache = join(dir, ".build"), art = join(cache, "art"), finished = join(dir, "art/finished"), ledgerFile = join(cache, "pictures.json");
  /** What each finished picture was made from. A change there means making it again. */
  let ledger: Record<string, string> = {};
  try { ledger = JSON.parse(readFileSync(ledgerFile, "utf8")) as Record<string, string>; } catch { /* first build */ }
  const remember = (id: string, from: string) => { ledger[id] = from; writeFileSync(ledgerFile, JSON.stringify(ledger, null, 1)); };
  const find = (root: string, stem: string, ends = ENDS) => ends.map((e) => join(root, stem + e)).find((f) => existsSync(f));
  const made = (stem: string) => find(art, stem);
  const clear = (stem: string) => { for (const e of ENDS) rmSync(join(art, stem + e), { force: true }); };
  const put = (stem: string, ext: string, data: Buffer) => { clear(stem); mkdirSync(dirname(join(art, stem)), { recursive: true }); writeFileSync(join(art, stem + ext), data); };
  const own = (stem: string) => find(join(dir, "art"), stem, IMAGE);
  /** Finished pictures, when all of them are there. */
  const ready = (stems: string[]) => { const f = stems.map((s) => find(finished, s)); return f.every(Boolean) ? f as string[] : undefined; };

  // other campaigns to borrow from: the one whose look this is first, then the rest. Never an older build of itself.
  const library = new Library(cfg.bundlesDir), others = library.all().filter((c) => c.key !== key);
  const look = folder.look && folder.look !== key ? others.find((c) => c.key === folder.look) : library.look(folder.base, key);
  if (folder.look && folder.look !== key && !look) throw new Mistake([`campaign: "look" names "${folder.look}", and there is no such bundle. ${others.length ? `There are: ${others.map((c) => c.key).join(", ")}` : "There are none yet"}`]);
  const lenders = look ? [look, ...others.filter((c) => c !== look)] : others;
  const direction = folder.artDirection || look?.art.artDirection || cfg.forge.defaultArtDirection, ground = folder.groundArt || (folder.artDirection ? "" : look?.art.ground ?? "");
  const style = (j: PaintJob) => (j.kind === "texture" && ground) || direction;

  const { work, forge } = painter(cfg);
  const pictures: BuildResult["pictures"] = [], jobs: { job: PaintJob; from: string; stems: string[] }[] = [], used = new Map<string, string | undefined>(); // where each is, if not among the made ones
  const failed: string[] = [];
  const want = async (id: string, stems: string[], job: PaintJob, src: { from?: string; own?: string; native: string[] }) => {
    for (const s of stems) used.set(s, undefined);
    const redo = o.redo?.includes(id) || o.redo?.includes("all");
    const fresh = (from: string) => !redo && ledger[id] === from && stems.every((s) => made(s));
    // 1. the author's: named in the file, or lying in art/ under the right name
    let file = src.own ?? (job.kind === "figure" && !ready(stems) ? find(finished, stems[0]!, IMAGE) : undefined);
    if (src.from && !src.from.startsWith("native:")) {
      file = /^https:\/\//.test(src.from) ? await download(src.from, join(cache, "downloads"), say) : join(dir, src.from);
      if (!existsSync(file)) { failed.push(id); pictures.push({ key: id, source: "missing", from: src.from }); say(`${id}: there is no picture at ${src.from}`); return; }
    }
    if (file) {
      const from = `yours ${hash(readFileSync(file))}`;
      if (!fresh(from)) {
        stems.forEach((s) => { clear(s); mkdirSync(dirname(join(art, s)), { recursive: true }); });
        try { await finishPicture(cfg, forge, work, job, file, say); remember(id, from); } catch (e) { failed.push(id); pictures.push({ key: id, source: "missing", from: file }); say(`${id}: ${(e as Error).message}`); return; }
      }
      pictures.push({ key: id, source: "yours", from: src.from ?? basename(file) });
      return;
    }
    // 2. finished already. Painting it again is something you have to ask for
    const done = src.from ? undefined : ready(stems);
    if (done && !(redo && o.art === "paint")) { stems.forEach((s, i) => used.set(s, done[i])); pictures.push({ key: id, source: "finished" }); return; }
    // 3. from another campaign
    const named = src.from?.slice("native:".length);
    for (const n of named ? [named] : done ? [] : src.native) {
      const found = borrow(lenders, n, stems.map((s) => s.split("/")[0]!));
      if (!found) continue;
      const from = `native ${found.from}/${n.split("/").at(-1)} ${found.art.map((p) => hash(p.data)).join(" ")}`;
      if (!fresh(from)) { stems.forEach((s, i) => put(s, found.art[i]!.ext, found.art[i]!.data)); remember(id, from); }
      pictures.push({ key: id, source: "native", from: `${found.from}/${n.split("/").at(-1)}` });
      return;
    }
    if (named) { failed.push(id); pictures.push({ key: id, source: "missing", from: src.from }); say(`${id}: no other campaign here has a picture called ${named}`); return; }
    // 4. paint it
    const from = `painted ${hash(JSON.stringify([job.subject, style(job)]))}`;
    if (fresh(from)) { pictures.push({ key: id, source: "kept" }); return; }
    if (o.art === "skip") { pictures.push({ key: id, source: stems.every((s) => made(s)) ? "kept" : "missing" }); return; }
    jobs.push({ job, from, stems });
  };

  for (const p of folder.pictures) {
    await want(p.key, [`sprites/${p.key}`, `tokens/${p.key}`], { id: p.key, kind: "figure", creature: p.kind === "creature", subject: p.subject, sprite: join(art, "sprites", p.key), token: join(art, "tokens", p.key) }, { from: p.from, own: own(p.key), native: p.native });
  }
  const walked = new Set([...maps.values()].flatMap((m) => [...new Set(m.cells)])), textures: Record<string, string> = {};
  for (const t of TERRAIN) {
    if (t.code === 0 || !(walked.has(t.code) || folder.textures[t.key] || ready([`textures/${t.key}`]))) continue;
    const subject = textures[t.key] = folder.textures[t.key] ?? look?.art.textures[t.key] ?? t.texturePrompt ?? t.name;
    await want(`texture-${t.key}`, [`textures/${t.key}`], { id: `texture-${t.key}`, kind: "texture", subject, out: join(art, "textures", t.key) }, { own: own(`textures/${t.key}`), native: folder.textures[t.key] ? [] : [t.key] });
  }
  await want("cover", ["cover"], { id: "cover", kind: "cover", subject: folder.cover.subject, out: join(art, "cover") }, { from: folder.cover.from, own: own("cover"), native: [] });

  if (jobs.length && o.art === "placeholders") {
    const mock = painter({ ...cfg, forge: { ...cfg.forge, mode: "mock" } }).forge;
    for (const { job, stems } of jobs) {
      for (const s of stems) mkdirSync(dirname(join(art, s)), { recursive: true });
      if (job.kind === "figure") {
        const f = await mock.figure(job.creature ? "creature" : "person", job.subject, direction, job.id, () => undefined, work);
        copyFileSync(f.sprite, job.sprite + extname(f.sprite)); copyFileSync(f.token, job.token + extname(f.token));
      } else { const f = job.kind === "cover" ? await mock.cover(job.subject, direction, job.id, () => undefined, work) : await mock.image("texture", job.subject, style(job), job.id, () => undefined, work); copyFileSync(f, job.out + extname(f)); }
      delete ledger[job.id]; // so a real build paints it
      pictures.push({ key: job.id, source: "placeholder" });
    }
    writeFileSync(ledgerFile, JSON.stringify(ledger, null, 1));
  } else if (jobs.length) {
    const missing = await forge.missing();
    if (missing) throw new Mistake([`${jobs.length === 1 ? "One picture has" : `${jobs.length} pictures have`} to be painted (${jobs.map((j) => j.job.id).join(", ")}), but ${missing}. Or put your own into art/, or build with --placeholders or --no-paint for now`]);
    say(`${jobs.length} picture${jobs.length === 1 ? "" : "s"} to paint: ${jobs.map((j) => j.job.id).join(", ")}`);
    const all = new Map(jobs.map((j) => [j.job.id, j]));
    const bad = await paintAll(cfg, jobs.map((j) => j.job), {
      artDirection: style, say, reason: `painting ${folder.data.title}`, keepForge: o.keepForge, prefix: `${key}-`, raw: (j) => join(cache, "raw", `${j.id}.png`),
      done: (j) => { // an old placeholder may be lying next to the new picture
        const { stems, from } = all.get(j.id)!, old = ready(stems);
        for (const s of stems) rmSync(join(art, `${s}.svg`), { force: true });
        remember(j.id, from);
        // painted again on request: the new one takes the finished one's place
        if (old) stems.forEach((s, i) => { const f = made(s)!; rmSync(old[i]!); copyFileSync(f, join(finished, s + extname(f))); });
      },
    });
    for (const { stems } of jobs) ready(stems)?.forEach((f, i) => used.set(stems[i]!, f));
    failed.push(...bad);
    for (const { job } of jobs) pictures.push({ key: job.id, source: bad.includes(job.id) ? "missing" : "painted" });
  }

  const files = [...used].flatMap(([s, at]) => { const f = at ?? made(s); return f ? [{ name: `art/${s}${extname(f)}`, data: readFileSync(f) }] : []; });
  const zip = packCampaign({
    data: folder.data, ...(folder.ownRules ? { ruleset: folder.ruleset } : {}),
    art: { key, artDirection: direction, ...(ground ? { ground } : {}), cover: folder.cover.subject, figures: folder.pictures.map((p) => ({ key: p.key, kind: p.kind, subject: p.subject })), textures },
  }, files);
  const out = o.out ?? join(cfg.bundlesDir, `${key}${PACKAGE_EXT}`);
  mkdirSync(join(out, ".."), { recursive: true });
  writeSafely(out, zip);
  return { file: out, bytes: zip.length, key, title: folder.data.title, warnings, pictures, failed };
}

/** "tamsin", or "drowned-bell/tamsin" to say whose. All kinds (sprite, token) come from the same campaign. */
function borrow(from: Campaign[], name: string, kinds: string[]): { from: string; art: { data: Buffer; ext: string }[] } | undefined {
  const [whose, key] = name.includes("/") ? name.split("/") as [string, string] : [undefined, name];
  for (const c of from) {
    if (whose && c.key !== whose) continue;
    const art = kinds.map((k) => painted(c, k === "cover" ? k : `${k}/${key}`));
    if (art.every((p) => p !== undefined)) return { from: c.key, art };
  }
  return undefined;
}

async function download(url: string, dir: string, say: Say): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const stem = join(dir, hash(url)), have = IMAGE.map((e) => stem + e).find((f) => existsSync(f));
  if (have) return have;
  say(`fetching ${url}`);
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { "User-Agent": "table-top-assistant" } });
    if (!r.ok) throw new Error(`the site answered ${r.status}`);
    const ext = { "image/png": ".png", "image/webp": ".webp", "image/jpeg": ".jpg" }[(r.headers.get("content-type") ?? "").split(";")[0]!];
    if (!ext) throw new Error("that isn't a PNG, JPEG or WebP picture");
    const data = Buffer.from(await r.arrayBuffer());
    if (data.length > 40 << 20) throw new Error("the picture is too large");
    writeFileSync(stem + ext, data);
    return stem + ext;
  } catch (e) { say(`couldn't fetch it: ${(e as Error).message}`); return `${stem}.none`; }
}
