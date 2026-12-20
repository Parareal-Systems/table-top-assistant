// The way back: a world made in the workshop becomes a campaign, which can be
// checked, bundled and sent to friends, or written out as a folder like
// content/template to go on working on it by hand.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { BUILTIN_RULESETS, TERRAIN, checkQuest, freshStory, renameRefs, type Character, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Ruleset, type World } from "@tta/engine";
import type { Assets } from "../assets.ts";
import type { Store } from "../db.ts";
import { isBreeze, isShared } from "../voices.ts";
import { checkCampaign } from "./check.ts";
import { WHOLE, heroSubject, personSubject } from "./folder.ts";
import { KEY, baseRules, slug, type Campaign } from "./library.ts";
import type { CampaignArt, CampaignData, CampaignHero, CampaignNpc } from "./types.ts";

export interface ExportOptions { key?: string; title?: string; tagline?: string; blurb?: string; genre?: string; length?: string; questId?: string }
export interface Exported { data: CampaignData; art: CampaignArt; ruleset?: Ruleset; rules: Ruleset; pictures: { name: string; data: Buffer }[]; errors: string[]; warnings: string[] }

/** Keys from names, each used once. */
function keys<T extends { id: string }>(list: T[], name: (x: T) => string, taken = new Set<string>()): Map<string, string> {
  const out = new Map<string, string>();
  for (const x of list) { const base = slug(name(x)) || "unnamed"; let k = base; for (let i = 2; taken.has(k); i++) k = `${base}-${i}`; taken.add(k); out.set(x.id, k); }
  return out;
}

