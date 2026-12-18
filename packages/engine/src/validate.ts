// Checks a rule set before it is saved or imported, so a typo in a shared file
// shows up as a readable list instead of a broken roll at the table.

import { checkDice } from "./dice.ts";
import { checkExpr } from "./expr.ts";
import { checkLootTables } from "./loot.ts";
import { RESOLVER_KINDS } from "./rules.ts";
import { hpRule } from "./character.ts";
import { checkSurvival } from "./survival.ts";
import type { Ruleset } from "./types.ts";

export const RULESET_FORMAT = "tta-ruleset";
export const RULESET_FORMAT_VERSION = 1;

export function validateRuleset(rs: unknown): { ok: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  if (!rs || typeof rs !== "object") return { ok: false, errors: ["not an object"], warnings };
  const r = rs as Partial<Ruleset>;
  if (!r.id || typeof r.id !== "string") errors.push("id is missing");
  if (!r.name) errors.push("name is missing");
  if (!["rpg", "wargame", "narrative"].includes(r.style as string)) errors.push(`style must be rpg, wargame or narrative`);
  for (const k of ["abilities", "stats", "skills", "damageTypes", "conditions", "currency", "rarities", "resolutions", "items", "lootTables", "rules"] as const) {
    if (!Array.isArray(r[k])) errors.push(`${k} must be a list`);
  }
  if (!r.dice || typeof r.dice !== "object") errors.push("dice must be an object of named formulas");
  if (errors.length) return { ok: false, errors, warnings };

  const dupes = (name: string, keys: string[]) => {
    const seen = new Set<string>();
    for (const k of keys) { if (seen.has(k)) errors.push(`${name}: "${k}" appears twice`); seen.add(k); }
  };
  dupes("abilities", r.abilities!.map((a) => a.key));
  dupes("stats", r.stats!.map((a) => a.key));
  dupes("resolutions", r.resolutions!.map((a) => a.key));
  dupes("items", r.items!.map((a) => a.key));
  dupes("loot tables", r.lootTables!.map((a) => a.key));

  for (const a of r.abilities!) if (a.modifier) { const e = checkExpr(a.modifier); if (e) errors.push(`ability ${a.key}: ${e}`); }
  for (const s of r.stats!) if (s.formula) { const e = checkExpr(s.formula); if (e) errors.push(`stat ${s.key}: ${e}`); }
  for (const [k, v] of Object.entries(r.dice!)) {
    const e = checkDice(String(v).replace(/\{[^{}]*\}/g, "0"));
    if (e) errors.push(`dice "${k}": ${e}`);
  }
  for (const res of r.resolutions!) {
    if (!RESOLVER_KINDS.includes(res.kind)) errors.push(`resolution ${res.key}: unknown kind "${res.kind}"`);
    const p = res.params ?? {};
    for (const key of ["attackDice", "advantageDice", "disadvantageDice", "dice"]) {
      if (typeof p[key] === "string") { const e = checkDice(p[key] as string); if (e) errors.push(`resolution ${res.key}.${key}: ${e}`); }
    }
    if (Array.isArray(p.woundTable)) for (const row of p.woundTable as { when: string }[]) { const e = checkExpr(row.when); if (e) errors.push(`resolution ${res.key} wound table: ${e}`); }
  }
  if (r.classes?.length && r.progression) {
    const hp = hpRule(r.progression.hp), known = [...r.abilities!, ...r.stats!].map((x) => x.key);
    if (!hp) errors.push(`progression.hp must be a stat such as "${known[0] ?? "W"}", "hit-die" or a number above 0`);
    else if (hp.kind === "stat" && !known.includes(hp.stat)) errors.push(`progression.hp: there is no stat "${hp.stat}" (${known.join(", ")})`);
  }
  for (const t of r.lootTables!) {
    const e = checkDice(t.rolls || "1"); if (e) errors.push(`loot table ${t.key} rolls: ${e}`);
    for (const en of t.entries) {
      if (en.qty) { const q = checkDice(en.qty); if (q) errors.push(`loot table ${t.key} qty: ${q}`); }
      for (const [c, d] of Object.entries(en.coins ?? {})) {
        const q = checkDice(d); if (q) errors.push(`loot table ${t.key} coins ${c}: ${q}`);
        if (!r.currency!.some((cu) => cu.key === c)) warnings.push(`loot table ${t.key} gives "${c}", which is not a currency of this rule set`);
      }
    }
  }
  warnings.push(...checkLootTables(r.lootTables!));
  for (const need of ["chest-common", "chest-rare"]) {
    if (!r.lootTables!.some((t) => t.key === need)) warnings.push(`no "${need}" loot table: generated maps fill their chests from it`);
  }
  checkHeroes(r as Ruleset, errors, warnings, dupes);
  checkSurvival(r as Ruleset, errors, warnings);
  return { ok: errors.length === 0, errors, warnings };
}

