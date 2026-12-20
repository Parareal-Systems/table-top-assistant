// Reads a campaign the way the app will, and says in plain words what doesn't
// add up, so mistakes show at build time and not in the middle of an evening.

import { TERRAIN, stockKeys, checkQuest, closest, checkTriggers, createCharacter, findArea, generateMap, itemDef, placeUnits, testFlags, validateRuleset, type MapDoc, type Ruleset, type Trigger } from "@tta/engine";
import type { CampaignData, CampaignMap } from "./types.ts";
import { spawnCells } from "../triggers.ts";
import { FX, isBreeze, isShared } from "../voices.ts";

export interface Report { errors: string[]; warnings: string[]; maps: Map<string, MapDoc> }
const KINDS = ["dungeon", "cave", "overland", "town", "wilds", "battlefield", "blank"], GRIDS = ["hex", "square", "none"];

/** A map as the app will use it. `rs` is needed for the creatures on it; what
 *  can't be placed goes into `wrong`. */
export function buildMap(m: CampaignMap, worldId: string, rs?: Ruleset, wrong: string[] = []): MapDoc {
  const map: MapDoc = m.doc ? { ...structuredClone(m.doc), id: "", worldId, name: m.name || m.doc.name } : generateMap(m.kind, { seed: m.seed, name: m.name, worldId, width: m.width, height: m.height, grid: m.grid ?? rs?.grid.type ?? "hex", ...(m.theme ? { theme: m.theme } : {}) } as Parameters<typeof generateMap>[1]);
  for (const [from, to] of Object.entries(m.rename ?? {})) {
    for (const r of map.rooms) if (r.name === from) r.name = to;
    for (const o of map.objects) if (o.name === from) o.name = to;
  }
  (m.chests ?? []).forEach((c, i) => {
    const want = c.at.toLowerCase(), rm = map.rooms.find((r) => r.name?.toLowerCase().includes(want) || r.kind === want), o = map.objects.find((x) => x.name?.toLowerCase().includes(want));
    const at = rm ? { x: Math.floor(rm.x + rm.w / 2), y: Math.floor(rm.y + rm.h / 2) } : o ?? { x: Math.floor(map.width / 2), y: Math.floor(map.height / 2) };
    const free = (x: number, y: number) => TERRAIN.some((t) => t.code === map.cells[y * map.width + x] && !t.blocksMove) && !map.objects.some((x2) => x2.x === x && x2.y === y);
    const p = closest(map, at, (x, y) => (x !== at.x || y !== at.y) && free(x, y));
    if (p) map.objects.push({ id: `chest-own-${i + 1}`, type: "chest", x: p.x, y: p.y, name: c.name, props: { lootTable: c.loot, seed: `${m.seed}/own-chest/${i + 1}`, opened: false, locked: !!c.locked, trapped: false, lockDc: c.locked ?? 10 }, ...(c.hidden ? { hidden: true } : {}) });
  });
  for (const a of m.areas ?? []) {
    let { x, y, w, h } = a;
    if (a.around) {
      const p = findArea(map, a.around), by = a.radius ?? 1;
      if (!p) { wrong.push(`location "${a.name}": there is no place called "${a.around}"`); continue; }
      [x, y, w, h] = [p.x - by, p.y - by, p.w + by * 2, p.h + by * 2];
    }
    if (!a.name || x === undefined || y === undefined) { wrong.push(`location "${a.name ?? ""}": give it a name and x, y, w and h, or a place to be \`around\``); continue; }
    const left = Math.max(0, x), top = Math.max(0, y);
    map.rooms.push({ name: a.name, kind: "location", drawn: true, x: left, y: top, w: Math.max(1, Math.min(map.width, x + (w ?? 3)) - left), h: Math.max(1, Math.min(map.height, y + (h ?? 3)) - top) });
  }
  (m.units ?? []).forEach((u, i) => {
    const what = `unit ${i + 1}${u.creature || u.npc ? ` (${u.creature ?? u.npc})` : ""}`, n = Math.min(30, Math.max(1, u.count ?? 1));
    if (u.at && !findArea(map, u.at)) { wrong.push(`${what}: there is no place called "${u.at}"`); return; }
    const cells = u.x !== undefined && u.y !== undefined ? [{ x: u.x, y: u.y }, ...(n > 1 ? spawnCells({ ...map, rooms: [{ x: u.x - 1, y: u.y - 1, w: 3, h: 3, name: "here", drawn: true }], objects: map.objects }, "here", n - 1) : [])] : spawnCells(map, u.at, n);
    if (u.npc) { const p = cells[0]; if (p) map.tokens.push({ id: `own-npc-${i}`, name: u.name ?? u.npc, x: p.x, y: p.y, size: 1, color: "#5fb3a3", kind: "npc", npcId: u.npc, ...(u.hidden ? { hidden: true } : {}) }); return; }
    const def = rs?.bestiary?.find((b) => b.key === u.creature);
    if (!def) { if (rs) wrong.push(`${what}: there is no creature "${u.creature ?? ""}" (${(rs.bestiary ?? []).map((b) => b.key).join(", ")})`); return; }
    placeUnits(map, def, cells, { id: (k) => `own-${i}-${k}`, group: u.group, side: u.side, watch: u.watch, hidden: u.hidden, name: u.name });
  });
  return map;
}

