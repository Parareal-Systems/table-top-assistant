// Parts of a world as one file: a person, a few maps, a trigger, the items of a
// shop, with whatever they need and their pictures. It's a zip with parts.json
// and the pictures in it. Reading one gives the same goods that another world or
// a bundle would, so bringing it in works the same way. The files that the app
// wrote before there were these (one map, one quest, lore, rules, a party, a
// world) and bundles can be read too.

import { readPartyFile, validateRuleset, readRulesetFile, PARTY_FORMAT, RULESET_FORMAT, type Character, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Ruleset, type World } from "@tta/engine";
import type { Assets } from "../assets.ts";
import type { Store } from "../db.ts";
import { MIME } from "../http.ts";
import { bare, baseOf, bundleGoods, work, type Goods, type Want } from "./bring.ts";
import { cleanMap, freshHero } from "./export.ts";
import { ENDS, openPackage } from "./library.ts";
import { readZip, writeZip } from "./zip.ts";

export const PARTS_FORMAT = "tta-parts", PARTS_EXT = ".parts";
const PIC = /^pics\/\d{1,5}\.(webp|jpg|png|svg)$/;

interface PartsFile {
  format: typeof PARTS_FORMAT; formatVersion: 1; made: string; name: string; base: string; /** All of the rules are in it, not only what its things need. */ whole?: boolean;
  world: Pick<World, "textures" | "triggers" | "art">; ruleset: Ruleset; maps: MapDoc[]; npcs: Npc[]; lore: LoreEntry[]; quests: QuestLine[]; heroes: Character[];
  /** What the documents above call a picture, and the file it's in. */
  pics: Record<string, { file: string; prompt?: string }>;
}

/** Writes what was picked, with all it needs. */
export function packParts(from: Goods, want: Want): Buffer {
  const p = work(from, bare(from), want), took = (kind: string, id: string) => p.take.has(`${kind}:${id}`);
  if (!p.take.size) throw new Error("Choose something first");
  const pics: PartsFile["pics"] = {}, files: { name: string; data: Buffer }[] = [];
  const pic = (ref: string | undefined): string | undefined => {
    if (!ref) return undefined;
    if (!pics[ref]) { const x = from.picture(ref); if (!x || !ENDS.includes(x.ext)) return undefined; const file = `pics/${files.length + 1}${x.ext}`; pics[ref] = { file, ...(x.prompt ? { prompt: x.prompt } : {}) }; files.push({ name: file, data: x.data }); }
    return ref;
  };
  const rs = from.rs, maps = from.maps.filter((m) => took("maps", m.id)), ground = new Set(maps.flatMap((m) => { const used = new Set(m.cells); return m.terrain.filter((t) => used.has(t.code)).map((t) => t.key); }));
  const file: PartsFile = {
    format: PARTS_FORMAT, formatVersion: 1, made: new Date().toISOString(), name: from.name, base: baseOf(from), ...(took("ruleset", "all") ? { whole: true } : {}),
    // a whole rule set goes as it is; otherwise only the entries that were asked for, and what explains them
    ruleset: took("ruleset", "all") ? rs : {
      ...rs, survival: undefined, bestiary: rs.bestiary?.filter((x) => took("creatures", x.key)), items: rs.items.filter((x) => took("items", x.key) || p.newItems.has(x.key)), lootTables: rs.lootTables.filter((x) => took("tables", x.key) || p.newTables.has(x.key)),
      classes: rs.classes?.filter((x) => took("callings", x.key)), powers: rs.powers?.filter((x) => took("powers", x.key)), conditions: rs.conditions.filter((x) => took("conditions", x.key)), rules: rs.rules.filter((x) => took("texts", x.id)),
    },
    maps: maps.map((m) => ({ ...cleanMap(m, (id) => id), id: m.id })),
    npcs: from.npcs.filter((n) => took("people", n.id)).map(({ parleyId: _p, parleyScenarioId: _s, bond: _b, mesh: _m, ...n }) => ({ ...n, sprite: pic(n.sprite), portrait: pic(n.portrait), token: pic(n.token) })),
    lore: from.lore.filter((l) => took("lore", l.id)),
    quests: from.quests.map((q) => ({ ...q, nodes: q.nodes.filter((n) => took("scenes", n.id)), edges: q.edges.filter((e) => took("scenes", e.from) && took("scenes", e.to)), state: { current: [], visited: [], status: "draft" as const } })).filter((q) => q.nodes.length),
    heroes: from.heroes.filter((h) => took("heroes", h.id)).map((h) => ({ ...freshHero(h), sprite: pic(h.sprite), token: pic(h.token) })),
    world: {
      triggers: (from.world.triggers ?? []).filter((t) => took("triggers", t.id)),
      textures: Object.fromEntries(Object.entries(from.world.textures).flatMap(([k, id]) => (took("ground", k) || ground.has(k)) && pic(id) ? [[k, id]] : [])),
      art: { monsters: Object.fromEntries(Object.entries(from.world.art?.monsters ?? {}).filter(([k]) => took("creatures", k) || took("ruleset", "all")).map(([k, a]) => [k, { sprite: pic(a.sprite), token: pic(a.token) }])) },
    },
    pics,
  };
  return writeZip([{ name: "parts.json", data: Buffer.from(JSON.stringify(file)) }, ...files]);
}

