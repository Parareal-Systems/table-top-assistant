// Dice notation, close to what Roll20, Foundry and rpg-dice-roller accept.
//
//   2d6+3            sum
//   4d6kh3  4d6dl1   keep highest 3 / drop lowest 1   (kh kl dh dl, k = kh, d<n> = dl)
//   2d20kh1          advantage, 2d20kl1 disadvantage
//   1d6!  1d6!>=5    exploding dice, !! compounds them
//   2d6r1  1d20ro<3  reroll ones until they stop / reroll once below 3
//   20d6>=4          count successes (also > < <= =); f<=1 subtracts failures
//   1d20cs>=19       crit success range for highlighting
//   4dF  1d%         Fate dice, percentile
//   1d8+3[slashing] + 2d6[fire]   tags, so damage can be split by type
//   (1d8+3)*2        groups and arithmetic
//
// Rolls never run code: the parser builds a small tree and the roller walks it.

import { cryptoRng, type Rng } from "./rng.ts";

export type CmpOp = ">" | ">=" | "<" | "<=" | "=";
export interface Cmp { op: CmpOp; value: number }

export type DiceMod =
  | { type: "keep"; which: "h" | "l"; n: number }
  | { type: "drop"; which: "h" | "l"; n: number }
  | { type: "explode"; compound: boolean; cmp?: Cmp }
  | { type: "reroll"; once: boolean; cmp: Cmp }
  | { type: "success"; cmp: Cmp }
  | { type: "failure"; cmp: Cmp }
  | { type: "critSuccess"; cmp: Cmp }
  | { type: "critFailure"; cmp: Cmp };

export type DiceNode =
  | { k: "num"; value: number; tag?: string }
  | { k: "dice"; count: number; sides: number | "F"; mods: DiceMod[]; tag?: string; src: string }
  | { k: "bin"; op: "+" | "-" | "*" | "/"; l: DiceNode; r: DiceNode }
  | { k: "neg"; e: DiceNode }
  | { k: "group"; e: DiceNode; tag?: string };

export interface Die {
  value: number;
  dropped?: boolean;
  /** This die rolled high enough to explode, so the next one was added. */
  exploded?: boolean;
  /** This die was rerolled: it no longer counts. */
  rerolled?: boolean;
  success?: boolean;
  failure?: boolean;
  critSuccess?: boolean;
  critFailure?: boolean;
}

export interface DiceTerm {
  notation: string;
  sides: number | "F";
  dice: Die[];
  total: number;
  /** Set when the term counts successes rather than summing. */
  successes?: number;
  tag?: string;
}

export interface RollResult {
  notation: string;
  total: number;
  terms: DiceTerm[];
  /** "2d6 [4, 2] + 3 = 9" */
  text: string;
  /** Totals by tag, for typed damage. Untagged parts go under "" unless the
   *  expression has exactly one tag, in which case they join it. */
  byTag: Record<string, number>;
  /** The kept face of a lone d20-style die, for natural 1 / natural 20 rules. */
  natural?: number;
  critSuccess: boolean;
  critFailure: boolean;
  /** Present when any term counts successes. */
  successes?: number;
}

export class DiceError extends Error {}

const MAX_DICE = 1000;
const MAX_SIDES = 100000;
const MAX_EXPLODE = 100;

// ---------------------------------------------------------------- parser

