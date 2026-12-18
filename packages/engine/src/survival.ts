// Survival: a camp with stores that run down, days that go by, and a road that
// wears people out. The rules say what there is (SurvivalDef), a world keeps how
// it stands (CampState), and this works out what a day, a night, a journey or a
// building does to both the camp and the party. Nothing here changes what it's
// given: it hands back new ones, and lines for the log.
//
// It never kills anybody. Whoever would drop stays at 1, and the story can take
// it from there.

import { buildSheet, itemDef, longRest, shortRest, takeItem } from "./character.ts";
import { rollCheck } from "./combat.ts";
import { checkDice, roll } from "./dice.ts";
import { checkExpr, evaluate } from "./expr.ts";
import { cryptoRng, type Rng } from "./rng.ts";
import type { BuildDef, CampState, Character, ConditionDef, RecipeDef, Ruleset, SurvivalDef, World } from "./types.ts";

export interface CampLine { text: string; tone?: "good" | "bad" }
export interface CampTurn { camp: CampState; party: Character[]; lines: CampLine[] }

export const freshCamp = (s: SurvivalDef): CampState => ({ day: 1, built: [], stock: { people: s.people, ...Object.fromEntries([...s.supplies, ...(s.tracks ?? [])].map((x) => [x.key, x.start])) } });
/** How the camp stands, in a world whose rules have one. Supplies added to the rules later start as they say. */
export function campOf(rs: Pick<Ruleset, "survival">, w: Pick<World, "camp">): CampState | undefined {
  if (!rs.survival) return undefined;
  const fresh = freshCamp(rs.survival);
  return { day: w.camp?.day ?? fresh.day, built: [...(w.camp?.built ?? [])], stock: { ...fresh.stock, ...w.camp?.stock }, ...(w.camp?.reached ? { reached: w.camp.reached } : {}) };
}

