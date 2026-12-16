// Brings single things into a world from another world or from a bundle: people,
// maps, creatures, scenes, triggers and lore. What they can't do without comes
// along (a map's creatures, what somebody knows, the items in a shop), unless
// this world has something of that name already. `plan` says what would happen,
// and `bring` does it.

import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { DO_STEPS, TERRAIN, WHEN_STEPS, itemDef, namesFrom, sayTrigger, validateRuleset, type LootTable, type LoreEntry, type MapDoc, type MonsterDef, type Npc, type QuestLine, type QuestNode, type Ruleset, type StepSpec, type Trigger, type TriggerDo, type TriggerWhen, type World } from "@tta/engine";
import type { Assets } from "../assets.ts";
import { newId, type Store } from "../db.ts";
import { MIME } from "../http.ts";
import { cleanMap } from "./export.ts";
import { layOut } from "./install.ts";
import { baseRules, type Campaign } from "./library.ts";

export const KINDS = ["people", "maps", "creatures", "scenes", "triggers", "lore"] as const;
export type Kind = (typeof KINDS)[number];

/** A world laid out for taking things from, or for putting them in. */
export interface Goods {
  name: string; world: World; rs: Ruleset; maps: MapDoc[]; npcs: Npc[]; lore: LoreEntry[]; quests: QuestLine[];
  picture: (ref: string) => { data: Buffer; ext: string; prompt?: string } | undefined;
  /** Where the workshop finds that picture. A bundle's are sent along, because
   *  their names could be guessed, and what's in a story is nobody else's business. */
  url: (ref: string) => string | undefined;
}
export interface Want { pick: Partial<Record<Kind, string[]>>; /** What else would come along, but is to stay: "maps:mp12". */ without?: string[]; /** The quest that scenes go into. */ questId?: string }
export interface Line { kind: Kind; id: string; name: string; /** "for The Mill" */ why?: string; off?: boolean }
export interface Plan {
  picked: Line[];
  /** Comes along because something else needs it. */
  along: Line[];
  /** Needed too, but there's one of that name here, which will be used. */
  here: Line[];
  /** Goes into the rules. */
  items: string[]; tables: string[];
  /** What gets lost on the way, in plain words. */
  notes: string[];
}