export function exportWorld(store: Store, assets: Assets, world: World, o: ExportOptions = {}): Exported {
  const rs = store.get<Ruleset>("ruleset", world.rulesetId);
  if (!rs) throw new Error("the world has no rule set");
  const inOrder = <T extends { id: string }>(l: T[]): T[] => [...l].sort((x, y) => ((x as { updated?: number }).updated ?? 0) - ((y as { updated?: number }).updated ?? 0)); // the store lists the newest first
  const maps = inOrder(store.list<MapDoc>("map", world.id)), npcs = inOrder(store.list<Npc>("npc", world.id)), lore = inOrder(store.list<LoreEntry>("lore", world.id)), quests = inOrder(store.list<QuestLine>("quest", world.id));
  const heroes = store.list<Character>("character", world.id).filter((c) => c.kind === "pc" && !c.draft).sort((a, b) => a.created - b.created);
  const warnings: string[] = [], title = o.title?.trim() || world.name;
  const key = o.key || slug(title);
  if (!KEY.test(key)) throw new Error("Give the campaign a name with a few letters in it");
  const people = new Set<string>(); // people, heroes and creatures share one set of picture names
  const mapKey = keys(maps, (m) => m.name), loreKey = keys(lore, (l) => l.title), monsters = rs.bestiary ?? [];
  for (const m of monsters) people.add(m.art ?? m.key);
  const npcKey = keys(npcs, (n) => n.name, people), heroKey = keys(heroes, (h) => h.name, people);
  const to = (m: Map<string, string>) => (id: string) => m.get(id) ?? id;

  const quest = quests.find((q) => q.id === o.questId) ?? quests.find((q) => q.state.status === "active") ?? quests.find((q) => q.nodes.length) ?? quests[0];
  if (quests.length > 1 && quest) warnings.push(`A campaign has one story: "${quest.title}" goes along, and the other ${quests.length - 1} ${quests.length > 2 ? "quests stay" : "quest stays"} behind.`);
  for (const q of quest ? [quest] : []) for (const n of q.nodes) if (n.mapId && !mapKey.has(n.mapId)) warnings.push(`Scene "${n.title}" is on a map that has been deleted.`);

  for (const n of npcs) if (isBreeze(n.voice) && !isShared(n.voice)) warnings.push(`${n.name} has a voice that only some tables have (${n.voice.replace(/^breeze: /, "").replace(/_/g, " ")}). It isn't packed, so other tables pick one that suits them. To choose it yourself, give them a voice every table has.`);

  const pictures: Exported["pictures"] = [], figures: CampaignArt["figures"] = [];
  const take = (name: string, id: string | undefined): boolean => {
    const a = id ? assets.get(id) : undefined;
    if (!a || !/\.(webp|jpg|png|svg)$/.test(a.file) || !existsSync(assets.path(a)) || pictures.some((p) => p.name.startsWith(`${name}.`))) return false;
    const ext = extname(a.file);
    if (name === "cover" && ext === ".png") return false; // covers are photos of a scene, never cut-outs
    pictures.push({ name: `art/${name}${ext}`, data: readFileSync(assets.path(a)) });
    return true;
  };
  const figure = (k: string, kind: "person" | "creature", subject: string, sprite?: string, token?: string) => { const a = take(`sprites/${k}`, sprite), b = take(`tokens/${k}`, token ?? sprite); if (a || b) figures.push({ key: k, kind, subject }); };
  for (const n of npcs) figure(npcKey.get(n.id)!, "person", personSubject(n), n.sprite ?? n.portrait, n.token);
  for (const h of heroes) figure(heroKey.get(h.id)!, "person", heroSubject(h, rs), h.sprite, h.token);
  for (const m of monsters) { const a = world.art?.monsters[m.key]; if (a?.sprite || a?.token) figure(m.art ?? m.key, "creature", `${m.name}. ${m.summary}`, a.sprite, a.token); }
  const textures: Record<string, string> = {};
  for (const [k, id] of Object.entries(world.textures)) if (take(`textures/${k}`, id)) textures[k] = TERRAIN.find((t) => t.key === k)?.texturePrompt ?? k;
  take("cover", world.art?.cover);

  const data: CampaignData = {
    key, title, tagline: o.tagline ?? world.tagline, blurb: o.blurb || o.tagline || world.tagline, genre: o.genre || "Homebrew", rulesetId: rs.id, length: o.length || "An evening", tone: world.tone, seed: world.seed, tales: world.tales,
    maps: maps.map((m) => ({ key: mapKey.get(m.id)!, name: m.name, kind: m.kind, seed: m.seed, width: m.width, height: m.height, doc: cleanMap(m, to(npcKey)) })),
    lore: lore.map((l) => ({ key: loreKey.get(l.id)!, title: l.title, category: l.category, keys: l.keys, body: l.body, ...(l.visibility === "dm" ? { secret: true } : {}), ...(l.knownBy?.length ? { knownBy: l.knownBy.filter((x) => npcKey.has(x)).map(to(npcKey)) } : {}) })),
    npcs: npcs.map((n): CampaignNpc => ({
      key: npcKey.get(n.id)!, name: n.name, role: n.role, ancestry: n.ancestry, appearance: n.appearance, personality: n.personality, voiceStyle: n.voiceStyle, motivation: n.motivation, secrets: n.secrets, greeting: n.greeting, disposition: n.disposition,
      ...drop({ faction: n.faction, location: n.location, casting: n.casting, voice: isShared(n.voice) ? n.voice : undefined, fx: n.fx || undefined, shop: n.shop?.length ? n.shop : undefined, topics: n.topics?.length ? n.topics : undefined, recruit: n.recruit, knows: n.knows.filter((x) => loreKey.has(x)).map(to(loreKey)) }),
    })),
    heroes: heroes.map((h): CampaignHero => ({ key: heroKey.get(h.id)!, color: h.color ?? "#4c8fa8", name: h.name, classKey: h.classKey, ancestry: h.ancestry, background: h.background, appearance: h.appearance, story: h.story, document: freshHero(h) })),
    quest: {
      title: quest?.title ?? title, summary: quest?.summary ?? world.tagline,
      nodes: (quest?.nodes ?? []).map((n) => ({
        id: n.id, type: n.type, title: n.title, text: n.text, x: n.x, y: n.y, npcs: n.npcIds.filter((x) => npcKey.has(x)).map(to(npcKey)),
        ...drop({ dmNotes: n.dmNotes || undefined, map: n.mapId && mapKey.get(n.mapId), arriveAt: n.arriveAt || undefined, safe: n.safe || undefined, checks: n.checks?.length ? n.checks : undefined, encounter: n.encounter, enter: Object.entries(n.onEnter ?? {}).some(([k, v]) => (Array.isArray(v) ? v.length : v || (k === "journey" && v === 0))) ? { ...n.onEnter, revealLore: (n.onEnter.revealLore ?? []).filter((x) => loreKey.has(x)).map(to(loreKey)) } : undefined }),
      })),
      edges: (quest?.edges ?? []).map((e) => [e.from, e.to, e.label, e.condition || undefined]),
    },
    triggers: renameRefs(world.triggers ?? [], { map: to(mapKey), npc: to(npcKey), lore: to(loreKey) }),
  };
  const base = BUILTIN_RULESETS.find((b) => b.id === rs.id), own = !base || plain(base) !== plain(rs);
  const ruleset = own ? { ...structuredClone(rs), id: `${key}-rules` } : undefined;
  if (ruleset) data.rulesetId = ruleset.id;
  const art: CampaignArt = { key, artDirection: world.artDirection, cover: title, figures, textures };

  const r = checkCampaign(data, ruleset ?? rs);
  if (!quest) r.errors.unshift("There's no quest yet, and a campaign needs one scene to begin with.");
  else if (checkQuest(quest).length && !r.errors.length) warnings.push(...checkQuest(quest).filter((x) => !r.warnings.includes(x)));
  const plainly = (m: string) => (quest?.nodes ?? []).reduce((t, n) => t.replaceAll(`"${n.id}"`, `"${n.title}"`).replaceAll(n.id, `"${n.title}"`), m);
  return { data, art, ruleset, rules: ruleset ?? rs, pictures, errors: r.errors.map(plainly), warnings: [...warnings, ...r.warnings].map(plainly) };
}

