// The campaign bundles in content/bundles, each with its saves beside it. They
// are all this app has to play and to build with: the stories, and the ground,
// creatures, rules and starter worlds that the workshop offers. Put a bundle in
// the folder and what it holds is on offer.
//
//   salt-road.campaign                       the bundle (a zip)
//   salt-road.2026-12-15-the-mill.save.json  a save, resumed with it

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_RULESETS, readRulesetFile, type Ruleset } from "@tta/engine";
import { checkCampaign } from "./check.ts";
import type { CampaignArt, CampaignData } from "./types.ts";
import { readZip, writeZip } from "./zip.ts";

export const PACKAGE_FORMAT = "tta-campaign";
export const PACKAGE_EXT = ".campaign";
export const SAVE_EXT = ".save.json";
const PICTURE = /^art\/(cover\.(jpg|webp|svg)|(sprites|tokens|textures)\/[a-z0-9][a-z0-9-]{0,80}\.(webp|jpg|png|svg))$/;
export const KEY = /^[a-z0-9][a-z0-9-]{1,60}$/;

/** campaign.json inside a package. */
export interface PackageFile {
  format: typeof PACKAGE_FORMAT;
  formatVersion: 1;
  built: string;
  data: CampaignData;
  art: CampaignArt;
  /** Only when the campaign adds to or changes one of the base rule sets. */
  ruleset?: Ruleset;
}

export interface Campaign {
  key: string;
  data: CampaignData;
  art: CampaignArt;
  ruleset?: Ruleset;
  /** The base rule set it plays by, or built its own on. */
  base: string;
  /** Changes whenever the content does. */
  version: string;
  /** A picture by its name in the package, without the ending: "sprites/tamsin". */
  picture: (name: string) => { data: Buffer; ext: string } | undefined;
}

export interface CampaignSummary {
  key: string; title: string; tagline: string; blurb: string; genre: string; length: string; version: string; cover: string | null;
  /** The name of the rules it plays by, and what else there is to build with. */
  rules: string; has: { scenes: number; maps: number; people: number; creatures: number; ground: number };
  /** It came with the app. The others are somebody's own, and show up among the worlds. */
  sample: boolean;
  problem?: string;
  saves: SaveSummary[];
}
export interface SaveSummary { key: string; file: string; label: string; saved: string; scene: string; heroes: string[]; mode: string; sameVersion: boolean }

/** The bundles that come along (.gitignore names them too). Any other is the user's own. */
const SAMPLES = ["candle-ferry", "drowned-bell", "lantern-road", "silent-relay"];
export const ENDS = [".webp", ".jpg", ".png", ".svg"];

export class Library {
  dir: string;
  private cache = new Map<string, { at: number; size: number; campaign: Campaign }>();
  constructor(dir: string) { this.dir = dir; mkdirSync(dir, { recursive: true }); }

  file(key: string): string { return join(this.dir, `${key}${PACKAGE_EXT}`); }

  get(key: string): Campaign | undefined {
    if (!KEY.test(key)) return undefined;
    const f = this.file(key);
    if (!existsSync(f)) return undefined;
    const st = statSync(f), hit = this.cache.get(key);
    if (hit && hit.at === st.mtimeMs && hit.size === st.size) return hit.campaign;
    const campaign = openPackage(readFileSync(f));
    if (campaign.key !== key) throw new Error(`${key}${PACKAGE_EXT} holds a campaign called "${campaign.key}": rename the file to match`);
    this.cache.set(key, { at: st.mtimeMs, size: st.size, campaign });
    return campaign;
  }

  keys(): string[] { return readdirSync(this.dir).filter((f) => f.endsWith(PACKAGE_EXT)).map((f) => f.slice(0, -PACKAGE_EXT.length)).filter((k) => KEY.test(k)).sort(); }

  /** Every campaign here that opens. */
  all(): Campaign[] { return this.keys().flatMap((k) => { try { return [this.get(k)!]; } catch { return []; } }); }

