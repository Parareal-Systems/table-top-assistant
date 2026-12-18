// Fights, for every kind of game the rule sets describe.
//
// The engine owns the rules: what a turn allows, why an action isn't available,
// what an attack does. It works on plain "fighters" built from tokens, sheets
// and monster entries, and changes them in place. The server decides when to
// call it, saves the result and tells the table.

import { buildSheet, checkMod, damageAt, fill, type Sheet, type SheetAction } from "./character.ts";
import { roll } from "./dice.ts";
import { evaluate } from "./expr.ts";
import { ahead, cellsApart, type Grid } from "./grid.ts";
import { cryptoRng, type Rng } from "./rng.ts";
import { applyDamageTypes, resolve, type Resolved } from "./rules.ts";
import type { ActionDef, Character, MonsterAttack, MonsterDef, ResolutionDef, ResolutionStep, Ruleset, Status, StatusDef, TurnRules, WeaponDef } from "./types.ts";

// ------------------------------------------------------------------ fighters

export interface Fighter {
  id: string;
  name: string;
  side: "party" | "foe";
  x: number;
  y: number;
  size: number;
  /** The grid they stand on: it decides what is how far away. */
  grid: Grid;
  hp: number;
  maxHp: number;
  tempHp: number;
  effects: Status[];
  conditions: string[];
  reacted: boolean;
  /** Party members. */
  ch?: Character;
  /** Monsters. */
  monster?: MonsterDef;
  /** Standing in terrain that gives cover. */
  inCover?: boolean;
}

export interface FightLog { text: string; steps?: ResolutionStep[]; outcome?: Record<string, unknown>; kind?: ResolutionDef["kind"]; tone?: "good" | "bad" | "info" }

const num = (v: unknown, d = 0) => { const n = Number(v); return v !== undefined && v !== null && v !== "" && Number.isFinite(n) ? n : d; };
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : []);
const signed = (n: number) => (n >= 0 ? `+${n}` : String(n));

export const isDown = (f: Fighter) => f.hp <= 0;
export const canAct = (f: Fighter) => !isDown(f) && !f.effects.some((e) => e.mods?.noActions) && !f.conditions.some((c) => ["stunned", "paralyzed", "unconscious", "incapacitated", "petrified"].includes(c));

export function sheetOf(rs: Ruleset, f: Fighter): Sheet | null { return f.ch ? buildSheet(rs, f.ch, f.effects) : null; }

interface Defence { ac: number; resist: string[]; vulnerable: string[]; immune: string[]; T: number; Sv: number; invuln: number; fnp: number; soak: number; save: (ability: string) => number; keywords: string[] }

function defence(rs: Ruleset, f: Fighter): Defence {
  const s = sheetOf(rs, f);
  if (s) {
    return {
      ac: s.armour.value, resist: s.resistances, vulnerable: [], immune: [], T: s.vars.T ?? 4, Sv: s.vars.Sv ?? 7, invuln: s.vars.invuln ?? 0, fnp: s.vars.fnp ?? 0,
      soak: s.armour.value, save: (a) => s.abilities.find((x) => x.key === a)?.save ?? 0, keywords: ["infantry", "character"],
    };
  }
  const st = f.monster?.stats ?? {};
  const bonus = f.effects.reduce((a, e) => a + (e.mods?.ac ?? 0), 0);
  return {
    ac: num(st.ac, 10) + bonus, resist: listOf(st.resistances), vulnerable: listOf(st.vulnerabilities), immune: listOf(st.immunities),
    T: num(st.T, 4), Sv: num(st.Sv, 7), invuln: num(st.invuln), fnp: num(st.fnp), soak: num(st.soak), save: (a) => num(f.monster?.saves?.[a]), keywords: f.monster?.tags ?? [],
  };
}

export function speedOf(rs: Ruleset, f: Fighter): number {
  if (f.conditions.some((c) => ["grappled", "restrained", "paralyzed", "stunned", "unconscious"].includes(c))) return 0;
  const s = sheetOf(rs, f);
  if (s) return s.speed;
  return Math.max(0, num(f.monster?.stats[rs.turn?.moveStat ?? "speed"], 30) + f.effects.reduce((a, e) => a + (e.mods?.speed ?? 0), 0));
}

// ------------------------------------------------------------------ turns

export interface TurnState {
  tokenId: string;
  charId?: string;
  round: number;
  /** What is left of each slot this turn. */
  slots: Record<string, number>;
  /** Extra slots that can't pay for everything (Action Surge and magic). */
  extra: { slot: string; not: string[] }[];
  /** Movement left, in the rule set's units. */
  move: number;
  moveMax: number;
  /** Attacks left from an Attack action already paid for. */
  attacks: number;
  attackSlot?: string;
  /** Once-per-turn things already used. */
  used: string[];
  slotSpell: boolean;
  moved: boolean;
  disengaged: boolean;
  /** The light weapon already attacked with, which opens the off-hand attack. */
  light?: string;
  /** At 0 HP in games with death saves: the turn is that roll. */
  deathSave?: "pending" | "done";
}

const turnRules = (rs: Ruleset): TurnRules => {
  if (!rs.turn) throw new Error("this rule set doesn't describe how a turn works");
  return rs.turn;
};

export function newTurn(rs: Ruleset, f: Fighter, round: number): TurnState {
  const t = turnRules(rs);
  const speed = speedOf(rs, f);
  return {
    tokenId: f.id, charId: f.ch?.id, round, slots: Object.fromEntries(t.slots.map((s) => [s.key, s.max])), extra: [], move: speed, moveMax: speed,
    attacks: 0, used: [], slotSpell: false, moved: false, disengaged: false, deathSave: f.ch && isDown(f) && t.downed === "death-saves" ? "pending" : undefined,
  };
}

/** Things that end as a fighter's own turn begins or finishes. Effects this
 *  fighter put on others ("until the start of your next turn") go too. */
export function tickTurn(all: Fighter[], f: Fighter, when: "start" | "end"): void {
  for (const o of all) o.effects = o.effects.filter((e) => !((o.id === f.id && e.ends === `turn-${when}`) || (e.by === f.id && e.ends === `source-turn-${when}`)));
  if (when === "start") f.reacted = false;
  else f.effects = f.effects.filter((e) => !e.thisTurn);
}

export interface Verdict { ok: boolean; reason?: string }

/** The spell slot a spell would use: the one asked for, or the lowest left. */
export function slotFor(a: ActionDef, sheet: Sheet, want?: number): number | null {
  if (!a.level) return null;
  for (let l = Math.max(a.level, want ?? 0); l <= 9; l++) {
    const r = sheet.resources.find((x) => x.key === `slot${l}`);
    if (r && r.left > 0) return l;
    if (want) break;
  }
  return null;
}

/** Whether an action can be taken right now, and if not, why, in words a new
 *  player understands. `turn` is null outside a fight. */