const plain = (rs: Ruleset) => JSON.stringify({ ...rs, updated: 0 });
const drop = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))) as Partial<T>;

/** A map as it was before anybody played on it. */
export function cleanMap(m: MapDoc, npc: (id: string) => string): MapDoc {
  const c = structuredClone(m);
  c.id = ""; c.worldId = "";
  c.fog = { enabled: m.fog.enabled, revealed: m.fog.revealed.map(() => 0) };
  c.objects = c.objects.map((o) => (o.type === "chest" ? { ...o, props: { ...o.props, opened: false, contents: undefined } } : o));
  c.tokens = c.tokens.filter((t) => !t.charId && !t.id.startsWith("scene-") && (!t.monster || t.idle || t.home)).map((t) => ({
    ...t, ...(t.monster ? { hp: t.maxHp, idle: true, effects: [], conditions: [], ...(t.home ?? {}) } : {}), calm: undefined, reacted: undefined, owner: undefined, image: undefined, npcId: t.npcId ? npc(t.npcId) : undefined,
  }));
  return c;
}

/** A hero as they set out, without what belongs to one table. */
export function freshHero(h: Character): Character {
  const { draft: _d, looks: _l, ...c } = structuredClone(h);
  return { ...c, inParty: false, playedBy: undefined, sprite: undefined, token: undefined, dead: false, used: {}, conditions: [], effects: [], deathSaves: { success: 0, fail: 0 } };
}

/** The workshop's copy of a world, as it would be at the start of a new game. */
export function freshCopy(b: { world: World; npcs?: Npc[]; quests?: QuestLine[]; maps?: MapDoc[]; characters?: Character[]; lore?: LoreEntry[]; ruleset?: Ruleset }): typeof b {
  return {
    ...b, world: { ...b.world, flags: [], story: freshStory(), camp: undefined }, npcs: b.npcs?.map((n) => ({ ...n, bond: undefined })),
    quests: b.quests?.map((q) => ({ ...q, state: { current: [], visited: [], status: "draft" as const } })), maps: b.maps?.map((m) => cleanMap(m, (x) => x)).map((m, i) => ({ ...m, id: b.maps![i]!.id })),
    characters: b.characters?.filter((c) => c.kind === "pc" && !c.draft).map((c) => ({ ...freshHero(c), sprite: c.sprite, token: c.token })),
  };
}

// ------------------------------------------------------------------ as a folder

/** Writes a campaign out the way content/template is laid out. Building the
 *  folder gives the same campaign again, with the pictures as they are. */