export function worldGoods(store: Store, assets: Assets, w: World): Goods {
  const rs = store.get<Ruleset>("ruleset", w.rulesetId);
  if (!rs) throw new Error(`${w.name} has no rule set`);
  return {
    name: w.name, world: w, rs, maps: store.list("map", w.id), npcs: store.list("npc", w.id), lore: store.list("lore", w.id), quests: store.list("quest", w.id),
    picture: (id) => { const a = assets.get(id); return a && existsSync(assets.path(a)) ? { data: readFileSync(assets.path(a)), ext: extname(a.file), prompt: a.prompt } : undefined; },
    url: (id) => `/api/assets/${id}/file`,
  };
}
/** A bundle's goods go by their keys, so a list of them stays good for a while. */
export function bundleGoods(store: Store, c: Campaign): Goods {
  const rs = c.ruleset ?? store.get<Ruleset>("ruleset", c.data.rulesetId);
  if (!rs) throw new Error(`the rule set "${c.data.rulesetId}" is missing`);
  const d = layOut(c, rs, c.key, (n) => (c.picture(n) ? n : undefined), (_kind, key) => key);
  return { name: c.data.title, world: d.world, rs, maps: d.maps, npcs: d.npcs, lore: d.lore, quests: [d.quest], picture: c.picture, url: (n) => { const p = c.picture(n); return p && p.data.length < 200_000 ? `data:${MIME[p.ext]};base64,${p.data.toString("base64")}` : undefined; } };
}

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const sameDef = (a: MonsterDef, b: MonsterDef) => JSON.stringify({ ...a, art: 0 }) === JSON.stringify({ ...b, art: 0 });
const list = (x: string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x.at(-1)}`);
const scenesOf = (g: Goods): QuestNode[] => g.quests.flatMap((q) => q.nodes);
const alike = (a: Goods, b: Goods) => baseRules(a.rs).id === baseRules(b.rs).id;

/** One thing by its kind and id, with the name people know it by. */
function thing(g: Goods, kind: Kind, id: string): { name: string } | undefined {
  switch (kind) {
    case "people": return g.npcs.find((x) => x.id === id);
    case "maps": return g.maps.find((x) => x.id === id);
    case "creatures": return g.rs.bestiary?.find((x) => x.key === id);
    case "triggers": return g.world.triggers?.find((x) => x.id === id);
    case "scenes": { const n = scenesOf(g).find((x) => x.id === id); return n && { name: n.title }; }
    case "lore": { const l = g.lore.find((x) => x.id === id); return l && { name: l.title }; }
  }
}
/** The one here that goes by the same name (creatures: by the same key). */
function twin(to: Goods, kind: Kind, id: string, name: string): string | undefined {
  switch (kind) {
    case "people": return to.npcs.find((x) => same(x.name, name))?.id;
    case "maps": return to.maps.find((x) => same(x.name, name))?.id;
    case "creatures": return to.rs.bestiary?.find((x) => x.key === id)?.key;
    case "triggers": return to.world.triggers?.find((x) => same(x.name, name))?.id;
    case "scenes": return scenesOf(to).find((x) => same(x.title, name))?.id;
    case "lore": return to.lore.find((x) => same(x.title, name))?.id;
  }
}

export interface Shelf { name: string; rules: string; /** Creatures, items and loot only fit rules built on the same ones. */ alike: boolean; goods: Record<Kind, { id: string; name: string; about: string; pic?: string; /** There's one like it here. */ here?: boolean }[]> }

/** What there is to take, seen from the world it would go to. */
export function shelf(from: Goods, to: Goods): Shelf {
  const names = namesFrom({ maps: from.maps, npcs: from.npcs, lore: from.lore, quests: from.quests, triggers: from.world.triggers ?? [], rs: from.rs, terrain: TERRAIN });
  const pic = (ref?: string) => (ref ? from.url(ref) : undefined), have = (kind: Kind, id: string, name: string) => !!twin(to, kind, id, name), art = from.world.art?.monsters ?? {};
  const by = <T extends { name: string }>(l: T[]) => l.sort((a, b) => a.name.localeCompare(b.name));
  return {
    name: from.name, rules: from.rs.name, alike: alike(from, to),
    goods: {
      people: by(from.npcs.map((n) => ({ id: n.id, name: n.name, about: n.role, pic: pic(n.token ?? n.sprite ?? n.portrait), here: have("people", n.id, n.name) }))),
      maps: by(from.maps.map((m) => ({ id: m.id, name: m.name, about: `${m.kind}, ${m.width}×${m.height}`, here: have("maps", m.id, m.name) }))),
      creatures: by((from.rs.bestiary ?? []).map((b) => ({ id: b.key, name: b.name, about: b.summary, pic: pic(art[b.key]?.token ?? art[b.key]?.sprite), here: !!to.rs.bestiary?.some((x) => x.key === b.key && sameDef(x, b)) }))),
      scenes: from.quests.flatMap((q) => q.nodes.map((n) => ({ id: n.id, name: n.title, about: from.quests.length > 1 ? `${q.title}: ${n.text}` : n.text, here: have("scenes", n.id, n.title) }))),
      triggers: (from.world.triggers ?? []).map((t) => ({ id: t.id, name: t.name, about: sayTrigger(t, names).when, here: have("triggers", t.id, t.name) })),
      lore: by(from.lore.map((l) => ({ id: l.id, name: l.title, about: l.body, here: have("lore", l.id, l.title) }))),
    },
  };
}

// ------------------------------------------------------------------ what comes along

/** The plan, and for `bring` what each reference turns into. */
function work(from: Goods, to: Goods, want: Want): Plan & { take: Map<string, Line>; use: Map<string, string>; newItems: Map<string, Ruleset["items"][number]>; newTables: Map<string, LootTable> } {
  const out: Plan = { picked: [], along: [], here: [], items: [], tables: [], notes: [] }, fits = alike(from, to);
  const take = new Map<string, Line>(), use = new Map<string, string>(), newItems = new Map<string, Ruleset["items"][number]>(), newTables = new Map<string, LootTable>(), without = new Set(want.without ?? []), notes = new Set<string>(), lost = new Map<readonly [one: string, more: string], Set<string>>();
  const queue: [Kind, string][] = [];
  const lose = (what: string, why: readonly [string, string]) => { const s = lost.get(why) ?? new Set(); s.add(what); lost.set(why, s); };
  const OTHER = [`belongs to other rules (${from.rs.name}) and stays behind`, `belong to other rules (${from.rs.name}) and stay behind`] as const;
  const MONEY = ["has a shop with prices in money that isn't used here, so the goods stay behind", "have shops with prices in money that isn't used here, so the goods stay behind"] as const;
  const ROLL = ["needs a skill that isn't in these rules, and stays behind", "need skills that aren't in these rules, and stay behind"] as const;

  for (const kind of KINDS) for (const id of new Set(want.pick?.[kind] ?? [])) {
    const x = thing(from, kind, id);
    if (!x) throw new Error(`${from.name} has no such thing any more. Choose again`);
    if (kind === "creatures" && !fits) { lose(x.name, OTHER); continue; }
    const line = { kind, id, name: x.name };
    const old = kind === "creatures" && to.rs.bestiary?.find((b) => b.key === id);
    if (old && sameDef(old, from.rs.bestiary!.find((b) => b.key === id)!)) { use.set(`${kind}:${id}`, id); out.here.push(line); continue; }
    take.set(`${kind}:${id}`, line);
    out.picked.push(line);
    queue.push([kind, id]);
  }
  const need = (kind: Kind, id: string | undefined, why: string) => {
    const key = `${kind}:${id}`;
    if (!id || take.has(key) || use.has(key)) return;
    const x = thing(from, kind, id);
    if (!x) return;
    const line: Line = { kind, id, name: x.name, why }, have = twin(to, kind, id, x.name);
    if (have) { use.set(key, have); out.here.push(line); return; }
    if (kind === "creatures" && !fits) { lose(x.name, OTHER); return; }
    if (kind === "scenes") { notes.add(`The trigger "${why}" needs the scene "${x.name}". Take that too, or the trigger comes switched off until you choose another scene for it.`); return; }
    if (without.has(key)) { if (!out.along.some((l) => l.kind === kind && l.id === id)) out.along.push({ ...line, off: true }); return; }
    take.set(key, line);
    out.along.push(line);
    queue.push([kind, id]);
  };
  const item = (key: string | undefined) => {
    if (!key || newItems.has(key) || itemDef(to.rs, { key, name: key })) return;
    const def = itemDef(from.rs, { key, name: key });
    if (def && fits) newItems.set(key, def); else if (def) lose(def.name, OTHER);
  };
  const table = (key: string | undefined) => {
    if (!key || newTables.has(key) || to.rs.lootTables.some((t) => t.key === key)) return;
    const t = from.rs.lootTables.find((x) => x.key === key);
    if (!t) return;
    if (!fits) { lose(`the loot table "${t.name}"`, OTHER); return; }
    newTables.set(key, t);
    for (const e of t.entries) { item(e.item); table(e.table); }
  };

  /** Whatever makes a group or a countdown: a map it stands on, a trigger that starts it. */
  const maker = (what: "group" | "timer", name: string, why: string) => {
    const makes = (g: Goods): [Kind, string][] => [
      ...(what === "group" ? g.maps.filter((m) => m.tokens.some((t) => same(t.group, name))).map((m): [Kind, string] => ["maps", m.id]) : []),
      ...(g.world.triggers ?? []).filter((t) => t.do.some((s) => (what === "group" ? s.k === "spawn" && same(s.group, name) : s.k === "timer" && !!s.seconds && same(s.timer, name)))).map((t): [Kind, string] => ["triggers", t.id]),
    ];
    const there = makes(from);
    if (there[0] && !makes(to).length && !there.some(([k, id]) => take.has(`${k}:${id}`))) need(...there[0], why);
  };

  while (queue.length) {
    const [kind, id] = queue.shift()!;
    if (kind === "people") {
      const n = from.npcs.find((x) => x.id === id)!;
      for (const l of from.lore) if (n.knows.includes(l.id) || l.knownBy?.includes(n.id)) need("lore", l.id, n.name);
      for (const s of n.shop ?? []) if (to.rs.currency.some((c) => c.key === s.currency)) item(s.item); else lose(n.name, MONEY);
      if (n.recruit && !to.rs.classes?.some((c) => c.key === n.recruit!.classKey)) notes.add(`${n.name} can't join the party here: these rules have no calling "${n.recruit.classKey}".`); else item(n.recruit?.item);
    }
    if (kind === "maps") {
      const m = from.maps.find((x) => x.id === id)!;
      for (const t of m.tokens) { if (t.charId) continue; if (t.npcId) need("people", t.npcId, m.name); else if (t.monster) need("creatures", t.monster, m.name); }
      for (const o of m.objects) if (o.type === "chest") table(String(o.props.lootTable ?? ""));
    }
    if (kind === "scenes") {
      const n = scenesOf(from).find((x) => x.id === id)!;
      for (const x of n.npcIds) need("people", x, n.title);
      need("maps", n.mapId, n.title);
      for (const x of n.onEnter.revealLore ?? []) need("lore", x, n.title);
      for (const x of [...(n.onEnter.items ?? []), ...(n.encounter?.items ?? []), ...(n.checks ?? []).flatMap((c) => c.success.items ?? [])]) item(x.item);
      table(n.onEnter.lootTable);
      for (const x of n.encounter?.monsters ?? []) need("creatures", x.key, n.title);
      for (const c of n.checks ?? []) if (!rolls(to.rs, c.skill)) lose(`"${c.label}"`, ROLL);
    }
    if (kind === "triggers") {
      const t = from.world.triggers!.find((x) => x.id === id)!;
      need("maps", t.map, t.name);
      each(t, (type, v) => {
        if (type === "map") need("maps", v as string, t.name);
        if (type === "npc") need("people", v as string, t.name);
        if (type === "lore") need("lore", v as string, t.name);
        if (type === "scene") need("scenes", v as string, t.name);
        if (type === "trigger") need("triggers", v as string, t.name);
        if (type === "creature" || type === "what") need("creatures", v as string, t.name);
        if (type === "what" || type === "group") maker("group", v as string, t.name);
        if (type === "timer") maker("timer", v as string, t.name);
        if (type === "creatures") for (const c of v as { key: string }[]) need("creatures", c.key, t.name);
        if (type === "item") item(v as string);
        if (type === "items") for (const i of v as { item: string }[]) item(i.item);
      });
    }
  }
  for (const [why, what] of lost) notes.add(`${list([...what])} ${why[what.size > 1 ? 1 : 0]}.`);
  out.items = [...newItems.values()].map((i) => i.name);
  out.tables = [...newTables.values()].map((t) => t.name);
  out.notes = [...notes];
  return { ...out, take, use, newItems, newTables };
}