export function checkAction(rs: Ruleset, f: Fighter, a: SheetAction, turn: TurnState | null, sheet = sheetOf(rs, f)!, ctx: { foes?: Fighter[]; seen?: boolean } = {}): Verdict {
  const no = (reason: string): Verdict => ({ ok: false, reason });
  const t = turnRules(rs);
  if (f.ch?.dead) return no(`${f.name} is dead.`);
  if (isDown(f)) return no(t.downed === "death-saves" ? "You're unconscious: roll a death saving throw." : "You're down and can't act.");
  if (!canAct(f)) return no("You can't act right now.");
  if (a.requires && !f.effects.some((e) => e.key === a.requires)) return no("Cast the spell first.");
  if (a.slot === "reaction") return no("Reactions happen on other people's turns: you'll be asked when the moment comes.");
  if (a.cost) {
    const r = sheet.resources.find((x) => x.key === a.cost!.resource);
    if (!r || r.left < a.cost.amount) return no(`${r?.name ?? a.name} is used up. ${rechargeText(rs, r?.recharge, r?.shortRest)}`);
  }
  if (a.level) {
    if (slotFor(a, sheet) === null) return no(`No spell slots of level ${a.level} or higher left. ${rechargeText(rs, "long")}`);
    if (turn?.slotSpell && t.oneSlotSpellPerTurn) return no("You've already cast a spell with a slot this turn. Cantrips are still fine.");
  }
  if (!turn) return a.source === "weapon" || a.target === "foe" ? no("There's nobody to fight. This works in a fight.") : { ok: true };
  if (turn.deathSave) return no("Roll your death saving throw.");
  const locked = f.effects.find((e) => e.mods?.noSlots?.includes(a.slot));
  if (locked) return no(`Not while ${locked.name}: ${locked.summary}`);
  if (a.oncePerTurn && turn.used.includes(a.key)) return no("Once per turn, and you've used it.");
  if (a.stationary && turn.moved) return no("Only if you haven't moved this turn.");
  if (a.key === "offhand") {
    if (!turn.light) return no("Attack with your other light weapon first.");
    if (turn.light === a.weapon?.item.id) return no("The off-hand attack needs a different weapon.");
  }
  if (a.key === "hide" && ctx.seen) return no("A foe can see you. Get behind a wall or a door first.");
  if (a.source === "weapon" && a.weapon?.weapon.kind === "ranged" && rs.style === "wargame" && !a.weapon.weapon.profile?.keywords?.some((k) => /pistol/i.test(k)) && ctx.foes?.some((o) => !isDown(o) && cellsApart(o.grid, o, f) <= 1)) return no("A foe is in your face: only pistols can shoot now. Fight, or step away.");
  if (a.slot === "free") return { ok: true };
  if (isWeaponAttack(a) && turn.attacks > 0 && turn.attackSlot === a.slot) return { ok: true };
  if ((turn.slots[a.slot] ?? 0) > 0) return { ok: true };
  const extra = turn.extra.filter((x) => x.slot === a.slot);
  const magic = a.tags?.includes("magic");
  if (extra.some((x) => !x.not.some((n) => a.tags?.includes(n)))) return { ok: true };
  const name = t.slots.find((s) => s.key === a.slot)?.name ?? a.slot;
  if (extra.length && magic) return no("Action Surge's extra action can't be used for magic.");
  return no(`You've used your ${name.toLowerCase()} this turn.`);
}

const isWeaponAttack = (a: SheetAction) => a.source === "weapon" && a.key !== "offhand";

function rechargeText(rs: Ruleset, r: string | undefined, shortRest?: number): string {
  const s = rs.turn?.shortRest?.name ?? "short rest", l = rs.turn?.longRest.name ?? "long rest";
  return r === "short" ? `It comes back after a ${s} or ${l}.` : r === "long" ? (shortRest ? `One use comes back on a ${s}, all of them on a ${l}.` : `It comes back after a ${l}.`) : r === "fight" ? "It comes back for the next fight." : r === "turn" ? "It comes back next turn." : "";
}

/** Whether this target works for this action. Distances in the rule set's units. */
export function checkTarget(rs: Ruleset, f: Fighter, a: SheetAction, t: Fighter, ctx: { clear: boolean }): Verdict {
  const no = (reason: string): Verdict => ({ ok: false, reason });
  const mine = t.side === f.side;
  if (a.target === "foe" && mine) return no("That's a friend.");
  if ((a.target === "ally" || a.target === "party") && !mine) return no("That's a foe.");
  if (isDown(t) && !mine) return no(`${t.name} is already down.`);
  if (a.effect.onlyTag && !t.monster?.tags?.includes(a.effect.onlyTag)) return no(`Only works on ${a.effect.onlyTag}.`);
  const dist = cellsApart(f.grid, f, t) * rs.grid.cellDistance;
  const far = maxRange(a);
  if (dist > far) return no(`Too far: ${dist} ${rs.grid.unit}, and it reaches ${far}.`);
  if (!ctx.clear && t.id !== f.id) return no("Something solid is in the way.");
  return { ok: true };
}

export function maxRange(a: SheetAction): number {
  if (a.weapon) return a.thrown ? a.weapon.weapon.thrown![1] : a.weapon.weapon.longRange ?? a.weapon.weapon.range;
  return a.range ?? 5;
}

/** Pays for an action. Call after checkAction said yes. */
export function payFor(rs: Ruleset, f: Fighter, a: SheetAction, turn: TurnState | null, sheet: Sheet, slotLevel: number | null): void {
  if (a.cost) f.ch!.used[a.cost.resource] = (f.ch!.used[a.cost.resource] ?? 0) + a.cost.amount;
  if (slotLevel) f.ch!.used[`slot${slotLevel}`] = (f.ch!.used[`slot${slotLevel}`] ?? 0) + 1;
  if (!turn) return;
  if (slotLevel) turn.slotSpell = true;
  if (a.oncePerTurn) turn.used.push(a.key);
  if (a.stationary) { turn.move = 0; turn.moved = true; }
  if (a.slot === "free") return;
  if (isWeaponAttack(a) && turn.attacks > 0 && turn.attackSlot === a.slot) { turn.attacks -= 1; return; }
  // limited extras first, so the unrestricted action is kept for last
  const i = turn.extra.findIndex((x) => x.slot === a.slot && !x.not.some((n) => a.tags?.includes(n)));
  if (i >= 0) turn.extra.splice(i, 1);
  else turn.slots[a.slot] = Math.max(0, (turn.slots[a.slot] ?? 0) - 1);
  if (isWeaponAttack(a)) { turn.attacks = Math.max(0, (sheet.mods.attacks ?? 1) - 1); turn.attackSlot = a.slot; }
  void rs;
}

// ------------------------------------------------------------------ effects

export function putStatus(all: Fighter[], to: Fighter, st: StatusDef, by: Fighter): void {
  if (st.concentration) endConcentration(all, by);
  to.effects = [...to.effects.filter((e) => e.key !== st.key || (e.mods?.against && e.mods.against !== st.mods?.against)), { ...structuredClone(st), by: by.id }];
}

