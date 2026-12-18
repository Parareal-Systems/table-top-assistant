// Characters: building the sheet from a rule set's class data, inventories,
// rests, guided level-ups and the party file.
//
// A character document stores only choices (class, level, picks, items). Every
// number on the sheet is worked out from the rule set each time, so editing a
// rule set or swapping a shield is reflected at once.

import { roll } from "./dice.ts";
import { evaluate, type Vars } from "./expr.ts";
import { cryptoRng, type Rng } from "./rng.ts";
import type {
  ActionDef, Character, ChoiceDef, ChoiceOption, ClassDef, EquipSlot, FeatureDef, InventoryItem, ItemDef, LootResult, ResourceDef, Ruleset, Status, WeaponDef,
  HpRule,
} from "./types.ts";

// ------------------------------------------------------------------ formulas

/** Fills {formula} placeholders in dice notation and tidies the signs. */
export function fill(tpl: string, vars: Vars): string {
  return tpl.replace(/\{([^{}]+)\}/g, (_, e: string) => String(Math.floor(evaluate(e, vars))))
    .replace(/\+\s*-/g, "- ").replace(/-\s*-/g, "+ ").replace(/\+\s*0(?![\d.d])(\[[^\]]*\])?/g, "").trim();
}

function formula(v: number | string, vars: Vars): number {
  return typeof v === "number" ? v : evaluate(v, vars);
}

export function dieFaces(die: string | undefined): number {
  return Number(/d(\d+)/.exec(die ?? "")?.[1] ?? 8);
}

export const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ------------------------------------------------------------------ the sheet

export interface SheetSkill { key: string; name: string; ability?: string; mod: number; trained: boolean; expert: boolean; summary: string; kind: "skill" | "ability" }
export interface SheetResource extends ResourceDef { uses: number; left: number }
export interface SheetWeapon { item: InventoryItem; def: ItemDef; weapon: WeaponDef; attackBonus: number; damage: string; abilityMod: number; offhand: boolean; twoHanded: boolean; text: string }
export interface SheetAction extends ActionDef {
  /** "weapon" actions come from a held weapon, "item" ones from a consumable. */
  source: "common" | "feature" | "power" | "weapon" | "item";
  weapon?: SheetWeapon;
  thrown?: boolean;
  itemId?: string;
  /** Numbers worked out for this character: "+5 to hit · 1d8+3 slashing". */
  numbers: string;
}
export interface Sheet {
  id: string;
  name: string;
  className: string;
  classIcon: string;
  subtitle: string;
  level: number;
  maxLevel: number;
  levelName: string;
  xp: number;
  xpName: string;
  /** XP at which the next level opens, or null at the top. */
  nextXp: number | null;
  canLevel: boolean;
  hp: number;
  maxHp: number;
  hpName: string;
  tempHp: number;
  downed: boolean;
  armour: { value: number; why: string; name: string };
  speed: number;
  initiative: number;
  proficiency: number;
  abilities: { key: string; name: string; abbr: string; score: number; mod: number; save: number; saveTrained: boolean }[];
  stats: { key: string; name: string; value: number; help: string }[];
  skills: SheetSkill[];
  features: (FeatureDef & { level: number; from: string })[];
  resources: SheetResource[];
  actions: SheetAction[];
  attunedLeft: number;
  /** Combined bonuses by key, for the fight engine. */
  mods: Record<string, number>;
  textMods: Record<string, string>;
  vars: Record<string, number>;
  resistances: string[];
  /** Where packs fill up: the room taken, and the room there is. */
  load?: { used: number; slots: number };
}

/** Their calling. After a change of rules it may be one that isn't in them: they can still be looked at then, and given another. */
export function classOf(rs: Ruleset, ch: Pick<Character, "classKey">): ClassDef {
  return rs.classes?.find((x) => x.key === ch.classKey) ?? {
    key: ch.classKey, name: `${ch.classKey}, not in these rules`, icon: "❔", tagline: "", summary: "These rules have no calling like that. Give them another one.", play: "", difficulty: "easy", kit: [], levels: [{ level: 1 }],
    base: Object.fromEntries([...rs.abilities.map((a) => [a.key, 10]), ...rs.stats.flatMap((s) => (typeof s.default === "number" ? [[s.key, s.default]] : []))]),
  };
}
export const knowsCalling = (rs: Pick<Ruleset, "classes">, ch: Pick<Character, "classKey">): boolean => !!rs.classes?.some((x) => x.key === ch.classKey);

export const choiceKey = (level: number, c: ChoiceDef) => `${level}:${c.key}`;

/** Every feature the character has, from class levels and picks. */
export function featuresOf(rs: Ruleset, ch: Character): (FeatureDef & { level: number; from: string })[] {
  const cls = classOf(rs, ch);
  const out: (FeatureDef & { level: number; from: string })[] = [];
  for (const lv of cls.levels) {
    if (lv.level > ch.level) continue;
    for (const f of lv.features ?? []) out.push({ ...f, level: lv.level, from: cls.name });
    for (const c of lv.choices ?? []) {
      if (c.kind !== "feature") continue;
      for (const k of ch.choices[choiceKey(lv.level, c)] ?? []) {
        const o = c.options?.find((x) => x.key === k);
        if (o) out.push({ ...o, level: lv.level, from: c.title });
      }
    }
  }
  return out;
}

