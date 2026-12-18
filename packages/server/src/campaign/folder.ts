// Reads a campaign folder (a copy of content/template) into the shape the app plays.
// Files may be .json or .jsonc, with comments and trailing commas, and any list
// may be one file (people.jsonc) or a folder with a file for each (people/*.jsonc).

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
import { BUILTIN_RULESETS, PARTY_FORMAT, readPartyFile, type ClassDef, type ItemDef, type MonsterDef, type Ruleset } from "@tta/engine";
import type { CampaignData, CampaignHero, CampaignScene, CampaignNpc } from "./types.ts";
import { KEY, slug } from "./library.ts";

/** Where a picture comes from, as the author wrote it. Left out, the build looks
 *  in art/, then at the other bundles, then paints one. */
export interface PictureWish { key: string; kind: "person" | "creature"; name: string; /** What to paint. */ subject: string; /** A file in the folder, a web address, or "native:<campaign>/<picture>". */ from?: string; /** Creatures of other campaigns whose picture would do. */ native: string[] }
export interface Folder {
  dir: string;
  data: CampaignData;
  ruleset: Ruleset;
  /** The campaign changes the base rules, so they travel with it. */
  ownRules: boolean;
  /** The base rules it starts from. */
  base: string;
  artDirection: string;
  /** The same for the ground, when the figures' palette would tint everything. */
  groundArt: string;
  cover: { subject: string; from?: string };
  pictures: PictureWish[];
  /** Terrain key -> what to paint, for ground that shouldn't be borrowed. These come along even if no map uses them. */
  textures: Record<string, string>;
  /** The bundle whose ground and style to use. */
  look: string;
}

export class Mistake extends Error { list: string[]; constructor(list: string[]) { super(list.join("\n")); this.list = list; } }

/** Parts of a rule set that a campaign replaces as a whole, not entry by entry. */
export const WHOLE = ["npcFlavor", "grid", "abilities", "stats", "skills", "damageTypes", "currency", "rarities", "dice", "resolutions", "keywords", "turn", "progression", "survival"] as const;

/** JSON with // and block comments and trailing commas. */
export function parseJsonc(text: string): unknown {
  let out = "", i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      const from = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      out += text.slice(from, ++i);
    } else if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; }
    else if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2), to = e < 0 ? text.length : e + 2; out += text.slice(i, to).replace(/[^\n]/g, " "); i = to; } // keeps line numbers right
    else if (c === ",") { const rest = /^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/.exec(text.slice(i + 1))![0]; out += /[\]}]/.test(text[i + 1 + rest.length] ?? "") ? " " : ","; i++; }
    else { out += c; i++; }
  }
  return JSON.parse(out);
}

type Row = Record<string, unknown> & { key?: string };