export function endConcentration(all: Fighter[], by: Fighter): string | null {
  let name: string | null = null;
  for (const o of all) o.effects = o.effects.filter((e) => { if (e.concentration && e.by === by.id) { name = e.name; return false; } return true; });
  return name;
}

export interface HurtOptions { crit?: boolean; types?: string[]; rng?: Rng }

/** Takes damage off, with temporary HP, concentration, traits and going down. */
export function hurt(rs: Ruleset, all: Fighter[], t: Fighter, amount: number, o: HurtOptions = {}): FightLog[] {
  const rng = o.rng ?? cryptoRng();
  const out: FightLog[] = [];
  let left = Math.max(0, Math.floor(amount));
  if (!left) return out;
  const wasDown = isDown(t);
  if (t.tempHp) { const soak = Math.min(t.tempHp, left); t.tempHp -= soak; left -= soak; if (soak) out.push({ text: `${soak} of it is absorbed by temporary hit points.` }); }
  if (wasDown && t.ch) {
    if (rs.turn?.downed === "death-saves") {
      t.ch.deathSaves.fail = Math.min(3, t.ch.deathSaves.fail + (o.crit ? 2 : 1));
      out.push({ text: `${t.name} is hit while down: ${t.ch.deathSaves.fail} of 3 death saves failed.`, tone: "bad" });
      if (t.ch.deathSaves.fail >= 3) { t.ch.dead = true; out.push({ text: `${t.name} dies.`, tone: "bad" }); }
    }
    return out;
  }
  t.hp = Math.max(0, t.hp - left);
  if (t.hp <= 0 && t.monster?.traits?.some((x) => x.key === "undead-fortitude") && !o.crit && !o.types?.includes("radiant")) {
    const dc = 5 + left, r = roll(`1d20${signed(defence(rs, t).save("con"))}`, { rng });
    if (r.total >= dc) { t.hp = 1; out.push({ text: `${t.name} refuses to stay down! (${r.total} vs DC ${dc})`, tone: "bad" }); }
  }
  if (t.hp > 0 && t.effects.some((e) => e.key === "turned")) { t.effects = t.effects.filter((e) => e.key !== "turned"); out.push({ text: `The blow snaps ${t.name} out of its fear.` }); }
  const focus = all.some((x) => x.effects.some((e) => e.concentration && e.by === t.id));
  if (focus) {
    if (t.hp <= 0) { const n = endConcentration(all, t); if (n) out.push({ text: `${t.name}'s ${n} ends.` }); }
    else {
      const dc = Math.min(30, Math.max(10, Math.floor(left / 2)));
      const s = saveRoll(rs, t, "con", dc, rng);
      if (!s.success) { const n = endConcentration(all, t); out.push({ text: `${t.name} loses concentration on ${n} (${s.total} vs DC ${dc}).`, tone: "bad" }); }
      else out.push({ text: `${t.name} keeps concentrating (${s.total} vs DC ${dc}).` });
    }
  }
  if (t.hp <= 0) {
    if (t.ch) {
      t.effects = t.effects.filter((e) => e.ends === "long-rest");
      out.push({ text: rs.turn?.downed === "death-saves" ? `${t.name} falls unconscious!` : `${t.name} goes down!`, tone: "bad" });
    } else out.push({ text: rs.style === "narrative" ? `${t.name} has had enough, and slips away.` : `${t.name} is destroyed.`, tone: "good" });
  }
  return out;
}

export function heal(t: Fighter, amount: number): number {
  if (t.ch?.dead) return 0;
  const before = t.hp;
  t.hp = Math.min(t.maxHp, Math.max(0, t.hp) + Math.max(0, Math.floor(amount)));
  if (t.ch && before <= 0 && t.hp > 0) { t.ch.deathSaves = { success: 0, fail: 0 }; t.conditions = t.conditions.filter((c) => c !== "unconscious"); }
  return t.hp - before;
}

// ------------------------------------------------------------------ rolls

export function saveRoll(rs: Ruleset, f: Fighter, ability: string, dc: number, rng: Rng): { success: boolean; total: number; text: string } {
  const d = defence(rs, f);
  if (["str", "dex"].includes(ability) && f.conditions.some((c) => ["paralyzed", "stunned", "unconscious", "petrified"].includes(c))) return { success: false, total: 0, text: "fails automatically" };
  const adv = ability === "dex" && f.effects.some((e) => e.key === "dodging");
  const dis = ability === "dex" && f.conditions.includes("restrained");
  const dice = adv === dis ? "1d20" : adv ? "2d20kh1" : "2d20kl1";
  const extra = f.effects.map((e) => e.mods?.saveDie).filter(Boolean).map((x) => `+${x}`).join("");
  const b = d.save(ability);
  const r = roll(`${dice}${b ? signed(b) : ""}${extra}`, { rng });
  return { success: r.total >= dc, total: r.total, text: r.text };
}

export interface CheckResult { success: boolean; mixed: boolean; total: number; text: string; steps: ResolutionStep[]; kind: ResolutionDef["kind"] }

/** An out-of-fight check with a skill or an ability. */
export function rollCheck(rs: Ruleset, sheet: Sheet, skill: string, dc: number, effects: Status[] = [], rng: Rng = cryptoRng(), opts: { advantage?: boolean } = {}): CheckResult {
  const t = turnRules(rs);
  const def = rs.resolutions.find((r) => r.key === t.resolution.check)!;
  const sk = sheet.skills.find((s) => s.key === skill) ?? sheet.abilities.map((a) => ({ key: a.key, name: a.name, mod: a.mod })).find((a) => a.key === skill);
  const name = sk?.name ?? skill;
  let mod = checkMod(sheet, skill);
  const steps: ResolutionStep[] = [];
  for (const e of effects) {
    if (e.mods?.checkDie) { const r = roll(e.mods.checkDie, { rng }); mod += r.total; steps.push({ label: e.name, text: `+${r.total}` }); }
    if (e.mods?.rollBonus) { mod += e.mods.rollBonus; steps.push({ label: e.name, text: signed(e.mods.rollBonus) }); }
  }
  const adv = opts.advantage || !!sheet.mods[`adv.${skill}`];
  const out = resolve(def, { modifier: mod, dc, label: name, advantage: adv ? "advantage" : "normal" }, rng);
  const tone = out.outcome.tone as string | undefined;
  const success = def.kind === "band-check" ? tone !== "fail" : !!out.outcome.success;
  return { success, mixed: tone === "mixed", total: num(out.outcome.total), text: `${name}: ${out.summary}`, steps: [...steps, ...out.steps], kind: def.kind };
}

