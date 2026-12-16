// Rule resolvers.
//
// A rule set does not contain code. It picks one of these resolvers for each of
// its resolutions and fills in the resolver's parameters (crit range, wound
// table, outcome bands, ...). That keeps shared rule sets safe to import while
// still covering d20 games, d6 wargames, 2d6 story games and d100 games.

import { roll, rollPool, estimateFn, type RollResult, type Estimate } from "./dice.ts";
import { evaluate } from "./expr.ts";
import { cryptoRng, type Rng } from "./rng.ts";
import type { ResolutionDef, ResolutionStep, Ruleset } from "./types.ts";

export interface Resolved {
  summary: string;
  steps: ResolutionStep[];
  outcome: Record<string, unknown>;
}

const num = (v: unknown, d = 0): number => {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return typeof n === "number" && Number.isFinite(n) ? n : d;
};
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : v === undefined || v === null ? d : String(v));
const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x).trim().toLowerCase()).filter(Boolean)
  : typeof v === "string" ? v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)
  : [];
const sign = (n: number) => (n >= 0 ? `+${n}` : String(n));

/** A number or dice notation ("D6", "2D3+1") rolled to a number. */
export function rollValue(v: unknown, rng: Rng): number {
  if (typeof v === "number") return v;
  const s = str(v).trim();
  if (!s) return 0;
  if (/^-?\d+$/.test(s)) return Number(s);
  return roll(s.replace(/D/g, "d"), { rng }).total;
}

// ------------------------------------------------------------------ d20 attack

export interface DamageApplied { type: string; rolled: number; applied: number; note: string }

/** Applies resistance, vulnerability and immunity to typed damage, 5e style:
 *  each type separately, resistance before vulnerability, halves rounded down. */
export function applyDamageTypes(
  byTag: Record<string, number>,
  defender: { resistances?: unknown; vulnerabilities?: unknown; immunities?: unknown },
  params: { resistance?: number; vulnerability?: number; immunity?: number } = {},
): { lines: DamageApplied[]; total: number } {
  const res = list(defender.resistances), vul = list(defender.vulnerabilities), imm = list(defender.immunities);
  const rMul = params.resistance ?? 0.5, vMul = params.vulnerability ?? 2, iMul = params.immunity ?? 0;
  const lines: DamageApplied[] = [];
  let total = 0;
  for (const [type, rolled] of Object.entries(byTag)) {
    let v = Math.max(0, rolled);
    const notes: string[] = [];
    if (imm.includes(type) || imm.includes("all")) { v = Math.floor(v * iMul); notes.push("immune"); }
    else {
      if (res.includes(type) || res.includes("all")) { v = Math.floor(v * rMul); notes.push("resisted"); }
      if (vul.includes(type)) { v = Math.floor(v * vMul); notes.push("vulnerable"); }
    }
    lines.push({ type: type || "untyped", rolled, applied: v, note: notes.join(", ") });
    total += v;
  }
  return { lines, total };
}

function d20Attack(p: Record<string, unknown>, input: Record<string, unknown>, rng: Rng): Resolved {
  const bonus = num(input.attackBonus);
  const ac = num(input.ac, 10);
  const adv = str(input.advantage, "normal");
  const dice = adv === "advantage" ? str(p.advantageDice, "2d20kh1") : adv === "disadvantage" ? str(p.disadvantageDice, "2d20kl1") : str(p.attackDice, "1d20");
  const attack = roll(`${dice}${bonus ? sign(bonus) : ""}`, { rng });
  const nat = attack.natural ?? 0;
  const critOn = num(input.critOn, num(p.critOn, 20));
  const fumbleOn = num(p.fumbleOn, 1);
  const crit = nat >= critOn;
  const fumble = nat <= fumbleOn;
  let hit = attack.total >= ac;
  if (crit && p.naturalCritAlwaysHits !== false) hit = true;
  if (fumble && p.naturalFumbleAlwaysMisses !== false) hit = false;
  const steps: ResolutionStep[] = [{
    label: "Attack roll",
    dice: attack.terms[0]?.dice.filter((d) => !d.rerolled).map((d) => d.value),
    text: `${attack.text} vs AC ${ac}: ${crit ? "critical hit!" : fumble ? "natural " + nat + ", miss" : hit ? "hit" : "miss"}`,
  }];
  const outcome: Record<string, unknown> = { hit, crit, fumble, attackTotal: attack.total, natural: nat };
  let summary = `${hit ? (crit ? "Critical hit" : "Hit") : "Miss"} (${attack.total} vs AC ${ac})`;
  const dmgExpr = str(input.damage);
  if (hit && dmgExpr) {
    const dmg = roll(dmgExpr, { rng, critical: crit, critRule: (str(p.critRule, "double-dice") as "double-dice") });
    const applied = applyDamageTypes(dmg.byTag, (input.defender ?? {}) as Record<string, unknown>, p as Record<string, number>);
    steps.push({ label: crit ? "Damage (critical)" : "Damage", text: dmg.text });
    for (const l of applied.lines) if (l.note) steps.push({ label: l.type, text: `${l.rolled} → ${l.applied} (${l.note})` });
    outcome.damage = applied.total;
    outcome.damageRolled = dmg.total;
    outcome.damageByType = Object.fromEntries(applied.lines.map((l) => [l.type, l.applied]));
    summary += `: ${applied.total} damage`;
  }
  return { summary, steps, outcome };
}