export function readFolder(dir: string): Folder {
  const wrong: string[] = [];
  const file = (f: string): unknown => {
    try { return parseJsonc(readFileSync(f, "utf8").replace(/^﻿/, "")); } catch (e) {
      const line = /line (\d+)/.exec((e as Error).message)?.[1];
      wrong.push(`${relative(dir, f)}: ${line ? `near line ${line}: ` : ""}${(e as Error).message}`);
      return undefined;
    }
  };
  const find = (name: string) => [".jsonc", ".json"].map((e) => join(dir, name + e)).find((f) => existsSync(f));
  const one = <T>(name: string, need = false): T | undefined => {
    const f = find(name);
    if (!f) { if (need) wrong.push(`${name}.jsonc is missing`); return undefined; }
    return file(f) as T | undefined;
  };
  const many = (name: string): { row: Row; where: string }[] => {
    const out: { row: Row; where: string }[] = [];
    const add = (x: unknown, where: string, key?: string) => {
      if (Array.isArray(x)) x.forEach((y, i) => add(y, `${where} #${i + 1}`));
      else if (x && typeof x === "object") out.push({ row: key && !(x as Row).key ? { key, ...x } : x as Row, where });
      else if (x !== undefined) wrong.push(`${where}: should be a list of entries in { }`);
    };
    const f = find(name);
    if (f) add(file(f), basename(f));
    const d = join(dir, name);
    if (existsSync(d)) for (const x of readdirSync(d).filter((n) => /\.jsonc?$/.test(n) && !/^[._]/.test(n)).sort()) add(file(join(d, x)), `${name}/${x}`, slug(basename(x, extname(x))));
    return out;
  };

  const c = one<Row & { title?: string; rules?: string; look?: string; art?: string; groundArt?: string; cover?: string | { prompt?: string; picture?: string }; textures?: Record<string, string> } & Partial<CampaignData>>("campaign", true);
  if (!c) throw new Mistake(wrong.length ? wrong : ["campaign.jsonc is empty"]);
  const key = String(c.key ?? slug(basename(dir)));
  if (!KEY.test(key)) wrong.push(`campaign: "key" must be lower-case letters, digits and dashes, not "${key}"`);

  // ---- rules: a base set, plus whatever rules.jsonc adds or changes
  const base = BUILTIN_RULESETS.find((r) => r.id === (c.rules ?? "srd5-lite"));
  if (!base) throw new Mistake([...wrong, `campaign: "rules" must be one of ${BUILTIN_RULESETS.map((r) => r.id).join(", ")}`]);
  const own = one<Row & Partial<Record<"items" | "creatures" | "lootTables" | "rules" | "classes" | "powers" | "conditions", Row[]>> & Partial<Pick<Ruleset, (typeof WHOLE)[number]>>>("rules") ?? {};
  const rs = structuredClone(base);
  const looks = new Map<string, Row>(); // creature key -> its entry, for pictures
  let ownRules = false;
  const merge = <T extends { key: string }>(what: string, list: T[], more: { row: Row; where: string }[]): void => {
    for (const { row, where } of more) {
      const { like, looks: _l, picture: _p, prompt: _q, ...rest } = row as Row & { like?: string };
      const k = rest.key ?? slug(String(rest.name ?? ""));
      if (!k) { wrong.push(`${where}: needs a key or a name`); continue; }
      const from = like ? list.find((x) => x.key === like) : undefined;
      if (like && !from) { wrong.push(`${where}: "like" names "${like}", and there is no such ${what}. There are: ${list.map((x) => x.key).join(", ")}`); continue; }
      const i = list.findIndex((x) => x.key === k), old = i >= 0 ? list[i] : undefined;
      const next = { ...(structuredClone(from ?? old ?? {}) as T), ...rest, key: k } as T;
      for (const part of ["stats", "saves"] as const) { const a = (from ?? old) as Row | undefined, b = rest[part]; if (a?.[part] && b && typeof b === "object") (next as Row)[part] = { ...(a[part] as object), ...b }; }
      if (i >= 0) list[i] = next; else list.push(next);
      if (Object.keys(rest).some((x) => x !== "key") || from) ownRules = true;
      if (what === "creature") looks.set(k, { ...row, key: k });
    }
  };
  const rows = (k: "items" | "creatures" | "lootTables" | "classes" | "powers" | "conditions") => [...(Array.isArray(own[k]) ? own[k]! : []).map((row, i) => ({ row, where: `rules, ${k} #${i + 1}` })), ...many(k)];
  merge<ItemDef>("item", rs.items, rows("items"));
  merge<MonsterDef>("creature", (rs.bestiary ??= []), rows("creatures"));
  merge("loot table", rs.lootTables, rows("lootTables"));
  merge<ClassDef>("calling", (rs.classes ??= []), rows("classes"));
  merge("power", (rs.powers ??= []), rows("powers"));
  merge("condition", rs.conditions, rows("conditions"));
  for (const x of own.rules ?? []) {
    const id = String(x.id ?? slug(String(x.title ?? ""))), i = rs.rules.findIndex((r) => r.id === id), next = { ...(i >= 0 ? rs.rules[i]! : {}), ...x, id } as unknown as Ruleset["rules"][0];
    if (i >= 0) rs.rules[i] = next; else rs.rules.push(next);
    ownRules = true;
  }
  for (const k of WHOLE) if (own[k] !== undefined) { Object.assign(rs, { [k]: k === "npcFlavor" ? { ...rs[k], ...own[k] } : own[k] }); ownRules = true; }
  // a creature whose own entry says so keeps its picture; a copy of another one doesn't share its art key
  for (const m of rs.bestiary) if (looks.has(m.key)) m.art = m.key;
  if (ownRules) { rs.id = `${key}-rules`; rs.name = `${base.name} for ${c.title ?? key}`; rs.description = `${base.description} With additions for "${c.title ?? key}".`; }

  const pictures: PictureWish[] = [];
  const wish = (row: Row, kind: PictureWish["kind"], k: string, name: string, subject: string, native: string[] = []) => {
    if (pictures.some((p) => p.key === k)) { wrong.push(`"${k}" is used by two characters or creatures: give one of them another key`); return; }
    pictures.push({ key: k, kind, name, subject: String(row.prompt ?? row.looks ?? subject), from: row.picture ? String(row.picture) : undefined, native });
  };
  const plain = <T>(row: Row): T => { const { picture: _p, prompt: _q, looks: _l, ...rest } = row; return rest as T; };

  const npcs = many("people").map(({ row, where }): CampaignNpc => {
    const n = { personality: "", voiceStyle: "", motivation: "", secrets: "", greeting: "", disposition: "neutral", role: "", ancestry: "", appearance: "", ...plain<Partial<CampaignNpc>>(row) } as CampaignNpc;
    n.key ??= slug(n.name ?? "");
    if (!n.name) wrong.push(`${where}: this person needs a name`);
    if (n.recruit) n.recruit = { ...n.recruit, level: n.recruit.level ?? 1, character: n.recruit.character ?? {}, hints: n.recruit.hints ?? [], revealWords: n.recruit.revealWords ?? [], met: n.recruit.met ?? "", trust: n.recruit.trust ?? 3 };
    wish(row, "person", n.key, n.name, personSubject(n));
    return n;
  });

  const palette = ["#b5533c", "#4c8fa8", "#6fa35a", "#b06aa0", "#c9a24a", "#7a6fc0", "#4fa3b8", "#9a7b4f"];
  const heroes: CampaignHero[] = [];
  for (const { row, where } of many("players")) {
    if (row.format === PARTY_FORMAT) { // a party saved from the app: everyone in it, with their levels and gear
      try {
        for (const ch of readPartyFile(rs, row)) {
          if (ch.kind !== "pc") continue; // companions are people of the campaign, not players
          const k = slug(ch.name);
          heroes.push({ key: k, color: ch.color ?? palette[heroes.length % 8]!, name: ch.name, classKey: ch.classKey, ancestry: ch.ancestry, background: ch.background, appearance: ch.appearance, story: ch.story, document: { ...ch, sprite: undefined, token: undefined, playedBy: undefined } });
          wish({}, "person", k, ch.name, heroSubject(ch, rs));
        }
      } catch (e) { wrong.push(`${where}: ${(e as Error).message}`); }
      continue;
    }
    const { class: cls, ...rest } = plain<Row & { class?: string }>(row);
    const h = { color: palette[heroes.length % 8]!, ...rest, classKey: String(rest.classKey ?? cls ?? "") } as unknown as CampaignHero;
    if (!h.name) { wrong.push(`${where}: this player card needs a name`); continue; }
    if (!rs.classes.some((x) => x.key === h.classKey)) { wrong.push(`${where}: "class" must be one of ${rs.classes.map((x) => x.key).join(", ")}`); continue; }
    h.key ??= slug(h.name);
    heroes.push(h);
    wish(row, "person", h.key, h.name, heroSubject(h, rs));
  }

  const story = one<Partial<CampaignData["quest"]> & { scenes?: CampaignScene[]; links?: (CampaignData["quest"]["edges"][0] | { from: string; to: string; label?: string; when?: string })[] }>("story", true) ?? {};
  const scenes = [...(story.scenes ?? story.nodes ?? []), ...many("scenes").map((x) => x.row as unknown as CampaignScene)].map((n): CampaignScene => { const { people, ...rest } = n as CampaignScene & { people?: string[] }; return people ? { ...rest, npcs: people } : n; });
  const edges = [...(story.links ?? []), ...(story.edges ?? [])].map((e): CampaignData["quest"]["edges"][0] => (Array.isArray(e) ? e : [e.from, e.to, e.label ?? "", e.when]));
  for (const n of scenes) if (!n.id || !n.title) wrong.push(`story: every scene needs an id and a title${n.id ? ` ("${n.id}" has none)` : ""}`);

  const maps = many("maps").map((x) => ({ seed: `${key}-${x.row.key}`, width: 40, height: 30, name: String(x.row.key), ...x.row }) as unknown as CampaignData["maps"][0]);
  const data: CampaignData = {
    key, title: String(c.title ?? ""), tagline: String(c.tagline ?? ""), blurb: String(c.blurb ?? c.tagline ?? ""), genre: String(c.genre ?? "Homebrew"), rulesetId: rs.id, length: String(c.length ?? "An evening"),
    tone: String(c.tone ?? ""), seed: String(c.seed ?? key), tales: (c.tales ?? []).map(String), maps, lore: many("lore").map((x) => ({ keys: [], category: "custom", ...x.row }) as unknown as CampaignData["lore"][0]),
    npcs, heroes, triggers: many("triggers").map(({ row, where }, i) => { const { key: k, ...t } = row; return { name: `Trigger ${i + 1}`, ...t, id: String(t.id ?? k ?? slug(String(t.name ?? where))) } as unknown as NonNullable<CampaignData["triggers"]>[0]; }), quest: { title: String(story.title ?? c.title ?? ""), summary: String(story.summary ?? ""), nodes: scenes, edges },
  };

  // creatures the story uses, and every one the campaign brings itself
  const met = new Set([
    ...scenes.flatMap((n) => (n.encounter?.monsters ?? []).map((m) => m.key)), ...maps.flatMap((m) => [...(m.units ?? []).map((u) => u.creature ?? ""), ...(m.doc?.tokens ?? []).map((t) => t.monster ?? "")]),
    ...(data.triggers ?? []).flatMap((t) => (t.do ?? []).flatMap((d) => (d.k === "spawn" ? [d.creature] : d.k === "fight" ? (d.monsters ?? []).map((m) => m.key) : []))),
  ]);
  for (const m of rs.bestiary) {
    const row = looks.get(m.key);
    if (!row && !met.has(m.key)) continue;
    const like = row?.like ? String(row.like) : undefined;
    // a copy that says nothing about its looks may share the original's picture
    wish(row ?? {}, "creature", m.key, m.name, `${m.name}. ${m.summary}`, row?.looks || row?.prompt ? [] : [m.key, ...(like ? [like] : [])]);
  }
  if (wrong.length) throw new Mistake(wrong);
  const cover = typeof c.cover === "string" ? { subject: c.cover } : { subject: String(c.cover?.prompt ?? `${data.title}. ${data.tagline} ${data.blurb}`), from: c.cover?.picture };
  return { dir, data, ruleset: rs, ownRules, base: base.id, artDirection: String(c.art ?? ""), groundArt: String(c.groundArt ?? ""), cover, pictures, textures: c.textures ?? {}, look: String(c.look ?? "") };
}

/** How somebody is described to the painter. */
export function personSubject(n: { name: string; ancestry?: string; role?: string; appearance?: string }): string {
  return `${n.name}, ${[n.ancestry, n.role].filter(Boolean).join(" ") || "an adult villager"}. ${n.appearance ?? ""}`;
}

/** How a hero is described to the painter. Says "adult" because players don't. */
export function heroSubject(h: { name: string; ancestry?: string; classKey: string; appearance?: string; background?: string }, rs?: Ruleset): string {
  const cls = rs?.classes?.find((x) => x.key === h.classKey)?.name ?? h.classKey.replace(/-/g, " ");
  return `${h.name}, ${h.ancestry ? `${h.ancestry} ` : ""}${cls}, an adult adventurer, fully dressed. ${h.appearance || h.background || ""}`.trim();
}