/** The unconscious character's own turn in games with death saves. */
export function deathSave(f: Fighter, rng: Rng = cryptoRng()): FightLog {
  const ch = f.ch!;
  const n = rng.int(1, 20);
  if (n === 20) { ch.deathSaves = { success: 0, fail: 0 }; f.hp = 1; return { text: `${f.name} rolls a natural 20 and wakes with 1 hit point!`, tone: "good", steps: [{ label: "Death save", dice: [n], text: "20" }] }; }
  if (n === 1) ch.deathSaves.fail += 2; else if (n >= 10) ch.deathSaves.success += 1; else ch.deathSaves.fail += 1;
  ch.deathSaves.fail = Math.min(3, ch.deathSaves.fail);
  let text = `${f.name}'s death save: ${n}. ${ch.deathSaves.success} of 3 successes, ${ch.deathSaves.fail} of 3 failures.`;
  if (ch.deathSaves.fail >= 3) { ch.dead = true; text += ` ${f.name} dies.`; }
  else if (ch.deathSaves.success >= 3) text += ` ${f.name} is stable.`;
  return { text, tone: n >= 10 ? "good" : "bad", steps: [{ label: "Death save (10 or more)", dice: [n], pass: [n >= 10], text: String(n) }] };
}

export const isStable = (f: Fighter) => !!f.ch && isDown(f) && f.ch.deathSaves.success >= 3;

// ------------------------------------------------------------------ attacks

export interface AttackSpec {
  kind: "melee" | "ranged";
  range: number;
  longRange?: number;
  /** d20 */
  bonus?: number;
  damage?: string;
  critOn?: number;
  /** wargame */
  profile?: { attacks: string | number; skill: number; strength: number; ap: number; damage: string | number; keywords?: string[] };
  /** story */
  harm?: number;
  stat?: number;
  spell?: boolean;
  label: string;
}

export interface PendingAttack {
  attacker: Fighter;
  target: Fighter;
  spec: AttackSpec;
  out: Resolved;
  hit: boolean;
  crit: boolean;
  total: number;
  ac: number;
  kind: ResolutionDef["kind"];
  pre: ResolutionStep[];
}

/** Why an attack has advantage or disadvantage. Shown before the player commits. */
export function attackEdge(rs: Ruleset, a: Fighter, t: Fighter, spec: Pick<AttackSpec, "kind" | "range" | "longRange">, all: Fighter[]): { state: "normal" | "advantage" | "disadvantage"; pro: string[]; con: string[] } {
  const pro: string[] = [], con: string[] = [];
  const dist = cellsApart(a.grid, a, t) * rs.grid.cellDistance;
  const near = dist <= rs.grid.cellDistance;
  for (const e of a.effects) {
    if (e.mods?.against && e.mods.against !== t.id) continue;
    if (e.mods?.attack === "advantage") pro.push(e.name);
    if (e.mods?.attack === "disadvantage") con.push(e.name);
  }
  for (const e of t.effects) { if (e.mods?.attacked === "advantage") pro.push(`target: ${e.name}`); if (e.mods?.attacked === "disadvantage") con.push(`target: ${e.name}`); }
  for (const c of a.conditions) if (["poisoned", "frightened", "prone", "restrained", "blinded"].includes(c)) con.push(c);
  for (const c of t.conditions) {
    if (["stunned", "paralyzed", "unconscious", "restrained", "blinded"].includes(c)) pro.push(`target ${c}`);
    if (c === "prone") (near ? pro : con).push("target prone");
  }
  if (t.ch && isDown(t)) pro.push("target unconscious");
  if (rs.style === "rpg" && spec.kind === "ranged") {
    if (all.some((o) => o.side !== a.side && !isDown(o) && canAct(o) && cellsApart(a.grid, a, o) <= 1)) con.push("a foe is next to you");
    if (spec.longRange && dist > spec.range) con.push("long range");
  }
  if (a.monster?.traits?.some((x) => x.key === "pack-tactics") && all.some((o) => o.side === a.side && o.id !== a.id && canAct(o) && cellsApart(o.grid, o, t) <= 1)) pro.push("pack tactics");
  return { state: pro.length && !con.length ? "advantage" : con.length && !pro.length ? "disadvantage" : "normal", pro, con };
}

/** Rolls an attack without applying it, so a reaction can still change it. */
export function rollAttack(rs: Ruleset, a: Fighter, t: Fighter, spec: AttackSpec, all: Fighter[], rng: Rng = cryptoRng(), opts: { extra?: string } = {}): PendingAttack {
  const tr = turnRules(rs);
  const def = rs.resolutions.find((r) => r.key === (spec.kind === "melee" ? tr.resolution.melee : tr.resolution.ranged))!;
  const d = defence(rs, t);
  const pre: ResolutionStep[] = [];
  let out: Resolved, hit = false, crit = false, total = 0;
  if (def.kind === "d20-attack") {
    const edge = attackEdge(rs, a, t, spec, all);
    let bonus = spec.bonus ?? 0;
    for (const e of a.effects) if (e.mods?.attackDie) { const r = roll(e.mods.attackDie, { rng }); bonus += r.total; pre.push({ label: e.name, dice: [r.total], text: `+${r.total} to hit` }); }
    if (edge.pro.length || edge.con.length) pre.push({ label: edge.state === "normal" ? "Cancels out" : edge.state === "advantage" ? "Advantage" : "Disadvantage", text: [...edge.pro, ...edge.con].join(", ") });
    const near = cellsApart(a.grid, a, t) <= 1;
    const sure = near && (t.conditions.some((c) => ["paralyzed", "unconscious"].includes(c)) || (!!t.ch && isDown(t)));
    const damage = [spec.damage, opts.extra].filter(Boolean).join(" + ");
    out = resolve(def, { attackBonus: bonus, ac: d.ac, advantage: edge.state, damage, critOn: spec.critOn, defender: { resistances: d.resist, vulnerabilities: d.vulnerable, immunities: d.immune } }, rng);
    hit = !!out.outcome.hit; crit = !!out.outcome.crit; total = num(out.outcome.attackTotal);
    if (hit && !crit && sure) { // a hit on someone helpless is a critical: roll the damage again as one
      const again = roll(damage, { rng, critical: true, critRule: "double-dice" });
      const ap = applyDamageTypes(again.byTag, { resistances: d.resist, vulnerabilities: d.vulnerable, immunities: d.immune });
      crit = true;
      out = { ...out, summary: `Critical hit (${total} vs AC ${d.ac}): ${ap.total} damage`, outcome: { ...out.outcome, crit: true, damage: ap.total }, steps: [...out.steps.slice(0, 1), { label: "Helpless target: critical", text: again.text }] };
    }
  } else if (def.kind === "d6-pool-attack") {
    const ctx: Record<string, unknown> = { firingModels: 1, halfRange: cellsApart(a.grid, a, t) * rs.grid.cellDistance <= spec.range / 2, hitMod: 0 };
    for (const e of a.effects) {
      if (e.mods?.against && e.mods.against !== t.id) continue;
      if (e.mods?.hitMod) ctx.hitMod = num(ctx.hitMod) + e.mods.hitMod;
      if (e.mods?.rerollHits) ctx.rerollHits = e.mods.rerollHits;
    }
    const st = t.effects.reduce((x, e) => ({ cover: x.cover || !!e.mods?.cover, fnp: e.mods?.fnp ? (x.fnp ? Math.min(x.fnp, e.mods.fnp) : e.mods.fnp) : x.fnp, save: x.save + (e.mods?.saveMod ?? 0) }), { cover: false, fnp: d.fnp, save: 0 });
    ctx.saveMod = st.save;
    out = resolve(def, { weapon: spec.profile ?? {}, target: { toughness: d.T, save: d.Sv, invuln: d.invuln, fnp: st.fnp, wounds: Math.max(1, t.maxHp), woundsLeft: Math.max(1, t.hp), models: 1, cover: (t.inCover || st.cover) && spec.kind === "ranged", keywords: d.keywords }, context: ctx }, rng);
    hit = num(out.outcome.damage) > 0; total = num(out.outcome.hits);
  } else {
    let mod = spec.stat ?? spec.bonus ?? 0;
    for (const e of a.effects) if (e.mods?.rollBonus && (!e.mods.against || e.mods.against === t.id)) { mod += e.mods.rollBonus; pre.push({ label: e.name, text: signed(e.mods.rollBonus) }); }
    for (const e of t.effects) if (e.mods?.attacked) { const b = e.mods.attacked === "advantage" ? 1 : -1; mod += b; pre.push({ label: e.name, text: signed(b) }); }
    if (a.conditions.includes("shaken") || a.conditions.includes("wounded")) { mod -= 1; pre.push({ label: "Shaken or wounded", text: "-1" }); }
    out = resolve(def, { modifier: mod, label: spec.label }, rng);
    const tone = String(out.outcome.tone);
    const raw = tone === "fail" ? 0 : (spec.harm ?? 1) + (tone === "crit" ? 1 : 0) - (tone === "mixed" && a.side === "foe" ? 1 : 0);
    const harm = raw <= 0 ? 0 : Math.max(tone === "crit" ? 1 : 0, raw - d.soak);
    hit = raw > 0; crit = tone === "crit"; total = num(out.outcome.total);
    out = { ...out, outcome: { ...out.outcome, damage: harm }, summary: `${out.summary}${hit ? `: ${harm} harm${d.soak && harm < raw ? ` (${raw - harm} soaked)` : ""}` : ""}` };
  }
  // one-shot edges are spent on the roll
  a.effects = a.effects.filter((e) => !(e.ends === "next-attack" && (!e.mods?.against || e.mods.against === t.id)));
  t.effects = t.effects.filter((e) => e.ends !== "next-attacked");
  return { attacker: a, target: t, spec, out, hit, crit, total, ac: d.ac, kind: def.kind, pre };
}