export function parseDice(src: string): DiceNode {
  const s = src.replace(/\s+/g, "");
  if (!s) throw new DiceError("empty roll");
  let p = 0;
  const peek = (n = 0) => s[p + n];
  const eat = (str: string) => {
    if (s.startsWith(str, p)) { p += str.length; return true; }
    return false;
  };
  const num = (): number | null => {
    const m = /^\d+(\.\d+)?/.exec(s.slice(p));
    if (!m) return null;
    p += m[0].length;
    return Number(m[0]);
  };
  const cmp = (defOp: CmpOp | null): Cmp | null => {
    for (const op of [">=", "<=", ">", "<", "="] as const) {
      if (eat(op)) {
        const v = num();
        if (v === null) throw new DiceError(`a number must follow "${op}" in "${src}"`);
        return { op, value: v };
      }
    }
    if (defOp) {
      const v = num();
      if (v !== null) return { op: defOp, value: v };
    }
    return null;
  };
  const tag = (): string | undefined => {
    if (peek() !== "[") return undefined;
    const end = s.indexOf("]", p);
    if (end < 0) throw new DiceError(`unclosed "[" in "${src}"`);
    const t = s.slice(p + 1, end).trim().toLowerCase();
    p = end + 1;
    return t || undefined;
  };

  function expr(): DiceNode {
    let l = term();
    for (;;) {
      if (peek() === "+") { p++; l = { k: "bin", op: "+", l, r: term() }; }
      else if (peek() === "-") { p++; l = { k: "bin", op: "-", l, r: term() }; }
      else return l;
    }
  }
  function term(): DiceNode {
    let l = factor();
    for (;;) {
      if (peek() === "*") { p++; l = { k: "bin", op: "*", l, r: factor() }; }
      else if (peek() === "/") { p++; l = { k: "bin", op: "/", l, r: factor() }; }
      else return l;
    }
  }
  function factor(): DiceNode {
    if (peek() === "-") { p++; return { k: "neg", e: factor() }; }
    if (peek() === "+") { p++; return factor(); }
    if (peek() === "(") {
      p++;
      const e = expr();
      if (peek() !== ")") throw new DiceError(`missing ")" in "${src}"`);
      p++;
      return { k: "group", e, tag: tag() };
    }
    const start = p;
    const count = num();
    if (peek() === "d" || peek() === "D") {
      p++;
      return dice(start, count ?? 1);
    }
    if (count === null) throw new DiceError(`unexpected "${peek() ?? "end"}" in "${src}"`);
    return { k: "num", value: count, tag: tag() };
  }
  function dice(start: number, count: number): DiceNode {
    let sides: number | "F";
    if (eat("%")) sides = 100;
    else if (eat("F") || eat("f")) sides = "F";
    else {
      const n = num();
      if (n === null) throw new DiceError(`dice need a number of sides in "${src}"`);
      sides = n;
    }
    if (!Number.isInteger(count) || count < 0 || count > MAX_DICE) throw new DiceError(`at most ${MAX_DICE} dice at once`);
    if (sides !== "F" && (!Number.isInteger(sides) || sides < 1 || sides > MAX_SIDES)) throw new DiceError(`bad number of sides: ${sides}`);
    const mods: DiceMod[] = [];
    for (;;) {
      if (eat("kh") || eat("KH")) mods.push({ type: "keep", which: "h", n: num() ?? 1 });
      else if (eat("kl") || eat("KL")) mods.push({ type: "keep", which: "l", n: num() ?? 1 });
      else if (eat("dh") || eat("DH")) mods.push({ type: "drop", which: "h", n: num() ?? 1 });
      else if (eat("dl") || eat("DL")) mods.push({ type: "drop", which: "l", n: num() ?? 1 });
      else if (peek() === "k" && /\d/.test(peek(1) ?? "")) { p++; mods.push({ type: "keep", which: "h", n: num()! }); }
      else if (peek() === "d" && /\d/.test(peek(1) ?? "")) { p++; mods.push({ type: "drop", which: "l", n: num()! }); }
      else if (eat("!!")) mods.push({ type: "explode", compound: true, cmp: cmp("=") ?? undefined });
      else if (eat("!")) mods.push({ type: "explode", compound: false, cmp: cmp("=") ?? undefined });
      else if (eat("ro")) mods.push({ type: "reroll", once: true, cmp: cmp("=") ?? { op: "=", value: 1 } });
      else if (eat("r")) mods.push({ type: "reroll", once: false, cmp: cmp("=") ?? { op: "=", value: 1 } });
      else if (eat("cs")) mods.push({ type: "critSuccess", cmp: cmp("=") ?? { op: "=", value: sides === "F" ? 1 : sides } });
      else if (eat("cf")) mods.push({ type: "critFailure", cmp: cmp("=") ?? { op: "=", value: 1 } });
      else if (peek() === "f" && /[<>=]/.test(peek(1) ?? "")) { p++; mods.push({ type: "failure", cmp: cmp(null)! }); }
      else if (/[<>=]/.test(peek() ?? "")) mods.push({ type: "success", cmp: cmp(null)! });
      else break;
    }
    return { k: "dice", count, sides, mods, tag: tag(), src: s.slice(start, p).replace(/\[.*$/, "") };
  }

  const tree = expr();
  if (p < s.length) throw new DiceError(`unexpected "${s.slice(p)}" in "${src}"`);
  return tree;
}

/** Returns an error message, or null when the notation is valid. */
export function checkDice(src: string): string | null {
  try { parseDice(src); return null; } catch (e) { return (e as Error).message; }
}

// ---------------------------------------------------------------- roller

export interface RollOptions {
  rng?: Rng;
  /** Roll as a critical hit. */
  critical?: boolean;
  /** How a critical changes the dice. Default double-dice (5e). */
  critRule?: "double-dice" | "max-plus-roll" | "double-total" | "none";
}

function hit(c: Cmp, v: number): boolean {
  switch (c.op) {
    case ">": return v > c.value;
    case ">=": return v >= c.value;
    case "<": return v < c.value;
    case "<=": return v <= c.value;
    case "=": return v === c.value;
  }
}

function face(sides: number | "F", rng: Rng): number {
  return sides === "F" ? rng.int(-1, 1) : rng.int(1, sides);
}

function rollTerm(node: Extract<DiceNode, { k: "dice" }>, rng: Rng, opt: RollOptions): DiceTerm {
  const sides = node.sides;
  const max = sides === "F" ? 1 : sides;
  let count = node.count;
  const crit = opt.critical && (opt.critRule ?? "double-dice") === "double-dice";
  if (crit) count *= 2;
  const dice: Die[] = [];
  const explode = node.mods.find((m): m is Extract<DiceMod, { type: "explode" }> => m.type === "explode");
  const reroll = node.mods.find((m): m is Extract<DiceMod, { type: "reroll" }> => m.type === "reroll");
  if (reroll && sides !== "F") {
    // refuse a reroll that can never stop, such as 1d6r<=6
    let ok = false;
    for (let v = 1; v <= max; v++) if (!hit(reroll.cmp, v)) ok = true;
    if (!ok) throw new DiceError(`"${node.src}" would reroll forever`);
  }
  if (explode && sides !== "F") {
    const c = explode.cmp ?? { op: "=", value: max };
    let all = true;
    for (let v = 1; v <= max; v++) if (!hit(c, v)) all = false;
    if (all) throw new DiceError(`"${node.src}" would explode forever`);
  }

  for (let i = 0; i < count; i++) {
    let v = face(sides, rng);
    if (reroll) {
      let n = 0;
      while (hit(reroll.cmp, v) && n < MAX_EXPLODE) {
        dice.push({ value: v, rerolled: true });
        v = face(sides, rng);
        n++;
        if (reroll.once) break;
      }
    }
    if (explode) {
      const c = explode.cmp ?? { op: "=", value: max };
      if (explode.compound) {
        let sum = v, last = v, n = 0;
        while (hit(c, last) && n < MAX_EXPLODE) { last = face(sides, rng); sum += last; n++; }
        dice.push({ value: sum, exploded: n > 0 });
      } else {
        dice.push({ value: v, exploded: hit(c, v) });
        let last = v, n = 0;
        while (hit(c, last) && n < MAX_EXPLODE) {
          last = face(sides, rng);
          dice.push({ value: last, exploded: hit(c, last) });
          n++;
        }
      }
    } else {
      dice.push({ value: v });
    }
  }

  // keep / drop, applied to the dice still in play
  for (const m of node.mods) {
    if (m.type !== "keep" && m.type !== "drop") continue;
    const live = dice.filter((d) => !d.rerolled && !d.dropped);
    const sorted = [...live].sort((a, b) => a.value - b.value);
    let toDrop: Die[] = [];
    if (m.type === "keep") {
      const n = Math.min(m.n * (crit ? 2 : 1), sorted.length);
      toDrop = m.which === "h" ? sorted.slice(0, sorted.length - n) : sorted.slice(n);
    } else {
      const n = Math.min(m.n, sorted.length);
      toDrop = m.which === "l" ? sorted.slice(0, n) : sorted.slice(sorted.length - n);
    }
    for (const d of toDrop) d.dropped = true;
  }

  const live = dice.filter((d) => !d.rerolled && !d.dropped);
  for (const m of node.mods) {
    for (const d of live) {
      if (m.type === "success" && hit(m.cmp, d.value)) d.success = true;
      if (m.type === "failure" && hit(m.cmp, d.value)) d.failure = true;
      if (m.type === "critSuccess" && hit(m.cmp, d.value)) d.critSuccess = true;
      if (m.type === "critFailure" && hit(m.cmp, d.value)) d.critFailure = true;
    }
  }
  const counting = node.mods.some((m) => m.type === "success" || m.type === "failure");
  let total: number;
  let successes: number | undefined;
  if (counting) {
    successes = live.filter((d) => d.success).length - live.filter((d) => d.failure).length;
    total = successes;
  } else {
    total = live.reduce((a, d) => a + d.value, 0);
    if (opt.critical && opt.critRule === "max-plus-roll") total += node.count * max;
  }
  return { notation: node.src, sides, dice, total, successes, tag: node.tag };
}

function dieText(d: Die): string {
  let t = String(d.value);
  if (d.exploded) t += "!";
  if (d.rerolled || d.dropped) t = `~${t}~`;
  if (d.success) t += "*";
  return t;
}

/** Rolls a dice expression. */
export function roll(notation: string, opt: RollOptions = {}): RollResult {
  const rng = opt.rng ?? cryptoRng();
  const tree = parseDice(notation);
  const terms: DiceTerm[] = [];
  const tags = new Set<string>();
  const collectTags = (n: DiceNode) => {
    if ((n.k === "num" || n.k === "dice" || n.k === "group") && n.tag) tags.add(n.tag);
    if (n.k === "bin") { collectTags(n.l); collectTags(n.r); }
    if (n.k === "neg" || n.k === "group") collectTags(n.e);
  };
  collectTags(tree);
  // Additive parts in order. An untagged part takes the tag of the next tagged
  // part after it ("1d8+3[slashing]" is all slashing); trailing untagged parts
  // take the last tag before them.
  const parts: { tag?: string; v: number }[] = [];
  const addTag = (t: string | undefined, v: number) => { parts.push({ tag: t, v }); };

  function ev(n: DiceNode, sign: number, inheritedTag: string | undefined, additive: boolean): { v: number; text: string } {
    switch (n.k) {
      case "num": {
        if (additive) addTag(n.tag ?? inheritedTag, sign * n.value);
        return { v: n.value, text: String(n.value) };
      }
      case "dice": {
        const t = rollTerm(n, rng, opt);
        terms.push(t);
        if (additive) addTag(n.tag ?? inheritedTag, sign * t.total);
        const shown = `${n.src} [${t.dice.map(dieText).join(", ")}]`;
        return { v: t.total, text: t.successes !== undefined ? `${shown} → ${t.successes} successes` : shown };
      }
      case "group": {
        const inner = ev(n.e, sign, n.tag ?? inheritedTag, additive);
        return { v: inner.v, text: `(${inner.text})` };
      }
      case "neg": {
        const inner = ev(n.e, -sign, inheritedTag, additive);
        return { v: -inner.v, text: `-${inner.text}` };
      }
      case "bin": {
        if (n.op === "+" || n.op === "-") {
          const a = ev(n.l, sign, inheritedTag, additive);
          const b = ev(n.r, n.op === "-" ? -sign : sign, inheritedTag, additive);
          return { v: n.op === "+" ? a.v + b.v : a.v - b.v, text: `${a.text} ${n.op} ${b.text}` };
        }
        // a product or quotient: work it out, then credit the result as one part
        const a = ev(n.l, 1, inheritedTag, false);
        const b = ev(n.r, 1, inheritedTag, false);
        const v = n.op === "*" ? a.v * b.v : b.v === 0 ? 0 : Math.floor(a.v / b.v);
        if (additive) addTag(firstTag(n) ?? inheritedTag, sign * v);
        return { v, text: `${a.text} ${n.op} ${b.text}` };
      }
    }
  }
  function firstTag(n: DiceNode): string | undefined {
    if ((n.k === "num" || n.k === "dice" || n.k === "group") && n.tag) return n.tag;
    if (n.k === "bin") return firstTag(n.l) ?? firstTag(n.r);
    if (n.k === "neg" || n.k === "group") return firstTag(n.e);
    return undefined;
  }

  const { v, text } = ev(tree, 1, undefined, true);
  const byTag: Record<string, number> = {};
  let lastTag = "";
  for (let i = 0; i < parts.length; i++) {
    let tag = parts[i]!.tag;
    if (tag === undefined) tag = parts.slice(i + 1).find((q) => q.tag !== undefined)?.tag ?? (lastTag || (tags.size === 1 ? [...tags][0]! : ""));
    else lastTag = tag;
    byTag[tag] = (byTag[tag] ?? 0) + parts[i]!.v;
  }
  let total = v;
  if (opt.critical && opt.critRule === "double-total") total *= 2;

  // natural roll: the one kept die of a lone die-type term (d20, 2d20kh1, ...)
  let natural: number | undefined;
  const first = terms[0];
  if (first && first.sides !== "F") {
    const live = first.dice.filter((d) => !d.rerolled && !d.dropped);
    if (live.length === 1) natural = live[0]!.value;
  }
  const allLive = terms.flatMap((t) => t.dice.filter((d) => !d.rerolled && !d.dropped));
  const counting = terms.some((t) => t.successes !== undefined);
  return {
    notation,
    total,
    terms,
    text: `${text} = ${total}`,
    byTag,
    natural,
    critSuccess: allLive.some((d) => d.critSuccess),
    critFailure: allLive.some((d) => d.critFailure),
    successes: counting ? terms.reduce((a, t) => a + (t.successes ?? 0), 0) : undefined,
  };
}

/** Rolls a bucket of identical dice and counts those at or above a target,
 *  the way wargamers roll: "20 dice, 4+". */
export function rollPool(count: number, sides: number, target: number, rng: Rng = cryptoRng()): { faces: number[]; successes: number } {
  if (count > MAX_DICE * 10) throw new DiceError("too many dice");
  const faces: number[] = [];
  let successes = 0;
  for (let i = 0; i < count; i++) {
    const f = rng.int(1, sides);
    faces.push(f);
    if (f >= target) successes++;
  }
  return { faces, successes };
}

export interface Estimate {
  mean: number;
  min: number;
  max: number;
  stdev: number;
  /** value -> probability */
  histogram: Record<number, number>;
  samples: number;
}

/** Monte Carlo summary of a roll: good enough for "what does this weapon do on
 *  average" at any complexity (exploding, keep, rerolls). */
export function estimate(notation: string, samples = 4000, rng: Rng = cryptoRng()): Estimate {
  return estimateFn(() => roll(notation, { rng }).total, samples);
}

export function estimateFn(sample: () => number, samples = 4000): Estimate {
  let sum = 0, sum2 = 0, min = Infinity, max = -Infinity;
  const hist: Record<number, number> = {};
  for (let i = 0; i < samples; i++) {
    const v = sample();
    sum += v; sum2 += v * v;
    if (v < min) min = v;
    if (v > max) max = v;
    hist[v] = (hist[v] ?? 0) + 1;
  }
  const mean = sum / samples;
  for (const k of Object.keys(hist)) hist[Number(k)] = hist[Number(k)]! / samples;
  return { mean, min, max, stdev: Math.sqrt(Math.max(0, sum2 / samples - mean * mean)), histogram: hist, samples };
}

/** The exact average of a plain expression without keep/explode/reroll/success
 *  modifiers; null when the expression has any. */
export function average(notation: string): number | null {
  const tree = parseDice(notation);
  const ev = (n: DiceNode): number | null => {
    switch (n.k) {
      case "num": return n.value;
      case "dice":
        if (n.mods.length) return null;
        return n.sides === "F" ? 0 : (n.count * (n.sides + 1)) / 2;
      case "group": return ev(n.e);
      case "neg": { const v = ev(n.e); return v === null ? null : -v; }
      case "bin": {
        const a = ev(n.l), b = ev(n.r);
        if (a === null || b === null) return null;
        if (n.op === "+") return a + b;
        if (n.op === "-") return a - b;
        if (n.op === "*") return a * b;
        return b === 0 ? 0 : a / b;
      }
    }
  };
  return ev(tree);
}