const built = (key: string) => `built_${key.replace(/[^A-Za-z0-9]+/g, "_")}`;
const vars = (s: SurvivalDef, c: CampState): Record<string, number> => ({ people: c.stock.people ?? 0, ...Object.fromEntries((s.builds ?? []).map((b) => [built(b.key), c.built.includes(b.key) ? 1 : 0])) });
const list = (x: string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x.at(-1)}`);

/** Used each day at the camp; below zero, more is made than used. */
export function dailyUse(s: SurvivalDef, c: CampState, key: string): number {
  const d = s.supplies.find((x) => x.key === key)?.daily;
  return d ? Math.ceil(evaluate(d, vars(s, c))) : 0;
}
/** How many days it lasts as things stand, or null when it isn't running down. */
export function daysLeft(s: SurvivalDef, c: CampState, key: string): number | null {
  const use = dailyUse(s, c, key);
  return use > 0 ? Math.floor((c.stock[key] ?? 0) / use) : null;
}

/** Puts things in store or takes them out, moves tracks, and says what that sets off. */
export function changeStock(s: SurvivalDef, c: CampState, by: Record<string, number>, depth = 0): { camp: CampState; lines: CampLine[] } {
  let camp: CampState = { ...c, stock: { ...c.stock } };
  const lines: CampLine[] = [], more: CampLine[] = [], said: string[] = [];
  for (const [key, n] of Object.entries(by)) {
    const sup = s.supplies.find((x) => x.key === key), track = s.tracks?.find((x) => x.key === key), name = key === "people" ? "people" : (sup ?? track)?.name;
    if (!name || !Number.isFinite(n) || !n) continue;
    const was = camp.stock[key] ?? 0, now = Math.max(0, Math.min(sup?.max ?? track?.max ?? 1e6, Math.round((was + n) * 100) / 100));
    if (now === was) continue;
    camp.stock[key] = now;
    said.push(`${name} ${now > was ? "+" : "−"}${Math.round(Math.abs(now - was) * 100) / 100}`);
    if (track?.end && now === (track.good ? 0 : track.max) && depth < 3) {
      more.push({ text: track.end.text, tone: "bad" });
      camp.reached = { ...camp.reached, [key]: now };
      camp.stock[key] = Math.max(0, Math.min(track.max, track.end.to ?? track.start));
      if (track.end.change) { const next = changeStock(s, camp, track.end.change, depth + 1); camp = next.camp; more.push(...next.lines); }
    }
  }
  if (said.length) lines.push({ text: `${said.join(", ")}.` });
  return { camp, lines: [...lines, ...more] };
}
/** What a trigger goes by: a track that has just come to its end counts as being there, though it went back at once. */
export function stockSeen(c: CampState, key: string, is: "under" | "over"): number {
  const now = c.stock[key] ?? 0, end = c.reached?.[key];
  return end === undefined ? now : is === "under" ? Math.min(now, end) : Math.max(now, end);
}
/** Tracks that belong to a place start over in the next one. */
export function leaveMap(s: SurvivalDef, c: CampState): CampState {
  const back = (s.tracks ?? []).filter((t) => t.resets === "map" && c.stock[t.key] !== t.start);
  return back.length ? { ...c, stock: { ...c.stock, ...Object.fromEntries(back.map((t) => [t.key, t.start])) } } : c;
}

// ------------------------------------------------------------------ the party

const nameOf = (rs: Ruleset, key: string) => rs.conditions.find((x) => x.key === key)?.name ?? key;
/** Gives somebody a condition. False when they have it already. */
export function afflict(ch: Character, key: string): boolean { if (ch.conditions.includes(key)) return false; ch.conditions = [...ch.conditions, key]; return true; }
export const points = (rs: Ruleset, n: number) => { const w = rs.progression?.hpName ?? "HP"; return `${n} ${/^[A-Z]+$/.test(w) ? w : n === 1 ? w.toLowerCase().replace(/s$/, "") : w.toLowerCase()}`; };
function hit(rs: Ruleset, ch: Character, dice: string, why: string, rng: Rng): CampLine {
  const n = Math.max(0, roll(dice, { rng }).total), was = Math.max(1, ch.hp);
  ch.hp = Math.max(1, was - n);
  return { text: was > ch.hp ? `${ch.name} loses ${points(rs, was - ch.hp)} (${why}).` : `${ch.name} is barely on their feet (${why}).`, tone: "bad" };
}
const wears = (rs: Ruleset, ch: Character, tag: string | undefined) => !!tag && ch.inventory.some((i) => i.equipped && itemDef(rs, i)?.tags?.includes(tag));
const tries = (rs: Ruleset, ch: Character, skill: string, dc: number, rng: Rng, advantage = false) => rollCheck(rs, buildSheet(rs, ch), skill, dc, ch.effects, rng, { advantage }).success;

/** What goes on hurting, unless they hold out. */
function suffer(rs: Ruleset, ch: Character, every: "day" | "journey", only: string[], rng: Rng): CampLine[] {
  return only.filter((k) => ch.conditions.includes(k)).flatMap((k) => {
    const c = rs.conditions.find((x) => x.key === k), h = c?.harm;
    if (!h || h.every !== every || (h.skill && tries(rs, ch, h.skill, h.dc ?? 8, rng))) return [];
    return [hit(rs, ch, h.damage, c!.name.toLowerCase(), rng)];
  });
}

/** Everybody takes what they need from their own pack, then from whoever has some left. Returns who went without. */
function eat(rs: Ruleset, party: Character[], key: string, each: number): Character[] {
  const worth = (i: Character["inventory"][0]) => itemDef(rs, i)?.supply?.[key] ?? 0;
  const left = new Map(party.map((c) => [c.id, each]));
  for (const own of [true, false]) for (const c of party) for (const from of own ? [c] : party.filter((x) => x !== c)) {
    for (let it = from.inventory.find((i) => worth(i) > 0); it && left.get(c.id)! > 0; it = from.inventory.find((i) => worth(i) > 0)) { left.set(c.id, left.get(c.id)! - worth(it)); takeItem(from, it.id, 1); }
  }
  return party.filter((c) => left.get(c.id)! > 0);
}

/** A day goes by: the camp uses its stores, the party eats there or from its
 *  packs, and what ails them does its work. `night` adds what sleep gives back. */
export function passDay(rs: Ruleset, c: CampState, party: Character[], o: { safe: boolean; night: boolean }, rng: Rng = cryptoRng()): CampTurn {
  const s = rs.survival!, lines: CampLine[] = [], used: string[] = [], out = party.map((x) => structuredClone(x)), alive = out.filter((x) => !x.dead);
  const before = new Map(alive.map((x) => [x.id, [...x.conditions]]));
  let camp: CampState = { ...c, day: c.day + 1, stock: { ...c.stock } };
  const without = new Map<string, Character[]>(), alter = (by: Record<string, number> | undefined) => { if (!by) return; const n = changeStock(s, camp, by); camp = n.camp; lines.push(...n.lines); };

  for (const x of s.supplies) {
    const need = dailyUse(s, c, x.key), have = camp.stock[x.key] ?? 0; // as things stood in the morning
    if (need) { const now = camp.stock[x.key] = Math.max(0, Math.min(x.max ?? 1e6, have - need)); if (now !== have) used.push(`${x.name.toLowerCase()} ${now < have ? `−${have - now}` : `+${now - have}`}`); }
    if (need > have) { lines.push({ text: x.short?.text ?? `There isn't enough ${x.name.toLowerCase()} to go round at ${s.camp}.`, tone: "bad" }); alter(x.short?.change); }
    if (o.safe) without.set(x.key, need > have ? alive : []);
    else if (x.each) without.set(x.key, eat(rs, alive, x.key, x.each));
  }
  lines.unshift({ text: `Day ${camp.day}.${used.length ? ` ${s.camp}: ${used.join(", ")}.` : ""}` });

  for (const x of s.supplies) {
    const k = x.short?.condition, none = without.get(x.key);
    if (!k || !none) continue;
    const fresh = none.filter((h) => afflict(h, k));
    if (none.length) lines.push({ text: `${list(none.map((h) => h.name))} ${none.length > 1 ? "go" : "goes"} without ${x.name.toLowerCase()}${fresh.length ? ` and ${fresh.length > 1 ? "are" : "is"} now ${nameOf(rs, k).toLowerCase()}` : ""}.`, tone: "bad" });
    // two shortages can end in the same condition, and then both have to be over
    const still = (h: Character) => s.supplies.some((y) => y.short?.condition === k && without.get(y.key)?.includes(h));
    for (const h of alive) if (h.conditions.includes(k) && !still(h)) h.conditions = h.conditions.filter((y) => y !== k);
  }
  for (const h of alive) lines.push(...suffer(rs, h, "day", before.get(h.id)!, rng));

  if (o.night) for (const h of alive) {
    const i = out.indexOf(h), dice = o.safe ? s.nights?.safe : s.nights?.open?.heal, open = s.nights?.open;
    const next = o.safe ? longRest(rs, h) : shortRest(rs, h, 0, rng).character, most = buildSheet(rs, next).maxHp;
    if (dice !== undefined || !o.safe) next.hp = Math.min(most, Math.max(0, h.hp) + (dice ? Math.max(0, roll(dice, { rng }).total) : 0));
    if (next.hp <= 0) next.hp = 1;
    // a night ends being cold, but not while the heaters are still out
    for (const x of s.supplies) if (x.short?.condition && without.get(x.key)?.includes(h)) afflict(next, x.short.condition);
    if (!o.safe && open?.skill && open.condition && !tries(rs, next, open.skill, open.dc ?? 8, rng, wears(rs, next, open.gear)) && afflict(next, open.condition)) lines.push({ text: `${h.name} hardly sleeps, and is ${nameOf(rs, open.condition).toLowerCase()} in the morning.`, tone: "bad" });
    if (next.hp > h.hp) lines.push({ text: `${h.name} gets back ${points(rs, next.hp - Math.max(0, h.hp))}.`, tone: "good" });
    out[i] = next;
  }
  return { camp, party: out, lines };
}