/** Applies a rolled attack, after any reaction. */
export function landAttack(rs: Ruleset, p: PendingAttack, all: Fighter[], rng: Rng = cryptoRng(), react: { ac?: number; halve?: boolean; by?: string } = {}): { logs: FightLog[]; hit: boolean; damage: number } {
  let hit = p.hit, dmg = num(p.out.outcome.damage), summary = p.out.summary;
  if (react.ac && hit && !p.crit && p.total < p.ac + react.ac) { hit = false; dmg = 0; summary = `${react.by} turns it aside (${p.total} vs AC ${p.ac + react.ac})`; }
  else if (react.halve && hit) { dmg = Math.floor(dmg / 2); summary += `, halved to ${dmg} by ${react.by}`; }
  const logs: FightLog[] = [{ text: `${p.attacker.name}, ${p.spec.label} at ${p.target.name}: ${summary}.`, steps: [...p.pre, ...p.out.steps], outcome: { ...p.out.outcome, hit, damage: dmg }, kind: p.kind, tone: p.attacker.side === "party" ? (hit ? "good" : "info") : hit ? "bad" : "info" }];
  if (hit && dmg) logs.push(...hurt(rs, all, p.target, dmg, { crit: p.crit, types: Object.keys((p.out.outcome.damageByType as Record<string, number>) ?? {}), rng }));
  // story games: a weak hit in melee costs you something
  if (p.kind === "band-check" && p.attacker.side === "party" && p.out.outcome.tone === "mixed" && p.target.hp > 0 && p.spec.kind === "melee") {
    const back = Math.max(0, 1 - defence(rs, p.attacker).soak);
    logs.push({ text: back ? `It costs you: ${p.target.name} gets a lick in for 1 harm.` : `${p.target.name} strikes back, but your armour takes it.`, tone: "bad" });
    if (back) logs.push(...hurt(rs, all, p.attacker, back, { rng }));
  }
  return { logs, hit, damage: dmg };
}

/** What a held weapon does, for the attack engine. */
export function weaponSpec(a: SheetAction, sheet: Sheet): AttackSpec {
  const w = a.weapon!, wd: WeaponDef = w.weapon;
  const kind = a.thrown ? "ranged" : wd.kind;
  return {
    kind, label: a.name.replace(/^Throw /, "thrown "), range: a.thrown ? wd.thrown![0] : wd.range, longRange: a.thrown ? wd.thrown![1] : wd.longRange,
    bonus: w.attackBonus, damage: w.damage, critOn: sheet.mods.critOn,
    profile: wd.profile ? { ...wd.profile, skill: (sheet.vars[wd.profile.skill ?? (wd.kind === "melee" ? "WS" : "BS")] ?? 4), strength: wd.profile.strength + (wd.kind === "melee" ? sheet.mods.meleeStrength ?? 0 : 0), attacks: sheet.mods.extraShots && wd.kind === "ranged" && typeof wd.profile.attacks === "number" ? wd.profile.attacks + sheet.mods.extraShots : wd.profile.attacks } : undefined,
    harm: wd.harm !== undefined ? wd.harm + (sheet.mods.harm ?? 0) : undefined, stat: w.abilityMod,
  };
}

// ------------------------------------------------------------------ doing things

export interface ActionInput {
  action: SheetAction;
  targets: Fighter[];
  turn: TurnState | null;
  all: Fighter[];
  slotLevel?: number | null;
  rng?: Rng;
}
export interface ActionOutcome {
  logs: FightLog[];
  /** Someone was shoved this many cells straight away from the actor. */
  pushes: { id: string; cells: number }[];
  /** Cells the actor may now teleport. */
  teleport?: number;
}