// ------------------------------------------------------------------ d20 check

function d20Check(p: Record<string, unknown>, input: Record<string, unknown>, rng: Rng): Resolved {
  const mod = num(input.modifier);
  const dc = num(input.dc, 10);
  const adv = str(input.advantage, "normal");
  const dice = adv === "advantage" ? str(p.advantageDice, "2d20kh1") : adv === "disadvantage" ? str(p.disadvantageDice, "2d20kl1") : str(p.dice, "1d20");
  const r = roll(`${dice}${mod ? sign(mod) : ""}`, { rng });
  let success = r.total >= dc;
  const nat = r.natural ?? 0;
  if (p.natural20Succeeds && nat === 20) success = true;
  if (p.natural1Fails && nat === 1) success = false;
  return {
    summary: `${success ? "Success" : "Failure"} (${r.total} vs DC ${dc})`,
    steps: [{ label: str(input.label, "Check"), dice: r.terms[0]?.dice.filter((d) => !d.rerolled).map((d) => d.value), text: `${r.text} vs DC ${dc}` }],
    outcome: { success, total: r.total, margin: r.total - dc, natural: nat },
  };
}

// ------------------------------------------------------------------ d6 pool attack (wargame)

export interface PoolKeywords {
  sustainedHits: number;
  lethalHits: boolean;
  devastatingWounds: boolean;
  twinLinked: boolean;
  torrent: boolean;
  blast: boolean;
  rapidFire: number;
  melta: number;
  heavy: boolean;
  lance: boolean;
  ignoresCover: boolean;
  hazardous: boolean;
  anti: { keyword: string; on: number }[];
}

/** Reads weapon keywords such as "Sustained Hits 2", "Anti-Infantry 4+", "Melta 2". */
export function parseKeywords(kws: unknown): PoolKeywords {
  const out: PoolKeywords = {
    sustainedHits: 0, lethalHits: false, devastatingWounds: false, twinLinked: false, torrent: false, blast: false,
    rapidFire: 0, melta: 0, heavy: false, lance: false, ignoresCover: false, hazardous: false, anti: [],
  };
  for (const k of list(kws)) {
    let m: RegExpExecArray | null;
    if ((m = /^sustained hits\s*(\d+)?/.exec(k))) out.sustainedHits += Number(m[1] ?? 1);
    else if (k === "lethal hits") out.lethalHits = true;
    else if (k === "devastating wounds") out.devastatingWounds = true;
    else if (k === "twin-linked" || k === "twin linked") out.twinLinked = true;
    else if (k === "torrent") out.torrent = true;
    else if (k === "blast") out.blast = true;
    else if ((m = /^rapid fire\s*(\d+)?/.exec(k))) out.rapidFire += Number(m[1] ?? 1);
    else if ((m = /^melta\s*(\d+)?/.exec(k))) out.melta += Number(m[1] ?? 2);
    else if (k === "heavy") out.heavy = true;
    else if (k === "lance") out.lance = true;
    else if (k === "ignores cover") out.ignoresCover = true;
    else if (k === "hazardous") out.hazardous = true;
    else if ((m = /^anti-?\s*(.+?)\s+(\d)\+?$/.exec(k))) out.anti.push({ keyword: m[1]!.trim(), on: Number(m[2]) });
  }
  return out;
}