/** On the road: what ails people gets worse, the days go by, and the weather may turn. */
export function travel(rs: Ruleset, c: CampState, party: Character[], days: number, rng: Rng = cryptoRng()): CampTurn {
  const s = rs.survival!, lines: CampLine[] = [];
  let camp = c, out = party.map((x) => structuredClone(x));
  for (const h of out.filter((x) => !x.dead)) lines.push(...suffer(rs, h, "journey", [...h.conditions], rng));
  for (let i = 0; i < Math.min(30, Math.max(0, Math.floor(days))); i++) { const d = passDay(rs, camp, out, { safe: false, night: true }, rng); camp = d.camp; out = d.party; lines.push(...d.lines); }
  const w = s.weather;
  if (w?.events.length && roll(w.die, { rng }).total <= w.on) {
    const e = w.events[rng.int(0, w.events.length - 1)]!, caught: string[] = [];
    for (const h of out.filter((x) => !x.dead)) if (!tries(rs, h, e.skill, e.dc, rng, wears(rs, h, w.gear)) && afflict(h, e.condition)) caught.push(h.name);
    lines.push({ text: `${e.text} ${caught.length ? `${list(caught)} ${caught.length > 1 ? "are" : "is"} ${nameOf(rs, e.condition).toLowerCase()}.` : "Everybody gets through it."}`, tone: caught.length ? "bad" : "good" });
  }
  return { camp, party: out, lines };
}