/** Carries out a player's action. The caller has checked and paid for it. */
export function performAction(rs: Ruleset, f: Fighter, inp: ActionInput): ActionOutcome {
  const { action: a, turn, all } = inp;
  const rng = inp.rng ?? cryptoRng();
  const sheet = sheetOf(rs, f)!;
  const logs: FightLog[] = [], pushes: ActionOutcome["pushes"] = [];
  const e = a.effect;
  const vars = sheet.vars;
  const slot = inp.slotLevel ?? a.level ?? 0;
  const up = a.level ? Math.max(0, slot - a.level) : 0;
  const val = (x: string) => Math.floor(evaluate(x.replace(/[{}]/g, ""), { ...vars, slot }));

  if (a.source === "weapon") {
    const t = inp.targets[0];
    if (!t) throw new Error("Pick a target first");
    const spec = weaponSpec(a, sheet);
    const w = a.weapon!;
    const edge = attackEdge(rs, f, t, spec, all);
    let extra = "";
    if (sheet.textMods.sneakDice && turn && !turn.used.includes("sneak-attack") && (w.weapon.ability === "finesse" || w.weapon.kind === "ranged")) {
      const ally = all.some((o) => o.side === f.side && o.id !== f.id && canAct(o) && cellsApart(o.grid, o, t) <= 1);
      if (edge.state === "advantage" || (ally && edge.state !== "disadvantage")) extra = `${sheet.textMods.sneakDice}[${/\[(\w+)\]/.exec(w.damage)?.[1] ?? "piercing"}]`;
    }
    const trick = extra ? f.effects.find((e) => e.key.startsWith("cunning-")) : undefined;
    if (trick) extra = extra.replace(/^(\d+)d/, (_, n: string) => `${Math.max(1, Number(n) - 1)}d`);
    const p = rollAttack(rs, f, t, spec, all, rng, { extra });
    const r = landAttack(rs, p, all, rng);
    logs.push(...r.logs);
    if (r.hit && trick) logs.push(...cunningStrike(rs, f, t, trick, sheet, all, turn, rng));
    if (r.hit && extra) { turn!.used.push("sneak-attack"); logs.push({ text: `Sneak Attack adds ${sheet.textMods.sneakDice}.`, tone: "good" }); }
    if (turn && w.weapon.light && a.key !== "offhand" && !a.thrown) turn.light = w.item.id;
    if (sheet.mods.mastery && w.weapon.mastery && t.hp > 0) logs.push(...mastery(rs, f, t, a, r.hit, r.damage, sheet, all, rng, pushes));
    if (p.crit && sheet.mods.critStride && turn) { turn.move += Math.floor(sheet.speed / 2); turn.disengaged = true; logs.push({ text: `Remarkable Athlete: ${f.name} can move ${Math.floor(sheet.speed / 2)} ${rs.grid.unit} more, safely.` }); }
    return { logs, pushes };
  }

  if (a.area && !inp.targets.length) return { logs: [{ text: `${f.name} uses ${a.name}, but nobody is caught in it.` }], pushes };

  if (e.check) {
    const c = rollCheck(rs, sheet, e.check.skill, e.check.dc, f.effects, rng);
    logs.push({ text: `${f.name}, ${a.name}: ${c.text}.`, steps: c.steps, kind: c.kind, tone: c.success ? "good" : "info" });
    if (!c.success) return { logs, pushes };
  }

  const dmgTpl = damageAt(a, sheet.level);
  const perSlot = e.perSlot && up ? ` + ${/^(\d+)d(\d+)(.*)$/.exec(e.perSlot) ? e.perSlot.replace(/^(\d+)d/, (_, n: string) => `${Number(n) * up}d`) : `${val(e.perSlot) * up}`}` : "";
  const hits = (e.count ?? 1) + (e.countPerSlot ?? 0) * up;

  // attacks and automatic hits, one roll each
  if ((e.attack || (dmgTpl && !e.save && !e.heal)) && !e.profile) {
    const ts = inp.targets.length ? inp.targets : [];
    if (!ts.length) throw new Error("Pick a target first");
    const dmg = fill(dmgTpl ?? "", vars) + perSlot;
    for (let i = 0; i < hits; i++) {
      const alive = ts.filter((t) => !isDown(t));
      const t = !isDown(ts[i % ts.length]!) ? ts[i % ts.length]! : alive[0] ?? all.find((o) => o.side !== f.side && !isDown(o));
      if (!t) break;
      if (e.attack) {
        const spec: AttackSpec = { kind: (a.range ?? 5) <= rs.grid.cellDistance ? "melee" : "ranged", range: a.range ?? 5, label: hits > 1 ? `${a.name} ${i + 1}` : a.name, bonus: val(e.attack), damage: dmg, spell: true };
        const p = rollAttack(rs, f, t, spec, all, rng);
        const r = landAttack(rs, p, all, rng);
        logs.push(...r.logs);
        if (!r.hit && a.level === 0 && sheet.mods.potentCantrip) logs.push(...half(rs, all, t, dmg, rng));
        if (r.hit && e.status && e.statusOn !== "self" && t.hp > 0) putStatus(all, t, forSource(e.status, f), f);
      } else {
        const r = roll(dmg, { rng });
        const d = defence(rs, t);
        const ap = applyDamageTypes(r.byTag, { resistances: d.resist, vulnerabilities: d.vulnerable, immunities: d.immune });
        logs.push({ text: `${a.name}${hits > 1 ? ` ${i + 1}` : ""} strikes ${t.name} for ${ap.total}.`, steps: [{ label: "Damage", text: r.text }], tone: "good" });
        logs.push(...hurt(rs, all, t, ap.total, { types: Object.keys(r.byTag), rng }));
      }
    }
  } else if (e.profile) {
    if (!inp.targets.length) throw new Error("Pick a target first");
    for (const t of inp.targets) {
      const p = rollAttack(rs, f, t, { kind: "ranged", range: a.range ?? 8, label: a.name, profile: { ...e.profile, skill: vars.BS ?? 4 } }, all, rng);
      const r = landAttack(rs, p, all, rng);
      logs.push(...r.logs);
      if (r.hit && e.status && t.hp > 0) putStatus(all, t, forSource(e.status, f), f);
    }
  } else if (e.save) {
    const dc = val(e.save.dc);
    const dmg = dmgTpl ? roll(fill(dmgTpl, vars) + perSlot, { rng }) : null; // one damage roll for everyone caught
    if (!inp.targets.length) logs.push({ text: `${f.name} uses ${a.name}, but nobody is caught in it.` });
    for (const t of inp.targets) {
      const s = saveRoll(rs, t, e.save.ability, dc, rng);
      let took = 0;
      if (dmg) {
        const d = defence(rs, t);
        const ap = applyDamageTypes(dmg.byTag, { resistances: d.resist, vulnerabilities: d.vulnerable, immunities: d.immune });
        const halved = s.success && (e.save.half || (a.level === 0 && sheet.mods.potentCantrip));
        took = s.success ? (halved ? Math.floor(ap.total / 2) : 0) : ap.total;
      }
      logs.push({ text: `${a.name}: ${t.name} ${s.success ? "resists" : "fails"} (${s.total} vs DC ${dc})${took ? ` and takes ${took}` : dmg ? " and takes nothing" : ""}.`, steps: [{ label: `${e.save.ability.toUpperCase()} save`, text: s.text }, ...(dmg ? [{ label: "Damage", text: dmg.text }] : [])], tone: t.side === f.side ? "bad" : s.success && !took ? "info" : "good" });
      if (took) logs.push(...hurt(rs, all, t, took, { types: Object.keys(dmg!.byTag), rng }));
      if (!s.success && e.save.failStatus && t.hp > 0) {
        putStatus(all, t, forSource(e.save.failStatus, f), f);
        logs.push({ text: `${t.name} is ${e.save.failStatus.name.toLowerCase()}.` });
        if (sheet.mods.searUndead && e.onlyTag === "undead") { const r = roll(`${Math.max(1, vars.wis_mod ?? 1)}d8[radiant]`, { rng }); t.effects = t.effects.map((x) => x); const keep = t.effects; logs.push({ text: `Sear Undead burns ${t.name} for ${r.total}.`, tone: "good" }, ...hurt(rs, all, t, r.total, { types: ["radiant"], rng })); t.effects = keep; }
      }
      if (!s.success && e.push && t.hp > 0) pushes.push({ id: t.id, cells: Math.round(e.push / rs.grid.cellDistance) });
    }
  } else if (e.stat) {
    const t = inp.targets[0];
    if (!t) throw new Error("Pick a target first");
    const p = rollAttack(rs, f, t, { kind: (a.range ?? 1) <= 1 ? "melee" : "ranged", range: a.range ?? 1, label: a.name, harm: e.harm ?? 1, stat: vars[`${e.stat}_mod`] ?? 0 }, all, rng);
    const r = landAttack(rs, p, all, rng);
    logs.push(...r.logs);
    if (r.hit && e.status && e.statusOn !== "self" && t.hp > 0) putStatus(all, t, forSource(e.status, f), f);
  }

  const friends = inp.targets.length ? inp.targets : [f];
  if (e.heal) {
    for (const t of friends) {
      if (isDown(t) && e.revives === false) continue;
      const r = roll(fill(e.heal, { ...vars, slot }) + perSlot, { rng });
      const bonus = slot && sheet.textMods.healExtra ? val(sheet.textMods.healExtra) : 0;
      const up2 = isDown(t);
      const got = heal(t, r.total + bonus);
      logs.push({ text: `${f.name} uses ${a.name}: ${t.id === f.id ? "regains" : `${t.name} regains`} ${got}${up2 && got ? " and gets back up" : ""}.`, steps: [{ label: "Healing", text: `${r.text}${bonus ? ` + ${bonus}` : ""}` }], tone: "good" });
    }
  }
  if (e.healPool) {
    let pool = val(e.healPool);
    const hurtOnes = all.filter((o) => o.side === f.side && !o.ch?.dead && o.hp < o.maxHp / 2 && cellsApart(o.grid, o, f) * rs.grid.cellDistance <= (a.range ?? 30)).sort((x, y) => x.hp / x.maxHp - y.hp / y.maxHp);
    if (!hurtOnes.length) logs.push({ text: "Nobody is hurt badly enough for it to work on." });
    for (const t of hurtOnes) { const n = Math.min(pool, Math.floor(t.maxHp / 2) - Math.max(0, t.hp)); if (n > 0) { pool -= heal(t, n); logs.push({ text: `${a.name} restores ${n} to ${t.name}.`, tone: "good" }); } }
  }
  if (e.tempHp) for (const t of friends) { const n = roll(fill(e.tempHp, vars), { rng }).total + 5 * up; t.tempHp = Math.max(t.tempHp, n); logs.push({ text: `${t.name} gains ${n} temporary hit points.`, tone: "good" }); }
  if (e.revives && !e.heal) for (const t of friends) if (isDown(t) && heal(t, 1)) logs.push({ text: `${t.name} is back on their feet.`, tone: "good" });
  if (e.cures?.length) for (const t of friends) { const had = t.conditions.filter((c) => e.cures!.includes(c)); t.conditions = t.conditions.filter((c) => !e.cures!.includes(c)); t.effects = t.effects.filter((x) => !e.cures!.includes(x.key)); if (had.length) logs.push({ text: `${t.name} is no longer ${had.join(", ")}.`, tone: "good" }); }
  if (e.status && (e.statusOn === "self" || !(e.attack || e.profile || e.stat || (dmgTpl && !e.save)))) {
    const to = e.statusOn === "self" ? [f] : friends;
    if (e.status.concentration) { const n = endConcentration(all, f); if (n) logs.push({ text: `${f.name} lets go of ${n}.` }); }
    for (const t of to) {
      t.effects = [...t.effects.filter((x) => x.key !== e.status!.key), { ...forSource(e.status, f), by: f.id }];
      if (e.status.mods?.maxHp) { t.maxHp += e.status.mods.maxHp; t.hp += e.status.mods.maxHp; }
    }
    logs.push({ text: `${a.name}: ${to.map((t) => t.name).join(", ")} ${to.length > 1 ? "are" : "is"} ${e.status.name.toLowerCase()}. ${e.status.summary}`, tone: to[0]?.side === "party" ? "good" : "info" });
  }
  if (e.grant && turn) { for (let i = 0; i < e.grant.amount; i++) turn.extra.push({ slot: e.grant.slot, not: e.grant.not ?? [] }); logs.push({ text: `${f.name} uses ${a.name}: one more ${rs.turn!.slots.find((s) => s.key === e.grant!.slot)?.name.toLowerCase() ?? e.grant.slot} this turn!`, tone: "good" }); }
  if (e.move && turn) {
    const n = e.move === "speed" ? sheet.speed : e.move === "half" ? Math.floor(sheet.speed / 2) : /d\d/.test(e.move) ? roll(e.move, { rng }).total : val(e.move);
    turn.move += n;
    turn.moveMax += n;
    logs.push({ text: `${f.name} uses ${a.name}: ${n} ${rs.grid.unit} more to move.` });
  }
  if (e.disengage && turn) { turn.disengaged = true; if (!e.move) logs.push({ text: `${f.name} disengages: moving away won't draw attacks this turn.` }); }
  if (e.restore && f.ch) { f.ch.used[e.restore.resource] = Math.max(0, (f.ch.used[e.restore.resource] ?? 0) - e.restore.amount); logs.push({ text: `${f.name} regains ${sheet.resources.find((r) => r.key === e.restore!.resource)?.name ?? e.restore.resource}.`, tone: "good" }); }
  if (!logs.length) logs.push({ text: `${f.name} uses ${a.name}.` });
  return { logs, pushes, teleport: e.teleport ? Math.round(e.teleport / rs.grid.cellDistance) : undefined };
}