  list(): CampaignSummary[] {
    return this.keys().map((key): CampaignSummary => {
      try {
        const c = this.get(key)!, d = c.data, drawn = c.art.figures.filter((f) => c.picture(`sprites/${f.key}`));
        return {
          key, sample: SAMPLES.includes(key), title: d.title, tagline: d.tagline, blurb: d.blurb, genre: d.genre, length: d.length, version: c.version, cover: c.picture("cover") ? `/api/campaigns/${key}/cover?v=${c.version}` : null,
          rules: c.ruleset?.name ?? BUILTIN_RULESETS.find((r) => r.id === d.rulesetId)?.name ?? d.rulesetId,
          has: { scenes: d.quest.nodes.length, maps: d.maps.length, people: d.npcs.length, creatures: drawn.filter((f) => f.kind === "creature").length, ground: Object.keys(c.art.textures).filter((t) => c.picture(`textures/${t}`)).length },
          saves: this.saves(key, c.version),
        };
      } catch (e) {
        return { key, sample: SAMPLES.includes(key), title: key, tagline: "", blurb: "", genre: "", length: "", version: "", cover: null, rules: "", has: { scenes: 0, maps: 0, people: 0, creatures: 0, ground: 0 }, problem: (e as Error).message, saves: [] };
      }
    }).sort((a, b) => a.title.localeCompare(b.title));
  }

  // ---------------------------------------------------------------- building with what's here