// ------------------------------------------------------------------ at the camp

/** What's missing for something, in words, or "" when it can be paid. */
export function lacking(s: SurvivalDef, c: CampState, cost: Record<string, number>): string {
  return list(Object.entries(cost).filter(([k, n]) => (c.stock[k] ?? 0) < n).map(([k, n]) => `${Math.round((n - (c.stock[k] ?? 0)) * 100) / 100} ${s.supplies.find((x) => x.key === k)?.name.toLowerCase() ?? k}`));
}
const pay = (c: CampState, cost: Record<string, number>): CampState => ({ ...c, stock: { ...c.stock, ...Object.fromEntries(Object.entries(cost).map(([k, n]) => [k, (c.stock[k] ?? 0) - n])) } });

export function build(s: SurvivalDef, c: CampState, key: string): { camp: CampState; lines: CampLine[]; made: BuildDef } {
  const b = s.builds?.find((x) => x.key === key);
  if (!b) throw new Error("That can't be built");
  if (c.built.includes(key)) throw new Error(`${b.name} is there already`);
  const short = lacking(s, c, b.cost);
  if (short) throw new Error(`${b.name} needs ${short} more`);
  const next = changeStock(s, { ...pay(c, b.cost), built: [...c.built, key] }, b.change ?? {});
  return { camp: next.camp, lines: [{ text: `${b.name} is finished. ${b.summary}`, tone: "good" }, ...next.lines], made: b };
}
export function craft(s: SurvivalDef, c: CampState, key: string): { camp: CampState; made: RecipeDef } {
  const r = s.recipes?.find((x) => x.key === key);
  if (!r) throw new Error("Nobody knows how to make that");
  if (r.needs && !c.built.includes(r.needs)) throw new Error(`That takes ${s.builds?.find((b) => b.key === r.needs)?.name ?? r.needs}`);
  const short = lacking(s, c, r.cost);
  if (short) throw new Error(`That takes ${short} more`);
  return { camp: pay(c, r.cost), made: r };
}

// ------------------------------------------------------------------ other rules