function half(rs: Ruleset, all: Fighter[], t: Fighter, dmg: string, rng: Rng): FightLog[] {
  const r = roll(dmg, { rng }), d = defence(rs, t);
  const n = Math.floor(applyDamageTypes(r.byTag, { resistances: d.resist, vulnerabilities: d.vulnerable, immunities: d.immune }).total / 2);
  return n ? [{ text: `Potent Cantrip: ${t.name} still takes ${n}.`, tone: "good" }, ...hurt(rs, all, t, n, { types: Object.keys(r.byTag), rng })] : [];
}

/** "$me" in a status's `against` means whoever put it there. */
function forSource(st: StatusDef, f: Fighter): StatusDef {
  return st.mods?.against === "$me" ? { ...st, mods: { ...st.mods, against: f.id } } : st;
}

/** A rogue's level 5 trick: one Sneak Attack die traded for an effect. */
function cunningStrike(rs: Ruleset, f: Fighter, t: Fighter, trick: Status, sheet: Sheet, all: Fighter[], turn: TurnState | null, rng: Rng): FightLog[] {
  f.effects = f.effects.filter((e) => e.key !== trick.key);
  if (trick.key === "cunning-withdraw") {
    if (turn) { turn.move += Math.floor(sheet.speed / 2); turn.disengaged = true; }
    return [{ text: `Withdraw: ${f.name} can slip ${Math.floor(sheet.speed / 2)} ${rs.grid.unit} away safely.`, tone: "good" }];
  }
  if (t.hp <= 0) return [];
  const trip = trick.key === "cunning-trip", dc = 8 + (sheet.vars.dex_mod ?? 0) + sheet.proficiency;
  const s = saveRoll(rs, t, trip ? "dex" : "con", dc, rng);
  if (s.success) return [{ text: `${trick.name}: ${t.name} resists (${s.total} vs DC ${dc}).` }];
  if (trip) t.conditions = [...new Set([...t.conditions, "prone"])];
  else putStatus(all, t, { key: "poisoned", name: "Poisoned", summary: "Disadvantage on attacks.", ends: "fight", bad: true, mods: { attack: "disadvantage" } }, f);
  return [{ text: `${trick.name}: ${t.name} is ${trip ? "knocked prone" : "poisoned"} (${s.total} vs DC ${dc}).`, tone: "good" }];
}