  /** The campaign to take pictures from for these rules: the one that has most of them. */
  look(base: string, not?: string): Campaign | undefined {
    const size = (c: Campaign) => [...c.art.figures.map((f) => `sprites/${f.key}`), ...Object.keys(c.art.textures).map((t) => `textures/${t}`)].filter((n) => painted(c, n)).length;
    return this.all().filter((c) => c.base === base && c.key !== not).map((c) => [c, size(c)] as const).filter(([, n]) => n).sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  /** A campaign, and after it those painted in the same style. */
  alike(c: Campaign): Campaign[] { return [c, ...this.all().filter((x) => x.key !== c.key && x.art.artDirection === c.art.artDirection)]; }

  /** Puts a bundle in. One with the same key is replaced. */
  add(zip: Buffer, ruleset: (id: string) => Ruleset | undefined): Campaign {
    const c = openPackage(zip);
    const rs = c.ruleset ?? ruleset(c.data.rulesetId);
    if (!rs) throw new Error(`It needs the rule set "${c.data.rulesetId}", which isn't here`);
    const bad = checkCampaign(c.data, rs).errors;
    if (bad.length) throw new Error(`It doesn't hold together: ${bad.slice(0, 4).join("; ")}`);
    writeSafely(this.file(c.key), zip);
    return c;
  }

  // ---------------------------------------------------------------- saves

  /** Saves of worlds made in the workshop, or whose package has gone. */
  strays(): SaveSummary[] {
    const known = new Set(this.keys());
    return [...new Set(readdirSync(this.dir).filter((f) => f.endsWith(SAVE_EXT)).map((f) => f.split(".")[0]!))].filter((k) => !known.has(k)).flatMap((k) => this.saves(k));
  }

  private heads = new Map<string, { at: number; key: string; head: Omit<SaveSummary, "sameVersion">; version: string }>();
  saves(key: string, version = ""): SaveSummary[] {
    return readdirSync(this.dir).filter((f) => f.startsWith(`${key}.`) && f.endsWith(SAVE_EXT)).flatMap((file) => {
      const path = join(this.dir, file), at = statSync(path).mtimeMs;
      let h = this.heads.get(file);
      if (h?.at !== at) {
        try {
          const s = JSON.parse(readFileSync(path, "utf8")) as { label?: string; saved?: string; campaign?: { key?: string; version?: string }; summary?: { scene?: string; heroes?: string[]; mode?: string } };
          h = { at, key: s.campaign?.key || key, version: s.campaign?.version ?? "", head: { key, file, label: String(s.label ?? file), saved: String(s.saved ?? ""), scene: String(s.summary?.scene ?? ""), heroes: (s.summary?.heroes ?? []).map(String), mode: String(s.summary?.mode ?? "party") } };
          this.heads.set(file, h);
        } catch { return []; }
      }
      return h.key === key ? [{ ...h.head, sameVersion: h.version === version }] : [];
    }).sort((a, b) => b.saved.localeCompare(a.saved));
  }
  savePath(key: string, file: string): string {
    if (!KEY.test(key) || !file.startsWith(`${key}.`) || !file.endsWith(SAVE_EXT) || /[\\/]/.test(file)) throw new Error("no such save");
    return join(this.dir, file);
  }
  writeSave(key: string, label: string, save: unknown): string {
    const stamp = new Date().toISOString().slice(0, 10), name = slug(label) || "save";
    let file = `${key}.${stamp}-${name}${SAVE_EXT}`;
    for (let i = 2; existsSync(join(this.dir, file)); i++) file = `${key}.${stamp}-${name}-${i}${SAVE_EXT}`;
    writeSafely(join(this.dir, file), Buffer.from(JSON.stringify(save, null, 1)));
    return file;
  }
  removeSave(key: string, file: string): void { const f = this.savePath(key, file); if (existsSync(f)) rmSync(f); }
}

/** Writes beside and renames, so a crash never leaves half a file. */
export function writeSafely(file: string, data: Buffer): void {
  const tmp = `${file}.part`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

export const slug = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);

/** A picture somebody else may use too: real art, not a simple stand-in. */
export function painted(c: Campaign, name: string): { data: Buffer; ext: string } | undefined { const p = c.picture(name); return p && p.ext !== ".svg" ? p : undefined; }

/** The base rule set that a changed copy most looks like. */
export function baseRules(rs?: Ruleset): Ruleset {
  // survival can be added to any rules, so what's in them says more than whether they have it
  const both = <T extends { key: string }>(a: T[] | undefined, b: T[] | undefined) => (a ?? []).filter((i) => b?.some((x) => x.key === i.key)).length;
  const score = (b: Ruleset) => (b.id === rs?.id ? 1000 : 0) + (b.style === rs?.style ? 100 : 0) + (!!b.survival === !!rs?.survival ? 3 : 0) + both(b.items, rs?.items) + both(b.classes, rs?.classes);
  return [...BUILTIN_RULESETS].sort((a, b) => score(b) - score(a))[0]!;
}

export const hash = (x: string | Buffer) => createHash("sha256").update(x).digest("hex").slice(0, 12);

export function packCampaign(p: Omit<PackageFile, "format" | "formatVersion" | "built">, pictures: { name: string; data: Buffer }[]): Buffer {
  const file: PackageFile = { format: PACKAGE_FORMAT, formatVersion: 1, built: new Date().toISOString(), ...p };
  for (const x of pictures) if (!PICTURE.test(x.name)) throw new Error(`${x.name} can't go into a package`);
  return writeZip([{ name: "campaign.json", data: Buffer.from(JSON.stringify(file, null, 1)) }, ...pictures.sort((a, b) => a.name.localeCompare(b.name))]);
}

export function openPackage(zip: Buffer): Campaign {
  const files = readZip(zip, (n) => n === "campaign.json" || PICTURE.test(n));
  const raw = files.get("campaign.json");
  if (!raw) throw new Error("That isn't a campaign package: it has no campaign.json");
  let p: PackageFile;
  try { p = JSON.parse(raw.toString("utf8")) as PackageFile; } catch { throw new Error("Its campaign.json can't be read"); }
  if (p.format !== PACKAGE_FORMAT) throw new Error("That zip isn't a campaign package");
  if (p.formatVersion !== 1) throw new Error("That package was made by a newer version of this app");
  if (!KEY.test(p.data?.key ?? "")) throw new Error("Its key must be lower-case letters, digits and dashes");
  const ruleset = p.ruleset ? readRulesetFile(p.ruleset) : undefined;
  return {
    key: p.data.key, data: p.data, art: { ...p.art, figures: p.art?.figures ?? [], textures: p.art?.textures ?? {} }, ruleset, base: ruleset ? baseRules(ruleset).id : p.data.rulesetId, version: hash(JSON.stringify([p.data, p.ruleset ?? null])),
    picture: (n) => { for (const e of ENDS) { const d = files.get(`art/${n}${e}`); if (d) return { data: d, ext: e }; } return undefined; },
  };
}