/** The skill these rules have for it: the same one, or what comes closest. */
export const skillFor = (rs: Pick<Ruleset, "skills" | "abilities">, k: string | undefined): string | undefined => [...rs.skills, ...rs.abilities].find((x) => x.key === k)?.key ?? ["survival", "athletics"].find((x) => rs.skills.some((y) => y.key === x)) ?? rs.skills[0]?.key ?? rs.abilities[0]?.key;
/** How hard something fair is to do, roughly. */
export const fairDc = (rs: Pick<Ruleset, "style">): number => (rs.style === "rpg" ? 12 : 8);

/** A condition as these rules can use it: no changes to skills they don't have, and a roll on one they do. The same one if it fits as it is. */
export function fitCondition(rs: Ruleset, c: ConditionDef): ConditionDef {
  const known = (k: string) => [...rs.skills, ...rs.abilities].some((x) => x.key === k), odd = Object.keys(c.mods?.skills ?? {}).some((k) => !known(k)), roll = c.harm?.skill && !known(c.harm.skill);
  if (!odd && !roll) return c;
  const skill = skillFor(rs, c.harm?.skill);
  return {
    ...c,
    ...(odd ? { mods: { ...c.mods, skills: Object.fromEntries(Object.entries(c.mods!.skills!).filter(([k]) => known(k))) } } : {}),
    ...(roll ? { harm: skill ? { ...c.harm!, skill, dc: fairDc(rs) } : { every: c.harm!.every, damage: c.harm!.damage } } : {}),
  };
}

/** The rules without a supply or a track, and without every price, change and worth that named it. What only cost that can't be made any more. */
export function dropStock(rs: Ruleset, key: string): Ruleset {
  const s = rs.survival;
  if (!s) return rs;
  const less = <T extends Record<string, number> | undefined>(by: T): T => { if (!by || !(key in by)) return by; const { [key]: _gone, ...rest } = by; return rest as T; }, some = (by: Record<string, number> | undefined) => { const l = less(by); return l && Object.keys(l).length ? l : undefined; };
  return {
    ...rs,
    items: rs.items.map((i) => { if (!i.supply || !(key in i.supply)) return i; const { supply, ...rest } = i, left = some(supply); return left ? { ...rest, supply: left } : rest; }),
    survival: {
      ...s,
      supplies: s.supplies.filter((x) => x.key !== key).map((x) => (x.short?.change ? { ...x, short: { ...x.short, change: some(x.short.change) } } : x)),
      tracks: s.tracks?.filter((x) => x.key !== key).map((x) => (x.end?.change ? { ...x, end: { ...x.end, change: some(x.end.change) } } : x)),
      builds: s.builds?.map((x) => ({ ...x, cost: less(x.cost), ...(x.change ? { change: some(x.change) } : {}) })),
      recipes: s.recipes?.filter((x) => !(key in x.cost) || some(x.cost)).map((x) => ({ ...x, cost: less(x.cost) })),
    },
  };
}

// ------------------------------------------------------------------ checking

/** Everything that stock can be changed under these rules. */
export const stockKeys = (rs: Pick<Ruleset, "survival">): string[] => (rs.survival ? ["people", ...rs.survival.supplies.map((x) => x.key), ...(rs.survival.tracks ?? []).map((x) => x.key)] : []);