/** Callings, powers, creatures and turns: what a hero's sheet and a fight are built from. */
function checkHeroes(r: Ruleset, errors: string[], warnings: string[], dupes: (name: string, keys: string[]) => void): void {
  const items = new Set(r.items.map((i) => i.key)), skills = new Set(r.skills.map((s) => s.key)), powers = new Set((r.powers ?? []).map((p) => p.key)), abilities = new Set(r.abilities.map((a) => a.key)), coins = new Set(r.currency.map((c) => c.key));
  const scores = new Set([...abilities, ...r.stats.map((s) => s.key)]), dice = (at: string, d: unknown) => { if (typeof d === "string" && d) { const e = checkDice(d.replace(/\{[^{}]*\}/g, "0")); if (e) errors.push(`${at}: ${e}`); } };
  dupes("callings", (r.classes ?? []).map((c) => c.key));
  dupes("powers", (r.powers ?? []).map((p) => p.key));
  dupes("creatures", (r.bestiary ?? []).map((b) => b.key));
  for (const i of r.items) if (i.weapon) { dice(`item ${i.key} damage`, i.weapon.damage); if (!(i.weapon.range >= 0)) errors.push(`item ${i.key}: its weapon needs a range`); }

  for (const c of r.classes ?? []) {
    const at = `calling ${c.name || c.key}`;
    if (!c.key || !c.name) { errors.push(`${at}: needs a key and a name`); continue; }
    if (!Array.isArray(c.levels) || !c.levels.length) { errors.push(`${at}: needs at least one level`); continue; }
    for (const k of Object.keys(c.base ?? {})) if (!scores.has(k)) warnings.push(`${at}: starts with "${k}", which isn't an ability or a stat here`);
    for (const k of c.kit ?? []) if (!items.has(k.item)) errors.push(`${at}: its kit has "${k.item}", which isn't an item`);
    for (const k of [...(c.skills?.from ?? []), ...(c.skills?.recommended ?? [])]) if (!skills.has(k)) errors.push(`${at}: there is no skill "${k}"`);
    if (c.skills && c.skills.from.length < c.skills.pick) errors.push(`${at}: picks ${c.skills.pick} skills from ${c.skills.from.length}`);
    for (const k of Object.keys(c.coins ?? {})) if (!coins.has(k)) errors.push(`${at}: starts with "${k}", which isn't money here`);
    for (const lv of c.levels) for (const ch of lv.choices ?? []) {
      const where = `${at}, level ${lv.level}, "${ch.title || ch.key}"`, offered = ch.options?.map((o) => o.key) ?? ch.from;
      if (!(ch.pick >= 1)) errors.push(`${where}: must pick at least 1`);
      if (offered && offered.length < ch.pick) errors.push(`${where}: picks ${ch.pick} from ${offered.length}`);
      const known = ch.kind === "power" ? powers : ch.kind === "skill" || ch.kind === "expertise" ? skills : ch.kind === "ability" ? scores : undefined;
      for (const k of ch.from ?? []) if (known && !known.has(k)) errors.push(`${where}: there is no ${ch.kind === "power" ? "power" : ch.kind === "ability" ? "ability" : "skill"} "${k}"`);
      for (const k of ch.recommended ?? []) if (offered ? !offered.includes(k) : known && !known.has(k)) warnings.push(`${where}: recommends "${k}", which isn't on offer`);
    }
  }
  if (r.classes?.length) {
    if (!r.turn) errors.push("there are callings but no turn rules, so nobody could act in a fight");
    const res = new Set(r.resolutions.map((x) => x.key)), t = r.turn?.resolution;
    for (const [k, v] of Object.entries(t ?? {})) if (v && !res.has(v)) errors.push(`turn rules: ${k} uses the resolution "${v}", which isn't there`);
    if (r.turn && !r.turn.slots?.length) errors.push("turn rules: a turn needs at least one kind of action");
  }
  for (const b of r.bestiary ?? []) {
    const at = `creature ${b.name || b.key}`;
    if (!b.key || !b.name) { errors.push(`${at}: needs a key and a name`); continue; }
    if (!(b.maxHp >= 1)) errors.push(`${at}: needs at least 1 hit point`);
    if (!b.stats || typeof b.stats !== "object") errors.push(`${at}: needs stats`);
    if (!Array.isArray(b.attacks)) { errors.push(`${at}: attacks must be a list`); continue; }
    if (!b.attacks.length) warnings.push(`${at}: has no attacks, so it can't hurt anybody`);
    if (!b.summary) warnings.push(`${at}: has no description`);
    for (const a of b.attacks) {
      dice(`${at}, ${a.name}`, a.damage);
      if (!(a.range >= 0)) errors.push(`${at}, ${a.name}: needs a range`);
      if (!a.damage && a.harm === undefined && !a.profile) errors.push(`${at}, ${a.name}: does no damage`);
    }
  }
}

/** The file written by "export". */
export interface RulesetFile {
  format: typeof RULESET_FORMAT;
  formatVersion: number;
  exported: string;
  ruleset: Ruleset;
}

export function exportRuleset(rs: Ruleset): RulesetFile {
  return { format: RULESET_FORMAT, formatVersion: RULESET_FORMAT_VERSION, exported: new Date().toISOString(), ruleset: rs };
}

/** Accepts an exported file or a bare rule set. */
export function readRulesetFile(data: unknown): Ruleset {
  const d = data as Partial<RulesetFile> & Partial<Ruleset>;
  const rs = (d && d.format === RULESET_FORMAT ? d.ruleset : d) as Ruleset;
  const v = validateRuleset(rs);
  if (!v.ok) throw new Error(`That rule set has problems: ${v.errors.join("; ")}`);
  return rs;
}