const WORLD = "tta-world";
const blank = (name: string, rulesetId: string): World => ({ id: "file", name, tagline: "", rulesetId, artDirection: "", tone: "", seed: "", textures: {}, flags: [], tales: [], created: 0, updated: 0 });
const rows = <T extends { id: string }>(x: unknown, what: string): T[] => {
  if (x === undefined) return [];
  if (!Array.isArray(x) || x.some((r) => !r || typeof r !== "object" || typeof (r as { id?: unknown }).id !== "string")) throw new Error(`Its ${what} can't be read`);
  return x as T[];
};
const goodMap = (m: MapDoc): MapDoc => { if (!Array.isArray(m.cells) || !(m.width > 0) || m.cells.length !== m.width * m.height || !Array.isArray(m.terrain)) throw new Error("A map in it can't be read"); return { ...m, tokens: m.tokens ?? [], objects: m.objects ?? [], rooms: m.rooms ?? [], fog: { enabled: !!m.fog?.enabled, revealed: Array.isArray(m.fog?.revealed) ? m.fog.revealed : m.cells.map(() => 0) } }; };
const goodNpc = (n: Npc): Npc => ({ ...n, name: String(n.name ?? "Somebody"), knows: Array.isArray(n.knows) ? n.knows : [], tags: Array.isArray(n.tags) ? n.tags : [], stats: n.stats ?? {} });
const goodQuest = (q: QuestLine): QuestLine => ({ ...q, nodes: rows<QuestLine["nodes"][0]>(q.nodes, "scenes").map((n) => ({ ...n, npcIds: n.npcIds ?? [], onEnter: n.onEnter ?? {}, x: Number(n.x) || 0, y: Number(n.y) || 0 })), edges: Array.isArray(q.edges) ? q.edges : [], state: { current: [], visited: [], status: "draft" } });
const goodTriggers = (t: unknown) => rows<NonNullable<World["triggers"]>[0]>(t, "triggers").map((x) => ({ ...x, when: Array.isArray(x.when) ? x.when : [], do: Array.isArray(x.do) ? x.do : [] }));