function woundNeed(table: unknown, S: number, T: number): number {
  const rows = Array.isArray(table) ? (table as { when: string; need: number }[]) : DEFAULT_WOUND_TABLE;
  for (const row of rows) if (evaluate(row.when, { S, T }) !== 0) return row.need;
  return 4;
}

export const DEFAULT_WOUND_TABLE = [
  { when: "S >= T * 2", need: 2 },
  { when: "S > T", need: 3 },
  { when: "S == T", need: 4 },
  { when: "S * 2 <= T", need: 6 },
  { when: "S < T", need: 5 },
];

type Reroll = "ones" | "fails" | "" ;

function rollStage(n: number, need: number, mod: number, critOn: number, reroll: Reroll, rng: Rng) {
  const faces: number[] = [], pass: boolean[] = [], crit: boolean[] = [];
  for (let i = 0; i < n; i++) {
    let f = rng.int(1, 6);
    const ok = (x: number) => x !== 1 && (x === 6 || x + mod >= need);
    if ((reroll === "ones" && f === 1) || (reroll === "fails" && !ok(f))) f = rng.int(1, 6);
    faces.push(f);
    const c = f >= critOn;
    crit.push(c);
    pass.push(c || ok(f));
  }
  return { faces, pass, crit };
}

function poolAttack(p: Record<string, unknown>, input: Record<string, unknown>, rng: Rng): Resolved {
  const w = (input.weapon ?? {}) as Record<string, unknown>;
  const t = (input.target ?? {}) as Record<string, unknown>;
  const ctx = (input.context ?? {}) as Record<string, unknown>;
  const kw = parseKeywords(w.keywords);
  const cap = num(p.modifierCap, 1);
  const clampMod = (m: number) => Math.max(-cap, Math.min(cap, m));
  const critHit = num(p.critHitOn, 6), critWoundBase = num(p.critWoundOn, 6);
  const steps: ResolutionStep[] = [];
  const firing = Math.max(1, num(ctx.firingModels, 1));
  const targetModels = Math.max(1, num(t.models, 1));
  const targetKws = list(t.keywords);

  // attacks
  let attacks = 0;
  const atkRolls: number[] = [];
  for (let i = 0; i < firing; i++) {
    let a = rollValue(w.attacks ?? 1, rng);
    if (kw.rapidFire && ctx.halfRange) a += kw.rapidFire;
    if (kw.blast) a += Math.floor(targetModels / 5);
    atkRolls.push(a);
    attacks += a;
  }
  steps.push({ label: "Attacks", text: `${attacks} attacks${firing > 1 ? ` from ${firing} models` : ""}${kw.blast ? " (blast)" : ""}${kw.rapidFire && ctx.halfRange ? " (rapid fire)" : ""}` });

  // cover: "hit" (current editions) makes the attacker's skill 1 worse, a stat
  // change outside the +/-1 roll cap; "save" adds to the armour save instead.
  const coverMode = str(p.coverMode, "save");
  const sv0 = num(t.save, 7);
  const coverApplies = !!t.cover && !kw.ignoresCover;
  const coverOnHit = coverApplies && coverMode === "hit";

  // hits
  const skill = Math.min(6, num(w.skill, 4) + (coverOnHit ? num(p.coverBonus, 1) : 0));
  const hitMod = clampMod(num(ctx.hitMod) + (kw.heavy && ctx.stationary ? 1 : 0));
  let hits = 0, autoWounds = 0;
  if (kw.torrent) {
    hits = attacks;
    steps.push({ label: "Hit rolls", text: `Torrent: all ${attacks} hit automatically` });
  } else {
    const r = rollStage(attacks, skill, hitMod, critHit, str(ctx.rerollHits) as Reroll, rng);
    let crits = 0;
    r.pass.forEach((ok, i) => {
      if (!ok) return;
      if (r.crit[i]) {
        crits++;
        hits += kw.sustainedHits;
        if (kw.lethalHits) { autoWounds++; return; }
      }
      hits++;
    });
    steps.push({
      label: "Hit rolls",
      dice: r.faces, pass: r.pass, crit: r.crit,
      text: `${r.pass.filter(Boolean).length} of ${attacks} hit on ${skill}+${coverOnHit ? " (target in cover)" : ""}${hitMod ? ` (${sign(hitMod)})` : ""}; ${crits} critical` +
        (kw.sustainedHits && crits ? `, +${crits * kw.sustainedHits} sustained` : "") +
        (kw.lethalHits && autoWounds ? `, ${autoWounds} wound automatically (lethal)` : ""),
    });
  }

  // wounds
  const S = num(w.strength, 4), T = num(t.toughness, 4);
  const need = woundNeed(p.woundTable, S, T);
  const woundMod = clampMod(num(ctx.woundMod) + (kw.lance && ctx.charged ? 1 : 0));
  let critWound = critWoundBase;
  for (const a of kw.anti) if (targetKws.includes(a.keyword)) critWound = Math.min(critWound, a.on);
  const wr = rollStage(hits, need, woundMod, critWound, kw.twinLinked ? "fails" : (str(ctx.rerollWounds) as Reroll), rng);
  let wounds = autoWounds, devastating = 0;
  wr.pass.forEach((ok, i) => {
    if (!ok) return;
    if (wr.crit[i] && kw.devastatingWounds) devastating++;
    else wounds++;
  });
  steps.push({
    label: "Wound rolls",
    dice: wr.faces, pass: wr.pass, crit: wr.crit,
    text: `S${S} vs T${T}: need ${need}+${woundMod ? ` (${sign(woundMod)})` : ""}${critWound < 6 ? `, critical on ${critWound}+` : ""}; ` +
      `${wr.pass.filter(Boolean).length} of ${hits} wound` + (devastating ? `, ${devastating} devastating (no save)` : "") +
      (autoWounds ? `, plus ${autoWounds} lethal` : ""),
  });

  // saves
  const ap = num(w.ap); // 0, -1, -2 ... (a positive number is read as negative)
  const apVal = ap > 0 ? -ap : ap;
  const sv = sv0;
  const inCover = coverApplies && coverMode === "save" && !(sv <= num(p.coverMinSave, 3) && apVal === 0);
  const saveMod = clampMod(num(ctx.saveMod) + (inCover ? num(p.coverBonus, 1) : 0));
  const armourNeed = sv - apVal - saveMod; // AP -2 makes a 3+ into a 5+
  const inv = num(t.invuln, 0);
  const useInv = inv > 0 && inv < armourNeed;
  const saveNeed = useInv ? inv : armourNeed;
  const svr = rollStage(wounds, saveNeed, 0, 7, "", rng);
  // a save passes on need+, never on a 1; a 7+ can't be made
  const failed = svr.faces.filter((f, i) => { void i; return !(f !== 1 && f >= saveNeed && saveNeed <= 6); }).length;
  steps.push({
    label: "Saving throws",
    dice: svr.faces, pass: svr.faces.map((f) => f !== 1 && f >= saveNeed && saveNeed <= 6),
    text: saveNeed > 6 ? `No save possible (needs ${saveNeed}+); ${wounds} go through`
      : `${useInv ? "Invulnerable" : "Armour"} save ${saveNeed}+${inCover ? " (in cover)" : ""}: ${wounds - failed} saved, ${failed} fail`,
  });

  // damage, model by model; excess damage on a model is lost
  const fnp = num(t.fnp, 0);
  const W = Math.max(1, num(t.wounds, 1));
  let current = num(t.woundsLeft, W);
  let slain = 0, dealt = 0, ignored = 0;
  const unsaved = failed + devastating;
  const dmgRolls: number[] = [];
  for (let i = 0; i < unsaved && slain < targetModels; i++) {
    let d = rollValue(w.damage ?? 1, rng);
    if (kw.melta && ctx.halfRange) d += kw.melta;
    if (fnp) {
      let keep = 0;
      for (let j = 0; j < d; j++) if (rng.int(1, 6) >= fnp) ignored++; else keep++;
      d = keep;
    }
    dmgRolls.push(d);
    const take = Math.min(d, current);
    dealt += take;
    current -= take;
    if (current <= 0) { slain++; current = W; }
  }
  steps.push({
    label: "Damage",
    dice: dmgRolls,
    text: `${unsaved} unsaved × D ${str(w.damage, "1")}${kw.melta && ctx.halfRange ? ` +${kw.melta} melta` : ""}: ${dealt} damage` +
      (fnp ? `, ${ignored} ignored (feel no pain ${fnp}+)` : "") + `, ${slain} model${slain === 1 ? "" : "s"} destroyed`,
  });
  if (kw.hazardous) {
    const h = rng.int(1, 6), failOn = num(p.hazardousOn, 1);
    steps.push({ label: "Hazardous", dice: [h], pass: [h > failOn], text: h <= failOn ? `Rolled ${h}: the bearer suffers the hazard` : `Rolled ${h}: safe` });
  }
  return {
    summary: `${attacks} attacks → ${hits} hits → ${wounds + devastating} wounds → ${unsaved} unsaved → ${dealt} damage, ${slain} destroyed`,
    steps,
    outcome: { attacks, hits, wounds: wounds + devastating, unsaved, damage: dealt, slain, woundsLeftOnModel: current === W ? null : current },
  };
}