export function checkSurvival(rs: Ruleset, errors: string[], warnings: string[]): void {
  const conds = new Set(rs.conditions.map((c) => c.key)), skills = new Set([...rs.skills, ...rs.abilities].map((x) => x.key)), err = (at: string, m: string) => errors.push(`${at}: ${m}`);
  const dice = (at: string, d: string | undefined) => { if (d) { const e = checkDice(d); if (e) err(at, e); } }, cond = (at: string, k: string | undefined) => { if (k && !conds.has(k)) err(at, `there is no condition "${k}"`); }, skill = (at: string, k: string | undefined) => { if (k && !skills.has(k)) err(at, `there is no skill "${k}"`); };
  for (const c of rs.conditions) if (c.harm) { dice(`condition ${c.key}`, c.harm.damage); skill(`condition ${c.key}`, c.harm.skill); if (!["day", "journey"].includes(c.harm.every)) err(`condition ${c.key}`, "it hurts every \"day\" or every \"journey\""); }
  for (const c of rs.conditions) for (const k of Object.keys(c.mods?.skills ?? {})) skill(`condition ${c.key}`, k);
  const s = rs.survival;
  if (!s) { for (const i of rs.items) if (i.supply) { warnings.push(`item ${i.key} is a supply, but these rules have no survival part`); break; } return; }
  if (!s.camp) err("survival", "the camp needs a name");
  if (!Array.isArray(s.supplies) || !(s.people >= 0)) { err("survival", "it needs a number of people and a list of supplies"); return; }
  const keys = stockKeys(rs), known = new Set(keys), names = new Set(["people", ...(s.builds ?? []).map((b) => built(b.key))]);
  for (const k of keys) if (keys.indexOf(k) !== keys.lastIndexOf(k)) { err("survival", `"${k}" is used twice`); break; }
  const stock = (at: string, by: Record<string, number> | undefined) => { for (const k of Object.keys(by ?? {})) if (!known.has(k)) err(at, `there is no supply or track "${k}" (${keys.join(", ")})`); };
  const formula = (at: string, f: string | undefined, ok?: Set<string>) => { if (!f) return; const e = checkExpr(f); if (e) err(at, e); else if (ok) for (const v of f.match(/[A-Za-z_][\w.]*(?!\s*\()(?![\w.])/g) ?? []) if (!ok.has(v)) err(at, `"${v}" means nothing in this formula (${[...ok].join(", ")})`); };
  for (const x of s.supplies) { const at = `supply ${x.name || x.key}`; if (!x.key || !x.name) err(at, "needs a key and a name"); if (!(x.start >= 0)) err(at, "needs a number to start with"); formula(at, x.daily, names); cond(at, x.short?.condition); stock(at, x.short?.change); if (x.each && !rs.items.some((i) => i.supply?.[x.key])) warnings.push(`${at}: travellers use it, but no item holds any`); }
  for (const t of s.tracks ?? []) { const at = `track ${t.name || t.key}`; if (!t.key || !t.name) err(at, "needs a key and a name"); if (!(t.max > 0) || !(t.start >= 0 && t.start <= t.max)) err(at, "its start must lie between 0 and its end"); if (t.end && (t.end.to ?? t.start) === (t.good ? 0 : t.max)) err(at, "it would stay at its end for good: say where it goes back `to`"); stock(at, t.end?.change); }
  const builds = new Set((s.builds ?? []).map((b) => b.key));
  for (const b of s.builds ?? []) { stock(`building ${b.name || b.key}`, b.cost); stock(`building ${b.name || b.key}`, b.change); }
  for (const r of s.recipes ?? []) { const at = `recipe ${r.name || r.key}`; stock(at, r.cost); if (!itemDef(rs, { key: r.item, name: r.item })) err(at, `there is no item "${r.item}"`); if (r.needs && !builds.has(r.needs)) err(at, `it needs "${r.needs}", which can't be built`); }
  // the base rules bring things along that this camp may have no shelf for: nobody can put those in store, and that's all
  const odd = rs.items.filter((i) => Object.keys(i.supply ?? {}).some((k) => !known.has(k)));
  if (odd.length) warnings.push(`${list(odd.map((i) => i.name))} can't be put in store: there is no supply "${[...new Set(odd.flatMap((i) => Object.keys(i.supply!)))].filter((k) => !known.has(k)).join('", "')}" at ${s.camp || "the camp"}`);
  if (s.carry) { formula("survival, packs", s.carry.slots); cond("survival, packs", s.carry.over); }
  if (s.weather) { dice("survival, weather", s.weather.die); for (const e of s.weather.events ?? []) { skill("survival, weather", e.skill); cond("survival, weather", e.condition); } }
  dice("survival, nights", s.nights?.safe); dice("survival, nights", s.nights?.open?.heal); skill("survival, nights", s.nights?.open?.skill); cond("survival, nights", s.nights?.open?.condition);
}