/** Triggers as the engine wants them: what may be left out in a file, filled in. */
export const fullTriggers = (c: CampaignData): Trigger[] => (c.triggers ?? []).map((t) => ({ ...t, on: t.on ?? true, when: t.when ?? [], do: t.do ?? [] }));

/** Names a scene can use in `arriveAt` and an encounter's `at`. */
export const places = (map: MapDoc): string[] => [...new Set([...map.rooms.flatMap((r) => [r.name ?? "", r.kind ?? ""]), ...map.objects.map((o) => o.name ?? "")].filter(Boolean))];

export function checkCampaign(c: CampaignData, rs: Ruleset): Report {
  const errors: string[] = [], warnings: string[] = [], maps = new Map<string, MapDoc>();
  const err = (where: string, what: string) => errors.push(`${where}: ${what}`), warn = (where: string, what: string) => warnings.push(`${where}: ${what}`);
  for (const k of ["key", "title", "rulesetId", "seed"] as const) if (!c[k]) err("campaign", `"${k}" is missing`);
  for (const k of ["maps", "lore", "npcs", "heroes", "tales"] as const) if (!Array.isArray(c[k])) { err("campaign", `"${k}" must be a list`); return { errors, warnings, maps }; }
  if (!c.quest || !Array.isArray(c.quest.nodes) || !Array.isArray(c.quest.edges)) { err("quest", "it needs scenes and links"); return { errors, warnings, maps }; }
  const v = validateRuleset(rs);
  for (const e of v.errors) err("rules", e);
  if (v.errors.length) return { errors, warnings, maps };

  const twice = (where: string, keys: string[]) => { for (const k of new Set(keys.filter((x, i) => keys.indexOf(x) !== i))) err(where, `"${k}" is used twice`); };
  twice("maps", c.maps.map((m) => m.key)); twice("lore", c.lore.map((l) => l.key)); twice("people", c.npcs.map((n) => n.key)); twice("players", c.heroes.map((h) => h.key)); twice("scenes", c.quest.nodes.map((n) => n.id));
  const npcs = new Set(c.npcs.map((n) => n.key)), lore = new Set(c.lore.map((l) => l.key)), coins = new Set(rs.currency.map((x) => x.key)), classes = new Set((rs.classes ?? []).map((x) => x.key));
  const item = (where: string, k: string) => { if (!itemDef(rs, { key: k, name: k })) err(where, `there is no item "${k}"`); };
  const flags = (where: string, x?: string) => { if (x) try { testFlags(x, []); } catch (e) { err(where, `can't read the condition "${x}" (${(e as Error).message})`); } };
  const named = (where: string, l?: string[]) => { for (const f of l ?? []) if (!/^[A-Za-z_][\w.]*(-+\w[\w.]*)*$/.test(f)) warn(where, `no condition can ask for the flag "${f}": use only letters, digits, _ and -, like "${f.trim().replace(/[^\w.-]+/g, "_").replace(/^(?=[\d.-])/, "_").replace(/-+$/, "")}"`); };
  const table = (where: string, k?: string) => { if (k && !rs.lootTables.some((t) => t.key === k)) err(where, `there is no loot table "${k}"`); };

  const stores = new Set(stockKeys(rs)), stock = (where: string, by: Record<string, number> | undefined) => { for (const k of Object.keys(by ?? {})) if (!stores.has(k)) err(where, rs.survival ? `there is no supply or track "${k}" (${[...stores].join(", ")})` : `it changes "${k}", but these rules have no survival part`); };

  for (const m of c.maps) {
    const at = `map ${m.key}`;
    if (!KINDS.includes(m.kind)) { err(at, `kind must be one of ${KINDS.join(", ")}`); continue; }
    if (m.grid && !GRIDS.includes(m.grid)) { err(at, `grid must be one of ${GRIDS.join(", ")}`); continue; }
    if (!(m.width >= 12 && m.height >= 12 && m.width <= 200 && m.height <= 200)) { err(at, "width and height must be 12 to 200"); continue; }
    for (const x of m.chests ?? []) { table(`${at}, chest "${x.name}"`, x.loot); if (!x.at || !x.name) err(at, "each chest needs a name and a place (`at`)"); }
    try {
      const before = places(buildMap({ ...m, rename: undefined, areas: undefined, units: undefined }, "check")), wrong: string[] = [];
      for (const from of Object.keys(m.rename ?? {})) if (!before.includes(from)) warn(at, `nothing is called "${from}", so it can't be renamed. Places here: ${before.slice(0, 14).join(", ")}`);
      const map = buildMap(m, "check", rs, wrong);
      for (const x of wrong) err(at, x);
      for (const t of map.tokens) if (t.npcId && !npcs.has(t.npcId)) err(at, `"${t.npcId}" stands there, but isn't one of the people`);
      twice(`${at}, locations`, map.rooms.filter((r) => r.drawn).map((r) => r.name!.toLowerCase()));
      maps.set(m.key, map);
    } catch (e) { err(at, (e as Error).message); }
  }
  for (const l of c.lore) { if (!l.title || !l.body) err(`lore ${l.key}`, "needs a title and a body"); for (const k of l.knownBy ?? []) if (!npcs.has(k)) err(`lore ${l.key}`, `knownBy names "${k}", who isn't in the campaign`); }
  for (const n of c.npcs) {
    const at = `person ${n.key}`;
    if (!n.name) err(at, "has no name");
    if (!n.greeting) warn(at, "has no greeting, so they open with \"Yes?\"");
    if (n.voice && !isBreeze(n.voice)) err(at, `"${n.voice}" isn't a Breeze voice; they look like "breeze: Warm_Low"`);
    else if (n.voice && !isShared(n.voice)) warn(at, `"${n.voice}" is a voice that only some tables have; the others pick one that suits them`);
    for (const f of n.fx && n.fx !== "none" ? n.fx.split("+") : []) if (!FX.includes(f)) err(at, `there is no voice effect "${f}" (${FX.join(", ")})`);
    for (const k of n.knows ?? []) if (!lore.has(k)) err(at, `knows "${k}", which isn't in the lore`);
    for (const x of n.shop ?? []) { item(`${at}, shop`, x.item); if (!coins.has(x.currency)) err(`${at}, shop`, `"${x.currency}" isn't money here (${[...coins].join(", ")})`); }
    twice(`${at}, topics`, (n.topics ?? []).map((t) => t.key));
    for (const t of n.topics ?? []) { if (!t.ask || !t.reply) err(`${at}, topic ${t.key}`, "needs an ask and a reply"); flags(`${at}, topic ${t.key}`, t.when); }
    const r = n.recruit;
    if (r) {
      if (!classes.has(r.classKey)) err(`${at}, recruit`, `there is no calling "${r.classKey}" (${[...classes].join(", ")})`);
      if (r.item) item(`${at}, recruit`, r.item);
      flags(`${at}, recruit`, r.met);
      for (const k of ["need", "task", "give", "joinLine", "thanks"] as const) if (!r[k]) err(`${at}, recruit`, `"${k}" is missing`);
      if (!n.topics?.some((t) => t.reveals)) warn(at, "can be recruited, but no topic reveals what they need (give one `reveals: true`)");
      if (r.item && !gives(c, r.item) && !rs.survival?.recipes?.some((x) => x.item === r.item)) warn(at, `needs "${r.item}", but nothing in the story gives it`);
    }
  }
  for (const h of c.heroes) {
    const at = `player ${h.name || h.key}`;
    if (!classes.has(h.classKey)) { err(at, `there is no calling "${h.classKey}" (${[...classes].join(", ")})`); continue; }
    for (const x of h.items ?? []) item(at, typeof x === "string" ? x : x.item);
    if (!h.document) try { createCharacter(rs, { ...h, worldId: "check" }, "check"); } catch (e) { err(at, (e as Error).message); }
  }
  if (!c.heroes.length) warn("players", "there are no ready-made heroes, so everybody builds their own");

  const q = c.quest;
  for (const e of checkQuest({ id: "q", worldId: "w", title: q.title, summary: q.summary, state: { current: [], visited: [], status: "draft" }, updated: 0, nodes: q.nodes.map((n) => ({ id: n.id, type: n.type, title: n.title, text: n.text, dmNotes: "", npcIds: [], onEnter: {}, x: 0, y: 0 })), edges: q.edges.map(([from, to, label, condition], i) => ({ id: String(i), from, to, label, condition: condition ?? "" })) })) err("quest", e);
  if (!q.nodes.some((n) => n.type === "start")) err("quest", "one scene must have type \"start\"");
  for (const [from, to, , when] of q.edges) flags(`link ${from} to ${to}`, when);
  for (const n of q.nodes) {
    const at = `scene ${n.id}`;
    for (const k of n.npcs ?? []) if (!npcs.has(k)) err(at, `"${k}" isn't one of the people`);
    for (const k of n.enter?.revealLore ?? []) if (!lore.has(k)) err(at, `reveals "${k}", which isn't in the lore`);
    for (const x of n.enter?.items ?? []) item(at, x.item);
    table(at, n.enter?.lootTable);
    stock(at, n.enter?.stock);
    named(at, n.enter?.setFlags); named(at, n.encounter?.setFlags);
    if (n.enter?.journey !== undefined && !(n.enter.journey >= 0 && n.enter.journey <= 30)) err(at, "a journey takes 0 to 30 days");
    if (n.map && !c.maps.some((m) => m.key === n.map)) err(at, `there is no map "${n.map}"`);
    const here = n.map ? maps.get(n.map) : undefined, names = here ? places(here) : [];
    const stands = (p: string) => names.some((x) => x.toLowerCase().includes(p.toLowerCase()));
    for (const p of [n.arriveAt, n.encounter?.at]) if (p && here && !stands(p)) warn(at, `map ${n.map} has no place called "${p}". Places there: ${names.slice(0, 14).join(", ")}`);
    twice(`${at}, checks`, (n.checks ?? []).map((k) => k.id));
    for (const k of n.checks ?? []) {
      if (!rs.skills.some((x) => x.key === k.skill) && !rs.abilities.some((x) => x.key === k.skill) && !rs.stats.some((x) => x.key === k.skill)) err(`${at}, check ${k.id}`, `there is no skill "${k.skill}" (${rs.skills.map((x) => x.key).join(", ")})`);
      if (!k.success?.text || !k.failure?.text) err(`${at}, check ${k.id}`, "say what happens on success and on failure");
      for (const x of k.success?.items ?? []) item(`${at}, check ${k.id}`, x.item);
      flags(`${at}, check ${k.id}`, k.when);
      named(`${at}, check ${k.id}`, k.success?.setFlags); named(`${at}, check ${k.id}`, k.failure?.setFlags);
      stock(`${at}, check ${k.id}`, k.success?.stock); stock(`${at}, check ${k.id}`, k.failure?.stock);
      for (const x of k.failure?.conditions ?? []) if (!rs.conditions.some((y) => y.key === x)) err(`${at}, check ${k.id}`, `there is no condition "${x}" (${rs.conditions.map((y) => y.key).join(", ")})`);
    }
    const e = n.encounter;
    if (e) {
      if (!e.monsters?.length) err(`${at}, encounter`, "has no monsters");
      for (const m of e.monsters ?? []) if (!rs.bestiary?.some((b) => b.key === m.key)) err(`${at}, encounter`, `there is no creature "${m.key}" (${(rs.bestiary ?? []).map((b) => b.key).join(", ")})`);
      for (const x of e.items ?? []) item(`${at}, encounter`, x.item);
      if (!n.map) warn(at, "has a fight but no map of its own, so it happens wherever the party is");
    }
  }
  const t = checkTriggers({ maps: c.maps.map((m) => ({ id: m.key, doc: maps.get(m.key) })), npcs: c.npcs.map((n) => ({ id: n.key, topics: n.topics })), lore: c.lore.map((l) => ({ id: l.key })), scenes: q.nodes.map((n) => ({ id: n.id })), triggers: fullTriggers(c), rs, terrain: TERRAIN });
  errors.push(...t.errors); warnings.push(...t.warnings);
  return { errors, warnings, maps };
}

function gives(c: CampaignData, key: string): boolean {
  return c.quest.nodes.some((n) => [...(n.enter?.items ?? []), ...(n.encounter?.items ?? []), ...(n.checks ?? []).flatMap((k) => k.success?.items ?? [])].some((x) => x.item === key)) || fullTriggers(c).some((t) => t.do.some((d) => (d.k === "give" || d.k === "fight") && d.items?.some((x) => x.item === key))) || c.npcs.some((n) => n.shop?.some((x) => x.item === key));
}