// ------------------------------------------------------------------ quality / defense

function qualityDefense(p: Record<string, unknown>, input: Record<string, unknown>, rng: Rng): Resolved {
  const w = (input.weapon ?? {}) as Record<string, unknown>;
  const t = (input.target ?? {}) as Record<string, unknown>;
  const kws = list(w.keywords);
  const quality = num(w.quality, 4), defense = num(t.defense, 4);
  const ap = Math.abs(num(w.ap));
  const attacks = rollValue(w.attacks ?? 1, rng);
  const blast = Number(/blast\((\d+)\)/.exec(kws.join(" "))?.[1] ?? 1);
  const deadly = Number(/deadly\((\d+)\)/.exec(kws.join(" "))?.[1] ?? 1);
  const rending = kws.includes("rending");
  const reliable = kws.includes("reliable");
  const need = reliable ? 2 : quality;
  const faces: number[] = [], pass: boolean[] = [];
  let hits = 0, rends = 0;
  for (let i = 0; i < attacks; i++) {
    const f = rng.int(1, 6);
    const ok = f === 6 || (f !== 1 && f + num(input.hitMod) >= need);
    faces.push(f); pass.push(ok);
    if (ok) {
      const n = Math.min(blast, Math.max(1, num(t.models, 1)));
      hits += n;
      if (rending && f === 6) rends += n;
    }
  }
  const steps: ResolutionStep[] = [{ label: "Hit rolls", dice: faces, pass, text: `${pass.filter(Boolean).length} of ${attacks} hit on ${need}+${blast > 1 ? `, blast ×${blast}` : ""} → ${hits} hits` }];
  const sfaces: number[] = [], spass: boolean[] = [];
  let wounds = 0;
  for (let i = 0; i < hits; i++) {
    const thisAp = i < rends ? Math.max(ap, 4) : ap;
    const f = rng.int(1, 6);
    const ok = f !== 1 && (f === 6 || f - thisAp >= defense);
    sfaces.push(f); spass.push(ok);
    if (!ok) wounds += deadly;
  }
  steps.push({ label: "Defense rolls", dice: sfaces, pass: spass, text: `Defense ${defense}+ with AP(${ap})${rends ? `, ${rends} rending` : ""}: ${spass.filter(Boolean).length} blocked → ${wounds} wounds${deadly > 1 ? ` (deadly ×${deadly})` : ""}` });
  const tough = Math.max(1, num(t.tough, 1));
  const slain = Math.min(num(t.models, 1), Math.floor(wounds / tough));
  steps.push({ label: "Casualties", text: `Tough(${tough}): ${slain} destroyed` });
  return { summary: `${attacks} attacks → ${hits} hits → ${wounds} wounds, ${slain} destroyed`, steps, outcome: { attacks, hits, wounds, slain } };
}