/** What's in a file that somebody chose. `to` is the world it's for: a lone map or quest says nothing about rules, so it goes by those. */
export function readParts(store: Store, assets: Assets, bytes: Buffer, name: string, to: Goods): Goods {
  const none = { picture: () => undefined, url: () => undefined }, called = name.replace(/\.(parts|campaign|zip|json)$/i, "").replace(/\.(map|quest|lore|ruleset|party|world)$/i, "") || "a file";
  const lone = (part: Partial<Goods>): Goods => ({ name: called, world: blank(called, to.rs.id), rs: to.rs, base: to.base, partial: true, lone: true, maps: [], npcs: [], lore: [], quests: [], heroes: [], ...none, ...part });

  if (bytes.length > 3 && bytes.toString("latin1", 0, 2) === "PK") {
    const zip = readZip(bytes, (n) => n === "parts.json" || n === "campaign.json" || PIC.test(n)), raw = zip.get("parts.json");
    if (!raw) return bundleGoods(store, openPackage(bytes));
    let f: PartsFile;
    try { f = JSON.parse(raw.toString("utf8")) as PartsFile; } catch { throw new Error("Its parts.json can't be read"); }
    if (f.format !== PARTS_FORMAT) throw new Error("That zip holds nothing this app knows");
    if (f.formatVersion !== 1) throw new Error("That file was made by a newer version of this app");
    // a camp without the conditions and items it speaks of is no camp: it's only there when all the rules are
    if (f.ruleset && !f.whole) delete f.ruleset.survival;
    const v = validateRuleset(f.ruleset);
    if (!v.ok) throw new Error(`Its rules have problems: ${v.errors.slice(0, 3).join("; ")}`);
    const picture = (ref: string) => { const p = Object.hasOwn(f.pics ?? {}, ref) ? f.pics[ref] : undefined, data = p && PIC.test(p.file) ? zip.get(p.file) : undefined; return p && data ? { data, ext: p.file.slice(p.file.lastIndexOf(".")), prompt: p.prompt } : undefined; };
    return {
      name: String(f.name || called), base: typeof f.base === "string" ? f.base : undefined, partial: !f.whole, rs: f.ruleset, world: { ...blank(String(f.name || called), f.ruleset.id), textures: f.world?.textures ?? {}, triggers: goodTriggers(f.world?.triggers), art: { monsters: f.world?.art?.monsters ?? {} } },
      maps: rows<MapDoc>(f.maps, "maps").map(goodMap), npcs: rows<Npc>(f.npcs, "people").map(goodNpc), lore: rows<LoreEntry>(f.lore, "lore"), quests: rows<QuestLine>(f.quests, "scenes").map(goodQuest), heroes: rows<Character>(f.heroes, "heroes"),
      picture, url: (ref) => { const p = picture(ref); return p && p.data.length < 200_000 ? `data:${MIME[p.ext]};base64,${p.data.toString("base64")}` : undefined; },
    };
  }

  let j: Record<string, unknown>;
  try { j = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")) as Record<string, unknown>; } catch { throw new Error("That's neither a file with parts, a bundle, nor JSON"); }
  if (!j || typeof j !== "object") throw new Error("There's nothing in that file");
  if (j.format === PARTY_FORMAT) return lone({ heroes: readPartyFile(to.rs, j).filter((c) => c.kind === "pc") });
  if (j.format === RULESET_FORMAT || (Array.isArray(j.items) && Array.isArray(j.resolutions))) { const rs = readRulesetFile(j); return lone({ name: rs.name, rs, base: undefined, partial: false, lone: false, world: blank(rs.name, rs.id) }); }
  if (j.format === WORLD && j.world) {
    const w = j.world as World, rs = j.ruleset ? readRulesetFile(j.ruleset) : to.rs;
    // its pictures aren't in it, but on the machine it comes from they're still there
    const mine = (id: string) => { const a = assets.get(id); return a && a.worldId === w.id ? a : undefined; };
    return {
      ...lone({ lone: false }), name: String(w.name ?? called), rs, base: j.ruleset ? undefined : to.base, partial: !j.ruleset, world: { ...blank(String(w.name ?? called), rs.id), textures: Object.fromEntries(Object.entries(w.textures ?? {}).filter(([, id]) => mine(id))), triggers: goodTriggers(w.triggers), art: w.art ?? { monsters: {} } },
      maps: rows<MapDoc>(j.maps, "maps").map(goodMap), npcs: rows<Npc>(j.npcs, "people").map(goodNpc), lore: rows<LoreEntry>(j.lore, "lore"), quests: rows<QuestLine>(j.quests, "quests").map(goodQuest), heroes: rows<Character>(j.characters, "heroes").filter((c) => c.kind === "pc" && !c.draft),
      picture: (id) => { const a = mine(id); return a ? assets.read(a) : undefined; }, url: (id) => (mine(id) ? `/api/assets/${id}/file` : undefined),
    };
  }
  if (Array.isArray(j.cells)) return lone({ maps: [goodMap({ ...(j as unknown as MapDoc), id: String(j.id || "map") })] });
  if (Array.isArray(j.nodes)) return lone({ quests: [goodQuest({ ...(j as unknown as QuestLine), id: String(j.id || "quest") })] });
  const entries = Array.isArray(j.entries) ? j.entries : Array.isArray(j) ? (j as unknown[]) : undefined;
  const told = entries?.filter((e): e is LoreEntry => !!e && typeof (e as LoreEntry).title === "string");
  if (told?.length) return lone({ lore: told.map((e, i) => ({ ...e, id: String(e.id || `entry-${i}`), category: e.category ?? "custom", keys: e.keys ?? [], tags: e.tags ?? [], body: String(e.body ?? ""), visibility: e.visibility === "public" ? "public" : "dm" })) });
  throw new Error("That file holds nothing this app knows");
}