/** Ability scores and stats after level-up increases. */
function scores(rs: Ruleset, ch: Character): Record<string, number> {
  const out = { ...classOf(rs, ch).base, ...ch.abilities };
  for (const lv of classOf(rs, ch).levels) {
    if (lv.level > ch.level) continue;
    for (const c of lv.choices ?? []) if (c.kind === "ability") for (const k of ch.choices[choiceKey(lv.level, c)] ?? []) out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function itemDef(rs: Ruleset, it: Pick<InventoryItem, "key" | "name">): ItemDef | undefined {
  return rs.items.find((d) => d.key === it.key) ?? rs.items.find((d) => d.name.toLowerCase() === it.name.toLowerCase());
}

const signed = (n: number) => (n >= 0 ? `+${n}` : String(n));
/** Lower is better for these, so the best one wins instead of adding up. */
const TAKE_MIN = new Set(["critOn"]);
const TAKE_MAX = new Set(["attacks", "initAdvantage", "potentCantrip", "offhandMod", "greatWeapon"]);

/** Room taken in somebody's pack. What's worn is on them, not in it; weapons in hand still have to be carried. */
export function packed(rs: Ruleset, ch: Pick<Character, "inventory">): number {
  const n = ch.inventory.reduce((a, i) => { const d = itemDef(rs, i); return a + (i.equipped && d?.slot !== "weapon" ? 0 : (d?.bulk ?? 1) * i.qty); }, 0);
  return Math.round(n * 100) / 100;
}

/** Where a hero's hit points come from, whether it's written long or short. Undefined when it can't be read. */
export function hpRule(hp: unknown): HpRule | undefined {
  const r = (typeof hp === "string" ? (hp === "hit-die" ? { kind: hp } : { kind: "stat", stat: hp }) : typeof hp === "number" ? { kind: "fixed", value: hp } : hp) as HpRule | undefined;
  return r?.kind === "hit-die" || (r?.kind === "stat" && !!r.stat) || (r?.kind === "fixed" && r.value > 0) ? r : undefined;
}

export function buildSheet(rs: Ruleset, ch: Character, effects: Status[] = ch.effects ?? []): Sheet {
  const cls = classOf(rs, ch);
  const prog = rs.progression ?? { levelName: "Level", xpName: "XP", xp: [0], hp: { kind: "fixed" as const, value: 10 }, hpName: "HP" };
  const base = scores(rs, ch);
  const features = featuresOf(rs, ch);
  const worn = ch.inventory.filter((i) => i.equipped).map((item) => ({ item, def: itemDef(rs, item) })).filter((x): x is { item: InventoryItem; def: ItemDef } => !!x.def);
  const active = worn.filter((x) => !x.def.attune || x.item.attuned);

  // the formula variables: scores, modifiers, level
  const vars: Record<string, number> = { ...base, level: ch.level };
  const prof = rs.stats.find((s) => s.key === "proficiency")?.formula;
  vars.prof = prof ? Math.floor(evaluate(prof, { level: ch.level })) : prog.skillBonus ?? 0;
  const setMods = () => {
    for (const a of rs.abilities) vars[`${a.key}_mod`] = Math.floor(evaluate(a.modifier ?? "score", { score: vars[a.key] ?? 0 }));
    vars.cast_mod = cls.castAbility ? vars[`${cls.castAbility}_mod`] ?? 0 : 0;
    vars.spell_attack = vars.prof! + vars.cast_mod;
    vars.spell_dc = 8 + vars.prof! + vars.cast_mod;
  };
  setMods();

  // add up bonuses
  const mods: Record<string, number> = {};
  const textMods: Record<string, string> = {};
  const addMods = (m: Record<string, number | string> | undefined) => {
    for (const [k, v] of Object.entries(m ?? {})) {
      if (typeof v === "string" && /d\d|\{|,/.test(v)) { textMods[k] = v; continue; }
      const n = formula(v, vars);
      if (k.startsWith("set.")) { const key = k.slice(4); vars[key] = Math.max(vars[key] ?? 0, n); continue; }
      if (k in vars && !["level", "prof"].includes(k)) { vars[k] = (vars[k] ?? 0) + n; continue; }
      mods[k] = TAKE_MIN.has(k) ? Math.min(mods[k] ?? 99, n) : TAKE_MAX.has(k) ? Math.max(mods[k] ?? 0, n) : (mods[k] ?? 0) + n;
    }
  };
  for (const f of features) addMods(f.mods);
  for (const x of active) addMods(x.def.mods);
  setMods();

  // a pack that's too full, and whatever else ails them
  const carry = rs.survival?.carry, load = carry ? { used: packed(rs, ch), slots: Math.max(0, Math.floor(evaluate(carry.slots, vars))) } : undefined;
  let slower = 0;
  for (const k of new Set([...ch.conditions, ...(load && load.used > load.slots ? [carry!.over] : [])])) {
    const m = rs.conditions.find((c) => c.key === k)?.mods;
    if (!m) continue;
    mods.allChecks = (mods.allChecks ?? 0) + (m.check ?? 0);
    for (const [s, v] of Object.entries(m.skills ?? {})) mods[`skill.${s}`] = (mods[`skill.${s}`] ?? 0) + v;
    slower += m.speed ?? 0;
  }

  // hit points
  let maxHp: number;
  const hp = hpRule(prog.hp);
  if (hp?.kind === "hit-die") {
    const con = vars.con_mod ?? 0, faces = dieFaces(cls.hitDie);
    maxHp = Math.max(1, faces + con);
    for (let l = 2; l <= ch.level; l++) maxHp += Math.max(1, (ch.hpRolls[l - 2] ?? faces / 2 + 1) + con);
  } else maxHp = hp?.kind === "stat" ? vars[hp.stat] ?? 1 : hp?.value ?? 1;
  maxHp += mods.maxHp ?? 0;
  for (const e of effects) maxHp += e.mods?.maxHp ?? 0;

  // armour
  const armourItem = worn.find((x) => x.def.armour);
  const acStat = rs.stats.find((s) => s.key === "ac") ? "ac" : rs.stats.find((s) => s.key === "Sv") ? "Sv" : "armour";
  let ac = 0, why = "";
  if (acStat === "ac") {
    const dex = vars.dex_mod ?? 0;
    const mage = effects.find((e) => e.mods?.acBase);
    if (armourItem) {
      const a = armourItem.def.armour!;
      ac = a.base + Math.min(dex, a.dexMax ?? 99);
      why = `${armourItem.def.name} ${a.base}${a.dexMax === 0 ? "" : ` ${signed(Math.min(dex, a.dexMax ?? 99))} Dex`}`;
      if (textMods.armouredAc || mods.armouredAc) { ac += mods.armouredAc ?? 0; why += ` ${signed(mods.armouredAc ?? 0)} style`; }
    } else if (mage) {
      ac = Math.floor(evaluate(mage.mods!.acBase!, vars));
      why = mage.name;
    } else { ac = 10 + dex; why = `10 ${signed(dex)} Dex`; }
    if (mods.ac) { ac += mods.ac; why += ` ${signed(mods.ac)} gear`; }
    for (const e of effects) if (e.mods?.ac) { ac += e.mods.ac; why += ` ${signed(e.mods.ac)} ${e.name}`; }
  } else {
    ac = vars[acStat] ?? mods[acStat] ?? 0;
    if (acStat === "armour") { ac = (vars.armour ?? 0) + (mods.soak ?? 0); for (const e of effects) ac += e.mods?.soak ?? 0; }
    why = acStat === "Sv" ? `Saves on ${ac}+ on a d6` : "Taken off every blow";
  }

  let speed = vars[rs.turn?.moveStat ?? "speed"] ?? mods.speed ?? 30;
  if (rs.turn?.moveStat !== "speed" || !("speed" in base)) speed += 0;
  if (mods.speed && "speed" in base) speed += 0; // already folded into vars
  if (armourItem?.def.armour?.strength && (vars.str ?? 99) < armourItem.def.armour.strength) speed -= 10;
  for (const e of effects) speed += e.mods?.speed ?? 0;
  speed = Math.max(0, speed);
  // ailments slow people down, but whoever could move at all can still drag themselves along
  if (slower && speed > 0) speed = Math.max(Math.min(speed, rs.grid.cellDistance), speed + slower);

  const trained = new Set([...ch.skills, ...pickedOf(rs, ch, "skill")]);
  const expert = new Set([...ch.expertise, ...pickedOf(rs, ch, "expertise")]);
  const abilities = rs.abilities.map((a) => {
    const saveTrained = !!cls.saves?.includes(a.key);
    return { key: a.key, name: a.name, abbr: a.abbr ?? a.name, score: vars[a.key] ?? 0, mod: vars[`${a.key}_mod`] ?? 0, saveTrained, save: (vars[`${a.key}_mod`] ?? 0) + (saveTrained ? vars.prof! : 0) + (mods.save ?? 0) };
  });
  const skills: SheetSkill[] = rs.skills.map((s) => {
    const mod = (s.ability ? vars[`${s.ability}_mod`] ?? 0 : 0) + (trained.has(s.key) ? vars.prof! * (expert.has(s.key) ? 2 : 1) : 0) + (mods[`skill.${s.key}`] ?? 0) + (mods.allChecks ?? 0);
    return { key: s.key, name: s.name, ability: s.ability, mod, trained: trained.has(s.key), expert: expert.has(s.key), summary: s.summary ?? "", kind: "skill" as const };
  });
  if (!rs.skills.length) for (const a of abilities) skills.push({ key: a.key, name: a.name, mod: a.mod + (mods.allChecks ?? 0), trained: false, expert: false, summary: rs.stats.find((s) => s.key === a.key)?.help ?? "", kind: "ability" });

  const resources: SheetResource[] = [];
  const seen = new Set<string>();
  // a later level's version of a resource replaces the earlier one
  for (const f of [...features, ...active.map((x) => x.def)].reverse()) for (const r of f.resources ?? []) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    const uses = Math.max(0, Math.floor(Array.isArray(r.max) ? r.max[Math.min(ch.level, r.max.length) - 1] ?? 0 : evaluate(r.max, vars)) + (mods[`uses.${r.key}`] ?? 0));
    if (uses > 0) resources.push({ ...r, uses, left: Math.max(0, uses - (ch.used[r.key] ?? 0)) });
  }
  resources.reverse();

  const actions: SheetAction[] = [];
  const describe = (a: ActionDef): string => numbersFor(a, vars, rs);
  const weapons = weaponsOf(rs, worn, vars, mods, textMods);
  for (const w of weapons) {
    const kw = w.weapon.profile?.keywords?.length ? ` Keywords: ${w.weapon.profile.keywords.join(", ")}.` : "";
    actions.push({
      key: `weapon:${w.item.id}`, name: w.item.name, icon: w.def.icon ?? (w.weapon.kind === "ranged" ? "🏹" : "⚔"), source: "weapon", weapon: w,
      slot: weaponSlot(rs, w.weapon), target: "foe", range: w.weapon.range, effect: {}, numbers: w.text,
      summary: `${w.def.description ?? ""}${kw}`.trim(),
      tags: ["attack", w.weapon.kind],
    });
    if (w.weapon.thrown) actions.push({
      key: `throw:${w.item.id}`, name: `Throw ${w.item.name}`, icon: "🎯", source: "weapon", weapon: w, thrown: true,
      slot: weaponSlot(rs, w.weapon), target: "foe", range: w.weapon.thrown[0], effect: {}, numbers: `${w.text} · ${w.weapon.thrown[0]}/${w.weapon.thrown[1]} ${rs.grid.unit}`,
      summary: `Throw it at someone up to ${w.weapon.thrown[0]} ${rs.grid.unit} away (${w.weapon.thrown[1]} at a disadvantage).`, tags: ["attack", "ranged"],
    });
  }
  const lights = weapons.filter((w) => w.weapon.light && w.weapon.kind === "melee");
  if (rs.turn?.slots.some((s) => s.key === "bonus") && lights.length > 1) {
    const w = lights[1]!;
    const dmg = mods.offhandMod ? w.damage : w.abilityMod > 0 ? w.damage.replace(` + ${w.abilityMod}`, "") : w.damage;
    actions.push({
      key: "offhand", name: `Off-hand ${w.item.name}`, icon: "🗡", source: "weapon", weapon: { ...w, damage: dmg, offhand: true }, slot: "bonus", target: "foe", range: w.weapon.range,
      effect: {}, numbers: `${signed(w.attackBonus)} to hit · ${dmg}`, tags: ["attack", "melee", "offhand"],
      summary: "After attacking with one light weapon, strike with the other as a bonus action. Your ability modifier isn't added to this damage.",
    });
  }
  for (const f of features) for (const a of f.actions ?? []) actions.push({ ...a, source: "feature", numbers: describe(a) });
  for (const k of knownPowers(rs, ch, features)) {
    const p = rs.powers?.find((x) => x.key === k);
    if (p) actions.push({ ...p, source: "power", numbers: describe(p) });
  }
  for (const it of ch.inventory) {
    const d = itemDef(rs, it);
    if (d?.use && it.qty > 0) actions.push({ ...d.use, key: `item:${it.id}`, name: it.name, icon: d.icon ?? d.use.icon, source: "item", itemId: it.id, numbers: `${describe(d.use)}${it.qty > 1 ? ` · ${it.qty} left` : ""}`, summary: d.use.summary || d.description || "" });
  }
  for (const a of rs.turn?.common ?? []) actions.push({ ...a, source: "common", numbers: describe(a) });

  const maxLevel = Math.max(1, ...cls.levels.map((l) => l.level));
  const nextXp = ch.level < maxLevel ? prog.xp[ch.level] ?? null : null;
  const statRows = rs.stats
    .filter((s) => s.type === "number" && s.key in base && !rs.abilities.some((a) => a.key === s.key))
    .map((s) => ({ key: s.key, name: s.name, value: s.key === "speed" || s.key === rs.turn?.moveStat ? speed : vars[s.key] ?? 0, help: s.help ?? "" }));

  return {
    id: ch.id, name: ch.name, className: cls.name, classIcon: cls.icon,
    subtitle: [ch.ancestry, cls.name, `${prog.levelName} ${ch.level}`].filter(Boolean).join(" · "),
    level: ch.level, maxLevel, levelName: prog.levelName, xp: ch.xp, xpName: prog.xpName, nextXp, canLevel: nextXp !== null && ch.xp >= nextXp,
    hp: Math.min(ch.hp, maxHp), maxHp, hpName: prog.hpName, tempHp: ch.tempHp, downed: ch.hp <= 0,
    armour: { value: ac, why, name: rs.stats.find((s) => s.key === acStat)?.name ?? "Armour" },
    speed, initiative: (vars.dex_mod ?? vars.initiative ?? 0) + (mods.initiative ?? 0), proficiency: vars.prof!,
    abilities, stats: statRows, skills, features, resources, actions,
    attunedLeft: 3 - ch.inventory.filter((i) => i.attuned).length,
    mods, textMods, vars, resistances: (textMods.resist ?? "").split(",").map((x) => x.trim()).filter(Boolean), load,
  };
}

/** What somebody adds to a roll of a skill, or of a plain ability. */
export function checkMod(sheet: Sheet, skill: string): number {
  const s = sheet.skills.find((x) => x.key === skill);
  return s ? s.mod : (sheet.abilities.find((x) => x.key === skill)?.mod ?? 0) + (sheet.mods.allChecks ?? 0);
}

function weaponSlot(rs: Ruleset, w: WeaponDef): string {
  const slots = rs.turn?.slots.map((s) => s.key) ?? [];
  const want = w.kind === "melee" ? "fight" : "shoot";
  return slots.includes(want) ? want : slots.includes("action") ? "action" : slots[0] ?? "action";
}

function weaponsOf(rs: Ruleset, worn: { item: InventoryItem; def: ItemDef }[], vars: Record<string, number>, mods: Record<string, number>, textMods: Record<string, string>): SheetWeapon[] {
  const held = worn.filter((x) => x.def.weapon);
  const handFull = worn.some((x) => x.def.slot === "shield");
  return held.map(({ item, def }) => {
    const w = def.weapon!;
    const ab = w.ability === "finesse" ? ((vars.dex_mod ?? 0) >= (vars.str_mod ?? 0) ? "dex" : "str") : w.ability ?? "";
    const abilityMod = ab ? vars[`${ab}_mod`] ?? 0 : 0;
    const awake = !def.attune || !!item.attuned;
    const magic = awake ? Number(def.mods?.weapon ?? 0) : 0;
    const attackBonus = (ab ? abilityMod : 0) + (vars.prof ?? 0) + magic + (mods.attack ?? 0) + (w.kind === "ranged" ? mods.rangedAttack ?? 0 : 0);
    const twoHanded = !!w.twoHanded || (!!w.versatile && !handFull);
    const dice = twoHanded && w.versatile ? w.versatile : w.damage ?? "";
    const flat = abilityMod + magic + (mods.damage ?? 0);
    let damage = dice ? (flat ? dice.replace(/^([^[]+)(\[.*)?$/, (_, a: string, t: string | undefined) => `${a} ${flat > 0 ? "+" : "-"} ${Math.abs(flat)}${t ?? ""}`) : dice) : "";
    if (awake && def.mods?.extraDamage) damage += ` + ${String(def.mods.extraDamage)}`;
    void textMods;
    let text = damage ? `${signed(attackBonus)} to hit · ${damage.replace(/\[(\w+)\]/g, " $1")}` : "";
    if (w.profile) {
      const skill = w.profile.skill ?? (w.kind === "melee" ? "WS" : "BS");
      text = `${w.profile.attacks} shots · hits on ${vars[skill] ?? 4}+ · S${w.profile.strength} AP${w.profile.ap} D${w.profile.damage}`.replace("shots", w.kind === "melee" ? "blows" : "shots");
    } else if (w.harm !== undefined) text = `2d6 ${signed(abilityMod)} ${ab} · ${w.harm + (mods.harm ?? 0)} harm`;
    if (w.kind === "ranged" || w.range > rs.grid.cellDistance) text += ` · ${w.range} ${rs.grid.unit}`;
    return { item, def, weapon: w, attackBonus, damage, abilityMod, offhand: false, twoHanded, text };
  });
}

/** The numbers line of an action, worked out for this character. */
function numbersFor(a: ActionDef, vars: Record<string, number>, rs: Ruleset): string {
  const e = a.effect, out: string[] = [];
  const dmg = damageAt(a, vars.level ?? 1);
  if (e.attack) out.push(`${signed(Math.floor(evaluate(e.attack.replace(/[{}]/g, ""), vars)))} to hit`);
  if (e.save) out.push(`${e.save.ability.toUpperCase()} save DC ${Math.floor(evaluate(e.save.dc.replace(/[{}]/g, ""), vars))}`);
  if (dmg) out.push(`${e.count && e.count > 1 ? `${e.count}× ` : ""}${fill(dmg, vars).replace(/\[(\w+)\]/g, " $1")}${e.save?.half ? " (half on a save)" : ""}`);
  if (e.heal) out.push(`heals ${fill(e.heal, vars)}`);
  if (e.tempHp) out.push(`${fill(e.tempHp, vars)} temporary HP`);
  if (e.profile) out.push(`${e.profile.attacks} attacks · S${e.profile.strength} AP${e.profile.ap} D${e.profile.damage}`);
  if (e.stat) out.push(`2d6 ${signed(vars[`${e.stat}_mod`] ?? 0)} ${e.stat}${e.harm ? ` · ${e.harm} harm` : ""}`);
  if (a.range && a.target !== "self" && a.range > rs.grid.cellDistance) out.push(`${a.range} ${rs.grid.unit}`);
  return out.join(" · ");
}

export function damageAt(a: ActionDef, level: number): string | undefined {
  let d = a.effect.damage;
  for (const s of a.effect.atLevel ?? []) if (level >= s.level) d = s.damage;
  return d;
}

function pickedOf(rs: Ruleset, ch: Character, kind: ChoiceDef["kind"]): string[] {
  const out: string[] = [];
  for (const lv of classOf(rs, ch).levels) if (lv.level <= ch.level) for (const c of lv.choices ?? []) if (c.kind === kind) out.push(...(ch.choices[choiceKey(lv.level, c)] ?? []));
  return out;
}

export function knownPowers(rs: Ruleset, ch: Character, features = featuresOf(rs, ch)): string[] {
  const own = [...ch.powers, ...features.flatMap((f) => f.powers ?? []), ...pickedOf(rs, ch, "power")];
  return [...new Set(own.flatMap((k) => [k, ...(rs.powers?.find((p) => p.key === k)?.brings ?? [])]))];
}

// ------------------------------------------------------------------ inventory

let seq = 0;
export function invId(): string { seq = (seq + 1) % 1e6; return `it${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`; }

/** An inventory line from an item key or a bare name, with its description. */
export function makeItem(rs: Pick<Ruleset, "items">, item: string, qty = 1): InventoryItem {
  const d = rs.items.find((x) => x.key === item) ?? rs.items.find((x) => x.name.toLowerCase() === item.toLowerCase());
  return { id: invId(), key: d?.key, name: d?.name ?? item, qty, description: d?.description ?? "Nobody at the table knows what this is for. Yet.", rarity: d?.rarity, value: d?.value };
}

export function addItem(rs: Ruleset, ch: Character, item: string, qty = 1): InventoryItem {
  const made = makeItem(rs, item, qty);
  const def = made.key ? rs.items.find((d) => d.key === made.key) : undefined;
  const stack = ch.inventory.find((i) => (made.key ? i.key === made.key : i.name === made.name) && !i.equipped && !def?.slot);
  if (stack) { stack.qty += qty; return stack; }
  ch.inventory.push(made);
  return made;
}

export function addLoot(rs: Ruleset, ch: Character, loot: Pick<LootResult, "lines" | "coins">): void {
  for (const l of loot.lines) addItem(rs, ch, l.item?.key ?? l.name, l.qty);
  for (const [k, v] of Object.entries(loot.coins)) if (v) ch.coins[k] = (ch.coins[k] ?? 0) + v;
}

export function takeItem(ch: Character, id: string, qty = 1): InventoryItem {
  const i = ch.inventory.findIndex((x) => x.id === id);
  const it = ch.inventory[i];
  if (!it) throw new Error("they aren't carrying that");
  if (it.qty < qty) throw new Error(`only ${it.qty} left`);
  it.qty -= qty;
  if (it.qty <= 0) ch.inventory.splice(i, 1);
  return it;
}

/** Puts an item on or takes it off, making room in the same slot. */
export function equip(rs: Ruleset, ch: Character, id: string, on: boolean): void {
  const it = ch.inventory.find((x) => x.id === id);
  if (!it) throw new Error("they aren't carrying that");
  const d = itemDef(rs, it);
  if (!d?.slot) throw new Error(`${it.name} isn't something you wear or wield`);
  if (!on) { it.equipped = false; return; }
  if (it.qty > 1) { it.qty -= 1; const one = { ...structuredClone(it), id: invId(), qty: 1, equipped: false }; ch.inventory.push(one); equip(rs, ch, one.id, true); return; }
  const inSlot = (s: EquipSlot) => ch.inventory.filter((x) => x.equipped && x.id !== id && itemDef(rs, x)?.slot === s);
  if (d.slot === "armour" || d.slot === "shield") for (const x of inSlot(d.slot)) x.equipped = false;
  if (d.slot === "weapon") {
    const held = inSlot("weapon");
    // three at hand: main, spare and something for range
    if (held.length >= 3) held[0]!.equipped = false;
  }
  if (d.slot === "worn" && inSlot("worn").length >= 5) throw new Error("They're wearing too much already: take something off first");
  it.equipped = true;
}

export function attune(rs: Ruleset, ch: Character, id: string, on: boolean): void {
  const it = ch.inventory.find((x) => x.id === id);
  if (!it || !itemDef(rs, it)?.attune) throw new Error("that item doesn't need attuning");
  if (on && ch.inventory.filter((x) => x.attuned).length >= 3) throw new Error("Already attuned to three items. End one attunement first.");
  it.attuned = on;
}

// ------------------------------------------------------------------ making a character

export interface NewCharacter {
  worldId: string;
  name: string;
  classKey: string;
  ancestry?: string;
  background?: string;
  appearance?: string;
  story?: string;
  abilities?: Record<string, number>;
  skills?: string[];
  choices?: Record<string, string[]>;
  kind?: Character["kind"];
  level?: number;
}

/** A new character at level 1 (or higher, for companions), with every choice
 *  filled in: what was asked for, and the recommended pick for the rest. */
export function createCharacter(rs: Ruleset, o: NewCharacter, id: string): Character {
  if (!knowsCalling(rs, o)) throw new Error(`the rule set has no class "${o.classKey}"`);
  const cls = classOf(rs, o);
  const ch: Character = {
    id, worldId: o.worldId, rulesetId: rs.id, kind: o.kind ?? "pc", name: o.name.trim().slice(0, 60) || "Nameless",
    classKey: cls.key, ancestry: o.ancestry ?? "", background: o.background ?? "", appearance: o.appearance ?? "", story: o.story ?? "",
    level: 1, xp: 0, abilities: { ...cls.base, ...cleanScores(rs, cls, o.abilities) }, skills: [], expertise: [], choices: {}, powers: [], hpRolls: [],
    hp: 1, tempHp: 0, used: {}, inventory: [], coins: { ...cls.coins }, conditions: [], deathSaves: { success: 0, fail: 0 }, notes: "", created: Date.now(), updated: 0,
  };
  const s = cls.skills;
  if (s) {
    const asked = [...new Set(o.skills ?? [])].filter((k) => s.from.includes(k)).slice(0, s.pick);
    ch.skills = [...asked, ...s.recommended.filter((k) => !asked.includes(k))].slice(0, s.pick);
  }
  for (const c of cls.levels.find((l) => l.level === 1)?.choices ?? []) {
    const k = choiceKey(1, c);
    ch.choices[k] = completePicks(rs, ch, c, o.choices?.[k] ?? o.choices?.[c.key]);
  }
  for (const k of cls.kit) {
    const it = makeItem(rs, k.item, k.qty ?? 1);
    if (k.equipped) it.equipped = true;
    ch.inventory.push(it);
  }
  ch.hp = buildSheet(rs, ch).maxHp;
  const target = Math.max(1, o.level ?? 1);
  while (ch.level < target) {
    ch.xp = Math.max(ch.xp, rs.progression?.xp[ch.level] ?? 0);
    const picks: Record<string, string[]> = {};
    for (const c of cls.levels.find((l) => l.level === ch.level + 1)?.choices ?? []) picks[c.key] = o.choices?.[choiceKey(ch.level + 1, c)] ?? [];
    Object.assign(ch, levelUp(rs, ch, { picks, hp: "average", lenient: true }).character);
  }
  return ch;
}

/** Only scores from the standard spread may be moved around: no free 20s. */
function cleanScores(rs: Ruleset, cls: ClassDef, abilities: Record<string, number> | undefined): Record<string, number> {
  if (!abilities) return {};
  const keys = rs.abilities.map((a) => a.key);
  const want = keys.map((k) => abilities[k] ?? cls.base[k] ?? 0).sort((a, b) => a - b).join();
  const have = keys.map((k) => cls.base[k] ?? 0).sort((a, b) => a - b).join();
  if (want !== have) throw new Error("Those scores don't add up: swap the suggested ones around instead");
  return Object.fromEntries(keys.map((k) => [k, abilities[k] ?? cls.base[k] ?? 0]));
}

// ------------------------------------------------------------------ levelling up

/** What a player may change about a hero who hasn't set out yet. */
export type HeroEdit = Partial<Pick<NewCharacter, "name" | "classKey" | "ancestry" | "background" | "appearance" | "story" | "abilities" | "skills" | "choices">> & { color?: string };

/** Calling, scores, skills and choices are open until the first adventure.
 *  After that only who they are can change, and levels come from level-ups. */
export const canRebuild = (ch: Pick<Character, "level" | "xp">) => ch.level === 1 && ch.xp === 0;

export function editCharacter(rs: Ruleset, ch: Character, e: HeroEdit): Character {
  const text = (v: unknown, old: string, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : old);
  const who = { name: text(e.name, ch.name, 60), ancestry: text(e.ancestry, ch.ancestry, 80), background: text(e.background, ch.background, 200), appearance: text(e.appearance, ch.appearance, 1000), story: text(e.story, ch.story, 2000) };
  const color = typeof e.color === "string" && /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : ch.color;
  if (!canRebuild(ch) || !(e.classKey || e.abilities || e.skills || e.choices)) return { ...ch, ...who, color };
  const same = !e.classKey || e.classKey === ch.classKey;
  const made = createCharacter(rs, { worldId: ch.worldId, kind: ch.kind, classKey: e.classKey ?? ch.classKey, ...who, abilities: e.abilities ?? (same ? ch.abilities : undefined), skills: e.skills ?? (same ? ch.skills : undefined), choices: e.choices ?? (same ? ch.choices : undefined) }, ch.id);
  // a new calling brings its own kit; anything extra they carried stays in the bag
  const old = new Set(classOf(rs, ch).kit.map((k) => makeItem(rs, k.item).key ?? k.item)), kit = new Set(made.inventory.map((i) => i.key));
  const extra = ch.inventory.filter((i) => !old.has(i.key ?? i.name) && !kit.has(i.key)).map((i) => ({ ...i, equipped: undefined, attuned: undefined }));
  return { ...ch, ...made, ...who, color, inventory: same ? ch.inventory : [...made.inventory, ...extra], coins: same ? ch.coins : made.coins, created: ch.created };
}

export interface PlannedChoice extends ChoiceDef { options: ChoiceOption[] }
export interface LevelPlan {
  level: number;
  className: string;
  levelName: string;
  /** What you simply get. */
  features: FeatureDef[];
  /** Limited uses that grew, spell slots included. */
  growth: { name: string; from: number; to: number; summary: string }[];
  hp: { kind: "hit-die"; die: string; average: number; con: number } | { kind: "flat"; from: number; to: number };
  choices: PlannedChoice[];
  proficiency?: { from: number; to: number };
}

/** The options of a choice for this character, in plain words, best first. */
export function optionsFor(rs: Ruleset, ch: Character, c: ChoiceDef): ChoiceOption[] {
  const rec = new Set(c.recommended ?? []);
  const sheet = buildSheet(rs, ch);
  switch (c.kind) {
    case "feature": return c.options ?? [];
    case "ability": return (c.from ?? rs.abilities.map((a) => a.key)).filter((k) => (sheet.vars[k] ?? 0) < (rs.progression?.maxScore ?? 20)).map((k) => {
      const a = rs.abilities.find((x) => x.key === k);
      const st = rs.stats.find((x) => x.key === k);
      const now = sheet.vars[k] ?? 0;
      return { key: k, name: a?.name ?? st?.name ?? k, summary: `${ABILITY_HELP[k] ?? st?.help ?? ""} Now ${now}${a && rs.style === "rpg" ? ` (${signed(sheet.vars[`${k}_mod`] ?? 0)})` : ""}.`.trim(), recommended: rec.has(k) };
    });
    case "skill": return (c.from ?? rs.skills.map((s) => s.key)).filter((k) => !sheet.skills.some((s) => s.key === k && s.trained)).map((k) => skillOption(rs, sheet, k, rec));
    case "expertise": return sheet.skills.filter((s) => s.trained && !s.expert && (!c.from || c.from.includes(s.key))).map((s) => skillOption(rs, sheet, s.key, rec));
    case "power": {
      const known = new Set(knownPowers(rs, ch));
      return (rs.powers ?? []).filter((p) => !known.has(p.key) && !p.requires && (c.from ? c.from.includes(p.key) : (!p.classes || p.classes.includes(ch.classKey)) && (p.level ?? 0) <= (c.maxLevel ?? 99) && (p.level ?? 0) >= (c.minLevel ?? 0)))
        .map((p) => ({ key: p.key, name: p.name, summary: p.summary, tip: p.tip, why: p.tip, recommended: rec.has(p.key) }));
    }
  }
}

function skillOption(rs: Ruleset, sheet: Sheet, k: string, rec: Set<string>): ChoiceOption {
  const s = rs.skills.find((x) => x.key === k);
  const now = sheet.skills.find((x) => x.key === k)?.mod ?? 0;
  return { key: k, name: s?.name ?? k, summary: `${s?.summary ?? ""} Now ${signed(now)}.`.trim(), recommended: rec.has(k) };
}

const ABILITY_HELP: Record<string, string> = {
  str: "Heavy weapons, climbing, breaking things.", dex: "Bows and light blades, dodging, sneaking, armour class.", con: "Hit points, for every level you have and will have.",
  int: "Wizard spells, lore and investigation.", wis: "Cleric spells, noticing things, reading people.", cha: "Persuading, bluffing and frightening people.",
};

/** What the next level brings, for the level-up guide. */
export function levelPlan(rs: Ruleset, ch: Character): LevelPlan {
  const cls = classOf(rs, ch);
  const next = ch.level + 1;
  const def = cls.levels.find((l) => l.level === next);
  if (!def) throw new Error(`${cls.name} stops at ${rs.progression?.levelName.toLowerCase() ?? "level"} ${ch.level} in this rule set`);
  const before = buildSheet(rs, ch);
  const up: Character = { ...structuredClone(ch), level: next };
  const after = buildSheet(rs, up);
  const growth = after.resources.flatMap((r) => {
    const was = before.resources.find((x) => x.key === r.key)?.uses ?? 0;
    return r.uses !== was ? [{ name: r.name, from: was, to: r.uses, summary: r.summary }] : [];
  });
  const faces = dieFaces(cls.hitDie);
  return {
    level: next, className: cls.name, levelName: rs.progression?.levelName ?? "Level",
    features: def.features ?? [], growth,
    hp: hpRule(rs.progression?.hp)?.kind === "hit-die"
      ? { kind: "hit-die", die: `1d${faces}`, average: faces / 2 + 1, con: before.vars.con_mod ?? 0 }
      : { kind: "flat", from: before.maxHp, to: after.maxHp },
    // when everything on offer is already known there is nothing left to ask
    choices: (def.choices ?? []).map((c) => { const options = optionsFor(rs, up, c); return { ...c, options, pick: c.kind === "ability" ? c.pick : Math.min(c.pick, options.length) }; }).filter((c) => c.options.length),
    proficiency: after.proficiency !== before.proficiency ? { from: before.proficiency, to: after.proficiency } : undefined,
  };
}

/** Fills a set of picks up to the number asked for with the recommended ones. */
function completePicks(rs: Ruleset, ch: Character, c: ChoiceDef, asked: string[] = []): string[] {
  const opts = optionsFor(rs, ch, c);
  const valid = asked.filter((k) => opts.some((o) => o.key === k));
  const out = c.kind === "ability" ? valid : [...new Set(valid)];
  const order = [...(c.recommended ?? []), ...opts.filter((o) => o.recommended).map((o) => o.key), ...opts.map((o) => o.key)];
  for (const k of order) {
    if (out.length >= c.pick) break;
    if (c.kind === "ability" ? opts.some((o) => o.key === k) : !out.includes(k) && opts.some((o) => o.key === k)) out.push(k);
  }
  if (c.kind === "ability") while (out.length < c.pick && out.length) out.push(out[0]!);
  return out.slice(0, c.pick);
}

/** Half of what it's worth, for things with a price in coin. */
export function sellPrice(rs: Ruleset, it: { key?: string; name: string; value?: string } | undefined): { amount: number; currency: string } | null {
  const m = /^([\d,]+)\s+(\w+)/.exec((it && itemDef(rs, it)?.value) ?? it?.value ?? "");
  const cur = m && rs.currency.find((c) => c.key === m[2] || c.name.toLowerCase().startsWith(m[2]!.toLowerCase().replace(/s$/, "")));
  if (!m || !cur) return null;
  const amount = Math.floor(Number(m[1]!.replace(/,/g, "")) / 2);
  return amount > 0 ? { amount, currency: cur.key } : null;
}

const TITLES = /^(brother|sister|father|mother|old|lord|lady|sir|dame|captain|sergeant|corporal|private|trooper|lieutenant|commander|doctor|dr|mr|mrs|ms|mx|king|queen|prince|princess|the|saint|st|elder|uncle|aunt|auntie|granny|grandfather|master|mistress|deacon)\.?$/i;

/** What you'd call somebody to their face: "Marta" for Marta Quill, "Fenn" for Brother Aldous Fenn. */
export function shortName(name: string): string {
  const w = name.trim().split(/\s+/);
  return TITLES.test(w[0] ?? "") && w.length > 1 ? w.at(-1)! : w[0] ?? "";
}

export interface LevelUpRequest { picks: Record<string, string[]>; hp: "average" | "roll"; /** Fill gaps with recommended picks instead of refusing. */ lenient?: boolean }

/** Applies a level-up after checking every pick against the rules. */
export function levelUp(rs: Ruleset, ch: Character, req: LevelUpRequest, rng: Rng = cryptoRng()): { character: Character; gained: string[]; hpRoll?: number } {
  const sheet = buildSheet(rs, ch);
  if (sheet.nextXp === null) throw new Error(`${ch.name} is already at the top ${sheet.levelName.toLowerCase()}`);
  if (!sheet.canLevel) throw new Error(`${ch.name} needs ${sheet.nextXp - ch.xp} more ${sheet.xpName} first`);
  const plan = levelPlan(rs, ch);
  const up = structuredClone(ch);
  up.level = plan.level;
  const gained: string[] = plan.features.map((f) => f.name);
  for (const c of plan.choices) {
    let picks = req.picks[c.key] ?? [];
    if (req.lenient) picks = completePicks(rs, up, c, picks);
    if (picks.length !== c.pick) throw new Error(`"${c.title}": pick ${c.pick} (you have ${picks.length})`);
    if (c.kind !== "ability" && new Set(picks).size !== picks.length) throw new Error(`"${c.title}": pick different ones`);
    for (const p of picks) {
      const o = c.options.find((x) => x.key === p);
      if (!o) throw new Error(`"${c.title}": ${p} isn't one of the options`);
      gained.push(c.kind === "ability" ? `+1 ${o.name}` : o.name);
    }
    if (c.kind === "ability") for (const k of new Set(picks)) {
      const n = picks.filter((x) => x === k).length;
      if ((sheet.vars[k] ?? 0) + n > (rs.progression?.maxScore ?? 20)) throw new Error(`${k.toUpperCase()} can't go above ${rs.progression?.maxScore ?? 20}`);
    }
    up.choices[choiceKey(plan.level, c)] = picks;
  }
  let hpRoll: number | undefined;
  if (plan.hp.kind === "hit-die") {
    hpRoll = req.hp === "roll" ? roll(plan.hp.die, { rng }).total : plan.hp.average;
    up.hpRolls = [...up.hpRolls, hpRoll];
  }
  const after = buildSheet(rs, up);
  const more = Math.max(0, after.maxHp - sheet.maxHp);
  if (up.hp > 0) up.hp = Math.min(after.maxHp, up.hp + more);
  gained.push(`+${more} ${after.hpName.toLowerCase()}`);
  return { character: up, gained, hpRoll };
}

// ------------------------------------------------------------------ rests

export function longRest(rs: Ruleset, ch: Character): Character {
  const c = structuredClone(ch);
  c.used = {};
  c.effects = [];
  c.tempHp = 0;
  c.deathSaves = { success: 0, fail: 0 };
  c.conditions = c.conditions.filter((x) => !["unconscious", "prone", "poisoned", "frightened", "shaken", "wounded", "battle-shocked", "dying"].includes(x) && !rs.conditions.find((k) => k.key === x)?.rest);
  c.hp = buildSheet(rs, c).maxHp;
  return c;
}

/** A short rest: hit dice spent for healing, short-rest uses back. */
export function shortRest(rs: Ruleset, ch: Character, dice: number, rng: Rng = cryptoRng()): { character: Character; healed: number; rolls: number[]; back: string[] } {
  const c = structuredClone(ch);
  const sheet = buildSheet(rs, c);
  const back: string[] = [], rolls: number[] = [];
  let healed = 0;
  const hd = sheet.resources.find((r) => r.key === "hit-dice");
  const n = Math.max(0, Math.min(Math.floor(dice) || 0, hd?.left ?? 0));
  const die = `1d${dieFaces(classOf(rs, c).hitDie)}`;
  for (let i = 0; i < n && c.hp < sheet.maxHp; i++) {
    const r = roll(die, { rng }).total;
    rolls.push(r);
    const h = Math.min(sheet.maxHp - c.hp, Math.max(1, r + (sheet.vars.con_mod ?? 0)));
    c.hp += h;
    healed += h;
    c.used["hit-dice"] = (c.used["hit-dice"] ?? 0) + 1;
  }
  for (const r of sheet.resources) {
    const used = c.used[r.key] ?? 0;
    if (!used || r.key === "hit-dice") continue;
    if (r.recharge === "short") { c.used[r.key] = 0; back.push(r.name); }
    else if (r.shortRest) { c.used[r.key] = Math.max(0, used - r.shortRest); back.push(`${r.name} (+${Math.min(used, r.shortRest)})`); }
  }
  if (sheet.mods.arcaneRecovery && !c.used["arcane-recovery"]) {
    // give back spell slots worth half the wizard's level, biggest first
    let budget = Math.ceil(c.level / 2), any = false;
    for (let l = Math.min(5, budget); l >= 1; l--) while (budget >= l && (c.used[`slot${l}`] ?? 0) > 0) { c.used[`slot${l}`]! -= 1; budget -= l; any = true; }
    if (any) { c.used["arcane-recovery"] = 1; back.push("spell slots (Arcane Recovery)"); }
  }
  return { character: c, healed, rolls, back };
}

/** Uses that come back when a fight ends. */
export function endFight(rs: Ruleset, ch: Character): void {
  for (const r of buildSheet(rs, ch).resources) if (r.recharge === "fight" || r.recharge === "turn") ch.used[r.key] = 0;
  ch.effects = (ch.effects ?? []).filter((e) => e.ends === "long-rest");
  ch.deathSaves = { success: 0, fail: 0 };
}

// ------------------------------------------------------------------ the party file

export const PARTY_FORMAT = "tta-party";

/** One player in the party file: the readable summary first, then the whole
 *  character document so an import loses nothing. */
export interface PartyPlayer {
  name: string;
  role: "player" | "companion";
  class: string;
  level: number;
  xp: number;
  hp: string;
  armour: number;
  abilities: Record<string, number>;
  skills: { name: string; bonus: number; trained: boolean }[];
  features: { name: string; level: number; description: string }[];
  powers: { name: string; description: string }[];
  uses: { name: string; left: number; max: number }[];
  items: { name: string; qty: number; equipped: boolean; description: string }[];
  coins: Record<string, number>;
  document: Character;
}
export interface PartyFile {
  format: typeof PARTY_FORMAT;
  formatVersion: 1;
  exported: string;
  world: { id: string; name: string };
  ruleset: { id: string; name: string };
  players: PartyPlayer[];
}

export function exportParty(rs: Ruleset, world: { id: string; name: string }, characters: Character[]): PartyFile {
  return {
    format: PARTY_FORMAT, formatVersion: 1, exported: new Date().toISOString(),
    world: { id: world.id, name: world.name }, ruleset: { id: rs.id, name: rs.name },
    players: characters.map((ch) => {
      const s = buildSheet(rs, ch);
      const known = new Set(knownPowers(rs, ch));
      return {
        name: ch.name, role: ch.kind === "companion" ? "companion" : "player", class: s.className, level: ch.level, xp: ch.xp, hp: `${s.hp}/${s.maxHp}`, armour: s.armour.value,
        abilities: Object.fromEntries([...s.abilities.map((a) => [a.name, a.score]), ...s.stats.map((x) => [x.name, x.value])]),
        skills: s.skills.map((k) => ({ name: k.name, bonus: k.mod, trained: k.trained })),
        features: s.features.map((f) => ({ name: f.name, level: f.level, description: f.summary })),
        powers: (rs.powers ?? []).filter((p) => known.has(p.key)).map((p) => ({ name: p.name, description: p.summary })),
        uses: s.resources.map((r) => ({ name: r.name, left: r.left, max: r.uses })),
        items: ch.inventory.map((i) => ({ name: i.name, qty: i.qty, equipped: !!i.equipped, description: i.description })),
        coins: ch.coins, document: { ...ch, draft: undefined, looks: undefined },
      };
    }),
  };
}

/** Reads a party file back, refusing what this rule set can't play. */
export function readPartyFile(rs: Ruleset, data: unknown): Character[] {
  const f = data as Partial<PartyFile>;
  if (!f || f.format !== PARTY_FORMAT || !Array.isArray(f.players)) throw new Error("That isn't a party file");
  if (f.players.length > 60) throw new Error("That party file has too many characters");
  return f.players.map((p, i) => {
    const d = p.document;
    if (!d || typeof d !== "object" || typeof d.name !== "string") throw new Error(`player ${i + 1} has no character document`);
    if (!rs.classes?.some((c) => c.key === d.classKey)) throw new Error(`${d.name}: this world's rules have no "${d.classKey}" (the file is for ${f.ruleset?.name ?? "another game"})`);
    const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : dflt);
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 100) : []);
    const nums = (v: unknown) => Object.fromEntries(Object.entries((v && typeof v === "object" ? v : {}) as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])).slice(0, 60));
    const ch: Character = {
      id: String(d.id ?? ""), worldId: String(d.worldId ?? ""), rulesetId: rs.id, kind: d.kind === "companion" ? "companion" : "pc",
      name: d.name.slice(0, 60), classKey: d.classKey, ancestry: String(d.ancestry ?? "").slice(0, 80), background: String(d.background ?? "").slice(0, 200), appearance: String(d.appearance ?? "").slice(0, 2000), story: String(d.story ?? "").slice(0, 4000),
      level: num(d.level, 1, Math.max(...classOf(rs, d).levels.map((l) => l.level)), 1), xp: num(d.xp, 0, 1e7, 0), abilities: nums(d.abilities), skills: strs(d.skills), expertise: strs(d.expertise),
      choices: Object.fromEntries(Object.entries(d.choices ?? {}).map(([k, v]) => [k, strs(v)])), powers: strs(d.powers), hpRolls: (Array.isArray(d.hpRolls) ? d.hpRolls : []).map((x) => num(x, 1, 20, 4)),
      hp: num(d.hp, 0, 1e4, 1), tempHp: num(d.tempHp, 0, 1e3, 0), used: nums(d.used),
      inventory: (Array.isArray(d.inventory) ? d.inventory : []).slice(0, 300).map((it) => ({ id: String(it.id ?? invId()), key: it.key ? String(it.key) : undefined, name: String(it.name ?? "Something").slice(0, 120), qty: num(it.qty, 1, 1e6, 1), ...(it.equipped ? { equipped: true } : {}), ...(it.attuned ? { attuned: true } : {}), description: String(it.description ?? "").slice(0, 2000), ...(it.rarity ? { rarity: String(it.rarity) } : {}), ...(it.value ? { value: String(it.value) } : {}), ...(it.note ? { note: String(it.note) } : {}) })),
      coins: nums(d.coins), conditions: strs(d.conditions), deathSaves: { success: num(d.deathSaves?.success, 0, 3, 0), fail: num(d.deathSaves?.fail, 0, 3, 0) }, dead: !!d.dead,
      token: d.token, sprite: d.sprite, color: d.color, npcId: d.npcId, notes: String(d.notes ?? "").slice(0, 8000), created: num(d.created, 0, 1e14, Date.now()), updated: 0,
    };
    buildSheet(rs, ch); // throws when something in it can't be worked out
    return ch;
  });
}