export function writeFolder(c: Pick<Campaign, "key" | "data" | "art" | "ruleset" | "base" | "picture">, dir: string): string[] {
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`${dir} isn't empty`);
  const out: string[] = [], write = (f: string, x: string | Buffer) => { const p = join(dir, f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, x); out.push(f); };
  const put = (f: string, x: unknown, about = "") => write(`${f}.jsonc`, `${about}${pretty(x)}\n`);
  const d = c.data, rs = c.ruleset, base = BUILTIN_RULESETS.find((b) => b.id === c.base) ?? baseRules(rs);
  /** What was painted, unless it's what the build would ask for anyway. */
  const subjects = new Map(c.art.figures.map((f) => [f.key, f.subject])), subject = (k: string, usual: string) => (subjects.get(k) === usual ? undefined : subjects.get(k));

  put("campaign", tidy({
    key: basename(dir) === d.key ? undefined : d.key, title: d.title, tagline: d.tagline, blurb: d.blurb, genre: d.genre, length: d.length, rules: base.id, tone: d.tone, seed: d.seed === d.key ? undefined : d.seed,
    art: c.art.artDirection, groundArt: c.art.ground, cover: c.art.cover, textures: Object.keys(c.art.textures).length ? c.art.textures : undefined, tales: d.tales,
  }), "// The front page. What everything in these files means is written in the comments\n// of content/template, and in its README.md.\n");
  const plain = d.maps.filter((m) => !m.doc);
  if (plain.length) put("maps", plain);
  for (const { key, ...m } of d.maps.filter((m) => m.doc)) put(`maps/${key}`, m);
  if (d.lore.length) put("lore", d.lore);
  for (const { key, ...n } of d.npcs) put(`people/${key}`, tidy({ ...n, prompt: subject(key, personSubject(n)) }));
  for (const { key, name, classKey, ...h } of d.heroes) put(`players/${key}`, tidy({ name, class: classKey, ...h, prompt: subject(key, heroSubject({ name, classKey, ...h }, rs ?? base)) }));
  put("story", { title: d.quest.title, summary: d.quest.summary, scenes: d.quest.nodes.map(({ id, type, title, map, arriveAt, safe, npcs, ...n }) => tidy({ id, type, title, map, arriveAt, safe, people: npcs, ...n })), links: d.quest.edges.map(([from, to, label, when]) => drop({ from, to, label, when: when || undefined })) });
  if (d.triggers?.length) put("triggers", d.triggers.map(({ id, ...t }) => ({ key: id, ...t })));

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), changed = <T extends { key: string }>(now: T[] | undefined, was: T[] | undefined) => (now ?? []).filter((x) => !same(x, was?.find((y) => y.key === x.key)));
  const creatures = changed(rs?.bestiary, base.bestiary).map((m) => drop({ ...m, art: m.art === m.key ? undefined : m.art, looks: subject(m.key, `${m.name}. ${m.summary}`) }));
  for (const f of c.art.figures) if (f.kind === "creature" && !creatures.some((m) => m.key === f.key)) { const m = (rs ?? base).bestiary?.find((b) => b.key === f.key); if (m && subject(f.key, `${m.name}. ${m.summary}`)) creatures.push({ key: f.key, looks: f.subject } as (typeof creatures)[0]); }
  const rules = drop({
    items: changed(rs?.items, base.items), creatures, lootTables: changed(rs?.lootTables, base.lootTables), classes: changed(rs?.classes, base.classes), powers: changed(rs?.powers, base.powers), conditions: changed(rs?.conditions, base.conditions),
    rules: (rs?.rules ?? []).filter((x) => !same(x, base.rules.find((y) => y.id === x.id))), ...Object.fromEntries(WHOLE.filter((k) => rs && rs[k] !== undefined && !same(rs[k], base[k])).map((k) => [k, rs![k]])),
  });
  if (Object.keys(rules).length) put("rules", rules);

  for (const name of ["cover", ...c.art.figures.flatMap((f) => [`sprites/${f.key}`, `tokens/${f.key}`]), ...Object.keys(c.art.textures).map((t) => `textures/${t}`)]) { const p = c.picture(name); if (p) write(`art/finished/${name}${p.ext}`, p.data); }
  return out;
}

/** Without what is empty and would be filled in again. */
const tidy = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(drop(o)).filter(([, v]) => v !== "")) as Partial<T>;

/** JSON for people: what fits on a line stays on one, and every entry ends in a comma. */
export function pretty(x: unknown, pad = "", lead = 0): string {
  if (x === null || typeof x !== "object") return JSON.stringify(x);
  const deeper = `${pad}  `, list = Array.isArray(x), parts = list ? x.map((v) => ["", v] as const) : Object.entries(x).filter(([, v]) => v !== undefined).map(([k, v]) => [`${JSON.stringify(k)}: `, v] as const);
  if (!parts.length) return list ? "[]" : "{}";
  const line = (v: unknown): string => (v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(line).join(", ")}]` : `{ ${Object.entries(v).filter(([, y]) => y !== undefined).map(([k, y]) => `${JSON.stringify(k)}: ${line(y)}`).join(", ")} }`);
  if (list && x.every((v) => typeof v === "number")) return `[${x.join(",")}]`;
  if (pad && pad.length + lead + line(x).length < 130) return line(x);
  return `${list ? "[" : "{"}\n${parts.map(([k, v]) => `${deeper}${k}${pretty(v, deeper, k.length)},\n`).join("")}${pad}${list ? "]" : "}"}`;
}