function mastery(rs: Ruleset, f: Fighter, t: Fighter, a: SheetAction, hit: boolean, dmg: number, sheet: Sheet, all: Fighter[], rng: Rng, pushes: { id: string; cells: number }[]): FightLog[] {
  const w = a.weapon!, m = w.weapon.mastery;
  if (m === "graze" && !hit && w.abilityMod > 0) return [{ text: `Graze: the swing still clips ${t.name} for ${w.abilityMod}.`, tone: "good" }, ...hurt(rs, all, t, w.abilityMod, { rng })];
  if (!hit) return [];
  if (m === "vex" && dmg) { putStatus(all, f, { key: `vex-${t.id}`, name: "Vex", summary: `Advantage on your next attack against ${t.name}.`, ends: "source-turn-end", mods: { attack: "advantage", against: t.id } }, f); f.effects = f.effects.map((e) => (e.key === `vex-${t.id}` ? { ...e, ends: "next-attack" as const } : e)); return [{ text: `Vex: ${f.name} has the measure of ${t.name}. Advantage on the next attack.`, tone: "good" }]; }
  if (m === "sap") { putStatus(all, t, { key: "sapped", name: "Sapped", summary: "Disadvantage on its next attack.", ends: "next-attack", bad: true, mods: { attack: "disadvantage" } }, f); return [{ text: `Sap: ${t.name} has disadvantage on its next attack.`, tone: "good" }]; }
  if (m === "slow" && dmg) { putStatus(all, t, { key: "slowed", name: "Slowed", summary: "Speed down by 10 ft.", ends: "source-turn-start", bad: true, mods: { speed: -10 } }, f); return [{ text: `Slow: ${t.name} is 10 ft slower.`, tone: "good" }]; }
  if (m === "push") { pushes.push({ id: t.id, cells: 2 }); return [{ text: `Push: ${t.name} is driven back.`, tone: "good" }]; }
  if (m === "topple" && !t.conditions.includes("prone")) {
    const dc = 8 + w.abilityMod + sheet.proficiency, s = saveRoll(rs, t, "con", dc, rng);
    if (!s.success) t.conditions = [...t.conditions, "prone"];
    return [{ text: `Topple: ${t.name} ${s.success ? "keeps its feet" : "is knocked prone"} (${s.total} vs DC ${dc}).`, tone: s.success ? "info" : "good" }];
  }
  return [];
}

// ------------------------------------------------------------------ reactions

/** Reactions this fighter could use against a hit that is about to land. */
export function reactionsTo(rs: Ruleset, p: PendingAttack): SheetAction[] {
  const t = p.target;
  if (!t.ch || !p.hit || t.reacted || !canAct(t)) return [];
  const sheet = sheetOf(rs, t)!;
  return sheet.actions.filter((a) => {
    if (a.slot !== "reaction" || a.trigger !== "hit") return false;
    if (a.level && slotFor(a, sheet) === null) return false;
    if (a.cost && (sheet.resources.find((r) => r.key === a.cost!.resource)?.left ?? 0) < a.cost.amount) return false;
    // don't offer a shield that wouldn't help
    if (a.reaction?.ac) return !p.crit && p.total < p.ac + a.reaction.ac;
    return true;
  });
}

export function useReaction(rs: Ruleset, t: Fighter, a: SheetAction, all: Fighter[]): { ac?: number; halve?: boolean; by: string } {
  const sheet = sheetOf(rs, t)!;
  t.reacted = true;
  const lvl = slotFor(a, sheet);
  if (lvl) t.ch!.used[`slot${lvl}`] = (t.ch!.used[`slot${lvl}`] ?? 0) + 1;
  if (a.cost) t.ch!.used[a.cost.resource] = (t.ch!.used[a.cost.resource] ?? 0) + a.cost.amount;
  if (a.effect.status) putStatus(all, t, a.effect.status, t);
  return { ...a.reaction, by: a.name };
}

// ------------------------------------------------------------------ monsters

export function monsterSpec(a: MonsterAttack): AttackSpec {
  return { kind: a.kind, range: a.range, longRange: a.longRange, bonus: a.bonus, damage: a.damage, profile: a.profile, harm: a.harm, stat: a.bonus, label: a.name };
}

/** What a monster's hit does besides damage. */
export function monsterRider(rs: Ruleset, m: Fighter, t: Fighter, a: MonsterAttack, all: Fighter[], rng: Rng = cryptoRng()): FightLog[] {
  if (!a.onHit || isDown(t)) return [];
  if (a.onHit.save) {
    const s = saveRoll(rs, t, a.onHit.save.ability, a.onHit.save.dc, rng);
    if (s.success) return [{ text: `${t.name} shrugs it off (${s.total} vs DC ${a.onHit.save.dc}).`, tone: "good" }];
  }
  if (a.onHit.status) putStatus(all, t, a.onHit.status, m);
  return [{ text: `${t.name}: ${a.onHit.text}`, tone: "bad" }];
}

/** Best attack for a distance: the hardest-hitting one that reaches. */
export function pickAttack(rs: Ruleset, m: MonsterDef, dist: number): MonsterAttack | undefined {
  const worth = (a: MonsterAttack) => (a.damage ? (/(\d+)d(\d+)/.exec(a.damage)?.slice(1).map(Number).reduce((n, s) => n * ((s + 1) / 2)) ?? 1) : a.harm ?? (a.profile ? num(a.profile.strength) : 1));
  void rs;
  return m.attacks.filter((a) => dist <= (a.longRange ?? a.range)).sort((x, y) => worth(y) - worth(x) || (x.kind === "melee" ? -1 : 1))[0];
}

/** Everyone in front of `from`, towards `at`, within `radius` cells. */
export function inFront(from: Fighter, at: { x: number; y: number }, radius: number, all: Fighter[]): Fighter[] {
  return all.filter((o) => o.id !== from.id && cellsApart(from.grid, from, o) <= radius && ahead(from.grid, from, at, o));
}