// ------------------------------------------------------------------ outcome bands (PbtA, Fate, custom)

interface Band { min?: number; max?: number; label: string; tone?: "success" | "mixed" | "fail" | "crit"; text?: string }

function bandCheck(p: Record<string, unknown>, input: Record<string, unknown>, rng: Rng): Resolved {
  const mod = num(input.modifier);
  const dice = str(input.dice, str(p.dice, "2d6"));
  const r = roll(`${dice}${mod ? sign(mod) : ""}`, { rng });
  const bands = (Array.isArray(p.bands) ? p.bands : []) as Band[];
  const band = bands.find((b) => (b.min === undefined || r.total >= b.min) && (b.max === undefined || r.total <= b.max));
  return {
    summary: `${band?.label ?? "No result"} (${r.total})`,
    steps: [{ label: str(input.label, "Roll"), dice: r.terms.flatMap((t) => t.dice.filter((d) => !d.rerolled && !d.dropped).map((d) => d.value)), text: r.text }, ...(band?.text ? [{ label: band.label, text: band.text }] : [])],
    outcome: { total: r.total, band: band?.label ?? null, tone: band?.tone ?? null },
  };
}

// ------------------------------------------------------------------ d100 roll-under

function d100Under(p: Record<string, unknown>, input: Record<string, unknown>, rng: Rng): Resolved {
  const skill = num(input.skill, 50);
  const bonus = Math.trunc(num(input.bonusDice)); // +n bonus dice, -n penalty dice
  const units = rng.int(0, 9);
  const tensOptions = [rng.int(0, 9)];
  for (let i = 0; i < Math.abs(bonus); i++) tensOptions.push(rng.int(0, 9));
  const values = tensOptions.map((t) => (t * 10 + units === 0 ? 100 : t * 10 + units));
  const value = bonus > 0 ? Math.min(...values) : bonus < 0 ? Math.max(...values) : values[0]!;
  const extreme = Math.floor(skill / num(p.extremeDivisor, 5));
  const hard = Math.floor(skill / num(p.hardDivisor, 2));
  const fumbleAt = skill < num(p.lowSkillThreshold, 50) ? num(p.fumbleLowSkill, 96) : num(p.fumbleHigh, 100);
  let level: string, tone: string;
  if (value === 1) { level = "Critical success"; tone = "crit"; }
  else if (value >= fumbleAt) { level = "Fumble"; tone = "fail"; }
  else if (value <= extreme) { level = "Extreme success"; tone = "success"; }
  else if (value <= hard) { level = "Hard success"; tone = "success"; }
  else if (value <= skill) { level = "Regular success"; tone = "success"; }
  else { level = "Failure"; tone = "fail"; }
  return {
    summary: `${level} (${value} vs ${skill})`,
    steps: [{ label: "Percentile", dice: values, text: `${values.join(" / ")}${bonus ? (bonus > 0 ? " (bonus)" : " (penalty)") : ""} → ${value} vs ${skill} (hard ${hard}, extreme ${extreme})` }],
    outcome: { value, level, tone, success: tone !== "fail" },
  };
}