export function plan(from: Goods, to: Goods, want: Want): Plan { const { picked, along, here, items, tables, notes } = work(from, to, want); return { picked, along, here, items, tables, notes }; }

const rolls = (rs: Ruleset, skill: string) => [...rs.skills, ...rs.abilities, ...rs.stats].some((x) => x.key === skill);
/** Every filled-in field of a trigger's conditions and actions, with its type. */
function each(t: Trigger, f: (type: string, value: unknown) => void): void {
  const go = (specs: StepSpec[], steps: unknown[]) => { for (const s of steps as Record<string, unknown>[]) for (const x of specs.find((k) => k.k === s.k)?.fields ?? []) if (s[x.key] !== undefined && s[x.key] !== "") f(x.type, s[x.key]); };
  go(WHEN_STEPS, t.when); go(DO_STEPS, t.do);
}

// ------------------------------------------------------------------ doing it

export interface Brought { world: World; made: Partial<Record<Kind, string[]>>; questId?: string; plan: Plan; /** The world plays by a copy of its rules now, because others use the same ones. */ ownRules: boolean }

export function bring(store: Store, assets: Assets, from: Goods, to: Goods, want: Want, shared: boolean): Brought {
  const p = work(from, to, want), taken = (kind: Kind) => [...p.take.values()].filter((l) => l.kind === kind), worldId = to.world.id;
  if (!p.take.size && !p.here.length) throw new Error(p.notes[0] ?? "Choose something first");
  const made: Brought["made"] = {}, ids = new Map(p.use), PREFIX = { people: "np", maps: "mp", scenes: "qn", triggers: "tr", lore: "lo", creatures: "" };
  const world = structuredClone(to.world), rs = structuredClone(to.rs), madeUp = new Set((rs.bestiary ?? []).map((b) => b.key));
  for (const [key, l] of p.take) {
    let id = newId(PREFIX[l.kind]);
    if (l.kind === "creatures") { id = l.id; for (let i = 2; madeUp.has(id); i++) id = `${l.id}-${i}`; madeUp.add(id); }
    ids.set(key, id);
    (made[l.kind] ??= []).push(id);
  }
  const ref = (kind: Kind, id: string | undefined) => (id ? ids.get(`${kind}:${id}`) : undefined), refs = (kind: Kind, l: string[] | undefined) => (l ?? []).flatMap((x) => ref(kind, x) ?? []);
  const hasItem = (key: string) => !!itemDef(rs, { key, name: key });

  // pictures are copied, so that either side can change or delete its own
  const copied = new Map<string, string | undefined>();
  const pic = (r: string | undefined, title: string, kind: "portrait" | "texture" = "portrait", as?: string): string | undefined => {
    if (!r) return undefined;
    if (!copied.has(r)) { const x = from.picture(r); copied.set(r, x && assets.addBuffer(x.data, x.ext, { worldId, kind, title, source: "forge", tags: [kind, "brought in"], prompt: x.prompt, ref: as }).id); }
    return copied.get(r);
  };

  // ---- rules: creatures, items, loot
  const creatures = taken("creatures").map((l): MonsterDef => { const b = structuredClone(from.rs.bestiary!.find((x) => x.key === l.id)!), key = ref("creatures", l.id)!; return { ...b, key, name: key === l.id ? b.name : `${b.name} (${from.name})`, art: undefined }; });
  rs.bestiary = [...(rs.bestiary ?? []), ...creatures];
  rs.items.push(...structuredClone([...p.newItems.values()]));
  rs.lootTables.push(...structuredClone([...p.newTables.values()]));
  let ownRules = false;
  if (creatures.length || p.newItems.size || p.newTables.size) {
    const v = validateRuleset(rs);
    if (!v.ok) throw new Error(`These rules can't take that in: ${v.errors.slice(0, 3).join("; ")}`);
    if (rs.license === "CC-BY-4.0" && !/modified/i.test(rs.attribution ?? "")) rs.attribution = `${rs.attribution ?? ""} Modified with Table Top Assistant.`.trim();
    if (shared) { ownRules = true; rs.id = `${rs.id}-${Date.now().toString(36)}`; rs.name = `${rs.name.replace(/ \(.*\)$/, "")} (${world.name})`; world.rulesetId = rs.id; }
  }
  for (const l of [...taken("creatures"), ...p.here.filter((x) => x.kind === "creatures")]) {
    const key = ref("creatures", l.id)!, art = from.world.art?.monsters[l.id], have = world.art?.monsters[key];
    if (have?.sprite || have?.token || !(art?.sprite || art?.token)) continue;
    world.art = { ...world.art, monsters: { ...world.art?.monsters, [key]: { sprite: pic(art.sprite, l.name), token: pic(art.token, `${l.name} (token)`) } } };
  }

  // ---- lore and people
  const docs: { lore: LoreEntry[]; npc: Npc[]; map: MapDoc[] } = { lore: [], npc: [], map: [] };
  for (const l of taken("lore")) { const x = from.lore.find((k) => k.id === l.id)!; docs.lore.push({ ...structuredClone(x), id: ref("lore", x.id)!, worldId, knownBy: refs("people", x.knownBy), links: refs("lore", x.links), updated: 0 }); }
  for (const l of taken("people")) {
    const { mesh: _m, parleyId: _p, parleyScenarioId: _s, bond: _b, ...n } = structuredClone(from.npcs.find((k) => k.id === l.id)!);
    const shop = n.shop?.filter((s) => hasItem(s.item) && rs.currency.some((c) => c.key === s.currency)), sprite = pic(n.sprite ?? n.portrait, n.name);
    docs.npc.push({
      ...n, id: ref("people", n.id)!, worldId, known: false, knows: [...new Set([...refs("lore", n.knows), ...from.lore.filter((x) => x.knownBy?.includes(n.id)).flatMap((x) => ref("lore", x.id) ?? [])])],
      shop: shop?.length ? shop : undefined, recruit: n.recruit && rs.classes?.some((c) => c.key === n.recruit!.classKey) ? n.recruit : undefined, sprite, portrait: pic(n.portrait, n.name) ?? sprite, token: pic(n.token, `${n.name} (token)`), updated: 0,
    });
  }

  // ---- maps, with who stands on them and the ground they're painted with
  const person = (id: string) => docs.npc.find((n) => n.id === id) ?? to.npcs.find((n) => n.id === id);
  for (const l of taken("maps")) {
    const src = from.maps.find((k) => k.id === l.id)!, m = cleanMap({ ...src, tokens: src.tokens.filter((t) => (t.npcId ? ref("people", t.npcId) : !t.monster || ref("creatures", t.monster))) }, (id) => ref("people", id)!);
    for (const t of m.tokens) { if (t.monster) { t.monster = ref("creatures", t.monster)!; t.image = world.art?.monsters[t.monster]?.token; } if (t.npcId) { const n = person(t.npcId); t.image = n?.token; t.name = n?.name ?? t.name; } }
    for (const o of m.objects) if (o.type === "chest" && !rs.lootTables.some((t) => t.key === o.props.lootTable)) o.props.lootTable = rs.lootTables.some((t) => t.key === "chest-common") ? "chest-common" : rs.lootTables[0]?.key;
    docs.map.push({ ...m, id: ref("maps", l.id)!, worldId, updated: 0 });
    const ground = new Set(m.cells);
    for (const t of m.terrain) if (ground.has(t.code) && !world.textures[t.key]) { const id = pic(from.world.textures[t.key], t.name, "texture", t.key); if (id) world.textures[t.key] = id; }
  }

  // ---- scenes, below what the quest has already
  let quest: QuestLine | undefined;
  const scenes = taken("scenes");
  if (scenes.length) {
    const first = from.quests.find((q) => q.nodes.some((n) => n.id === scenes[0]!.id))!, into = to.quests.find((q) => q.id === want.questId) ?? to.quests.find((q) => q.state.status === "active") ?? to.quests[0];
    quest = into ? structuredClone(into) : { id: newId("qs"), worldId, title: first.title, summary: first.summary, nodes: [], edges: [], state: { current: [], visited: [], status: "draft" }, updated: 0 };
    const nodes = scenesOf(from).filter((n) => p.take.has(`scenes:${n.id}`)), begun = quest.nodes.some((n) => n.type === "start");
    const dx = 80 - Math.min(...nodes.map((n) => n.x)), dy = (quest.nodes.length ? Math.max(...quest.nodes.map((n) => n.y)) + 190 : 80) - Math.min(...nodes.map((n) => n.y));
    const goods = <T extends { item: string }>(x: T[] | undefined) => { const l = x?.filter((i) => hasItem(i.item)); return l?.length ? l : undefined; };
    for (const n of structuredClone(nodes)) {
      const foes = n.encounter?.monsters.flatMap((m) => { const key = ref("creatures", m.key); return key ? [{ ...m, key }] : []; });
      quest.nodes.push({
        ...n, id: ref("scenes", n.id)!, type: n.type === "start" && begun ? "scene" : n.type, npcIds: refs("people", n.npcIds), mapId: ref("maps", n.mapId), x: n.x + dx, y: n.y + dy,
        onEnter: { ...n.onEnter, revealLore: refs("lore", n.onEnter.revealLore), items: goods(n.onEnter.items), lootTable: rs.lootTables.some((t) => t.key === n.onEnter.lootTable) ? n.onEnter.lootTable : undefined },
        checks: n.checks?.filter((c) => rolls(rs, c.skill)).map((c) => ({ ...c, success: { ...c.success, items: goods(c.success.items) } })), encounter: foes?.length ? { ...n.encounter!, monsters: foes, items: goods(n.encounter!.items) } : undefined,
      });
    }
    for (const e of from.quests.flatMap((q) => q.edges)) { const a = p.take.has(`scenes:${e.from}`) && ref("scenes", e.from), b = p.take.has(`scenes:${e.to}`) && ref("scenes", e.to); if (a && b) quest.edges.push({ ...e, id: newId("qe"), from: a, to: b }); }
  }

  // ---- triggers: those that lost something are off until somebody has had a look
  const coins = new Set(rs.currency.map((c) => c.key));
  const triggers = taken("triggers").map((l): Trigger => {
    const t = structuredClone(from.world.triggers!.find((x) => x.id === l.id)!);
    let torn = false, less = false;
    const swap = <T extends TriggerWhen | TriggerDo>(specs: StepSpec[], step: T): T => {
      const s = step as unknown as Record<string, unknown>, id = (key: string, kind: Kind) => { const v = ref(kind, s[key] as string); if (!v) { torn = true; s[key] = ""; } else s[key] = v; };
      for (const x of specs.find((k) => k.k === step.k)?.fields ?? []) {
        const v = s[x.key];
        if (v === undefined || v === "") continue;
        if (x.type === "map") id(x.key, "maps");
        if (x.type === "npc") id(x.key, "people");
        if (x.type === "lore") id(x.key, "lore");
        if (x.type === "scene") id(x.key, "scenes");
        if (x.type === "trigger") id(x.key, "triggers");
        if (x.type === "creature") id(x.key, "creatures");
        if (x.type === "what" && from.rs.bestiary?.some((b) => b.key === v)) id(x.key, "creatures"); // a group keeps its name
        if (x.type === "item" && !hasItem(String(v))) { torn = true; s[x.key] = ""; }
        if (x.type === "items") { const all = v as { item: string }[], l2 = all.filter((i) => hasItem(i.item)); if (l2.length < all.length) less = true; s[x.key] = l2.length ? l2 : undefined; }
        if (x.type === "creatures") { const all = v as { key: string }[], l2 = all.flatMap((c) => { const key = ref("creatures", c.key); return key ? [{ ...c, key }] : []; }); if (l2.length < all.length) { less = true; torn ||= !l2.length && !s.group; } s[x.key] = l2.length ? l2 : undefined; }
        if (x.type === "coins") { const all = Object.entries(v as object), l2 = all.filter(([k]) => coins.has(k)); if (l2.length < all.length) less = true; s[x.key] = l2.length ? Object.fromEntries(l2) : undefined; }
      }
      return step;
    };
    const when = t.when.map((w) => swap(WHEN_STEPS, w)), does = t.do.map((d) => swap(DO_STEPS, d)), map = ref("maps", t.map);
    if (t.map && !map) torn = true;
    if (less && !torn) p.notes.push(`The trigger "${t.name}" does a little less here: some of its items, money or creatures aren't in these rules.`);
    if (torn && !p.notes.some((n) => n.startsWith(`The trigger "${t.name}" needs the scene`))) p.notes.push(`The trigger "${t.name}" lost something on the way. It's switched off until you've filled the gap.`);
    return { ...t, id: ref("triggers", t.id)!, on: t.on && !torn, map, when, do: does };
  });
  if (triggers.length) world.triggers = [...(world.triggers ?? []), ...triggers];

  // everything fits together, so now it's kept
  if (creatures.length || p.newItems.size || p.newTables.size) store.put("ruleset", rs as Ruleset & { updated?: number });
  for (const x of docs.lore) store.put("lore", x);
  for (const x of docs.npc) store.put("npc", x);
  for (const x of docs.map) store.put("map", x);
  if (quest) store.put("quest", quest);
  store.put("world", world);
  const { picked, along, here, items, tables, notes } = p;
  return { world, made, questId: quest?.id, plan: { picked, along, here, items, tables, notes }, ownRules };
}