// ------------------------------------------------------------------ dispatch

const RESOLVERS: Record<ResolutionDef["kind"], (p: Record<string, unknown>, i: Record<string, unknown>, r: Rng) => Resolved> = {
  "d20-attack": d20Attack,
  "d20-check": d20Check,
  "d6-pool-attack": poolAttack,
  "quality-defense": qualityDefense,
  "band-check": bandCheck,
  "d100-under": d100Under,
};

export const RESOLVER_KINDS = Object.keys(RESOLVERS) as ResolutionDef["kind"][];

/** What each resolver reads from its input, for building forms. */
export const RESOLVER_INPUTS: Record<ResolutionDef["kind"], { key: string; label: string; type: "number" | "text" | "dice" | "list" | "select" | "bool"; options?: string[]; group?: string }[]> = {
  "d20-attack": [
    { key: "attackBonus", label: "Attack bonus", type: "number" },
    { key: "ac", label: "Target AC", type: "number" },
    { key: "advantage", label: "Advantage", type: "select", options: ["normal", "advantage", "disadvantage"] },
    { key: "damage", label: "Damage (e.g. 1d8+3[slashing])", type: "dice" },
    { key: "defender.resistances", label: "Resistances", type: "list" },
    { key: "defender.vulnerabilities", label: "Vulnerabilities", type: "list" },
    { key: "defender.immunities", label: "Immunities", type: "list" },
  ],
  "d20-check": [
    { key: "modifier", label: "Modifier", type: "number" },
    { key: "dc", label: "DC", type: "number" },
    { key: "advantage", label: "Advantage", type: "select", options: ["normal", "advantage", "disadvantage"] },
  ],
  "d6-pool-attack": [
    { key: "weapon.attacks", label: "Attacks (A)", type: "dice", group: "Weapon" },
    { key: "weapon.skill", label: "BS/WS (x+)", type: "number", group: "Weapon" },
    { key: "weapon.strength", label: "Strength", type: "number", group: "Weapon" },
    { key: "weapon.ap", label: "AP", type: "number", group: "Weapon" },
    { key: "weapon.damage", label: "Damage", type: "dice", group: "Weapon" },
    { key: "weapon.keywords", label: "Keywords", type: "list", group: "Weapon" },
    { key: "context.firingModels", label: "Firing models", type: "number", group: "Situation" },
    { key: "context.halfRange", label: "Half range", type: "bool", group: "Situation" },
    { key: "context.stationary", label: "Remained stationary", type: "bool", group: "Situation" },
    { key: "context.charged", label: "Charged", type: "bool", group: "Situation" },
    { key: "context.hitMod", label: "Hit modifier", type: "number", group: "Situation" },
    { key: "context.woundMod", label: "Wound modifier", type: "number", group: "Situation" },
    { key: "context.rerollHits", label: "Re-roll hits", type: "select", options: ["", "ones", "fails"], group: "Situation" },
    { key: "context.rerollWounds", label: "Re-roll wounds", type: "select", options: ["", "ones", "fails"], group: "Situation" },
    { key: "target.toughness", label: "Toughness", type: "number", group: "Target" },
    { key: "target.save", label: "Save (x+)", type: "number", group: "Target" },
    { key: "target.invuln", label: "Invulnerable (x+)", type: "number", group: "Target" },
    { key: "target.wounds", label: "Wounds per model", type: "number", group: "Target" },
    { key: "target.models", label: "Models", type: "number", group: "Target" },
    { key: "target.fnp", label: "Feel no pain (x+)", type: "number", group: "Target" },
    { key: "target.cover", label: "In cover", type: "bool", group: "Target" },
    { key: "target.keywords", label: "Target keywords", type: "list", group: "Target" },
  ],
  "quality-defense": [
    { key: "weapon.attacks", label: "Attacks", type: "dice", group: "Weapon" },
    { key: "weapon.quality", label: "Quality (x+)", type: "number", group: "Weapon" },
    { key: "weapon.ap", label: "AP", type: "number", group: "Weapon" },
    { key: "weapon.keywords", label: "Rules (Blast(3), Deadly(3), Rending, Reliable)", type: "list", group: "Weapon" },
    { key: "target.defense", label: "Defense (x+)", type: "number", group: "Target" },
    { key: "target.tough", label: "Tough", type: "number", group: "Target" },
    { key: "target.models", label: "Models", type: "number", group: "Target" },
  ],
  "band-check": [
    { key: "modifier", label: "Modifier (stat)", type: "number" },
  ],
  "d100-under": [
    { key: "skill", label: "Skill %", type: "number" },
    { key: "bonusDice", label: "Bonus (+) / penalty (-) dice", type: "number" },
  ],
};

/** Resolves one action under a rule set's resolution. */
export function resolve(def: ResolutionDef, input: Record<string, unknown>, rng: Rng = cryptoRng()): Resolved {
  const fn = RESOLVERS[def.kind];
  if (!fn) throw new Error(`unknown resolver "${def.kind}"`);
  return fn(def.params ?? {}, input, rng);
}

/** Runs a resolution many times and summarises one numeric outcome, for
 *  "mathhammer": what does this weapon do on average against that target. */
export function simulate(def: ResolutionDef, input: Record<string, unknown>, field: string, samples = 2000, rng: Rng = cryptoRng()): Estimate {
  return estimateFn(() => {
    const v = resolve(def, input, rng).outcome[field];
    return typeof v === "number" ? v : v ? 1 : 0;
  }, samples);
}

/** Sets a dotted key ("weapon.ap") in a nested input object. */
export function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let o = obj;
  for (const k of parts.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== "object") o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[parts[parts.length - 1]!] = value;
}

export function getPath(obj: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/** An ability modifier under the rule set's formula. */
export function abilityModifier(rs: Ruleset, ability: string, score: number): number {
  const def = rs.abilities.find((a) => a.key === ability);
  return Math.floor(evaluate(def?.modifier ?? "floor((score - 10) / 2)", { score }));
}

/** Rolls a named formula from the rule set (initiative, ...), with {stat}
 *  placeholders filled from vars. */
export function rollNamed(rs: Ruleset, key: string, vars: Record<string, unknown> = {}, rng: Rng = cryptoRng()): RollResult {
  const tpl = rs.dice[key];
  if (!tpl) throw new Error(`the rule set has no "${key}" roll`);
  const filled = tpl.replace(/\{([^{}]+)\}/g, (_, e: string) => {
    const v = Math.floor(evaluate(e, vars));
    return String(v);
  }).replace(/\+-/g, "-").replace(/-\+/g, "-").replace(/--/g, "+");
  return roll(filled, { rng });
}

export { rollPool };
