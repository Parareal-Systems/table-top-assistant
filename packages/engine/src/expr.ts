// A small, safe expression language for rule sets.
//
// Rule sets are JSON that people edit and share, so formulas in them must never
// run code. This evaluator understands numbers, variables (with dots, such as
// `attacker.str_mod`), arithmetic, comparisons, && || ! (also & | for flag
// expressions), the ternary operator and a fixed list of functions.
//
//   floor((score - 10) / 2)          an ability modifier
//   S >= T * 2 ? 2 : S > T ? 3 : 4   part of a wound table
//   has_key & !alarm_raised          a quest edge condition (flags are 1 or 0)

export type Vars = Record<string, unknown> | ((name: string) => unknown);

type Tok =
  | { t: "num"; v: number }
  | { t: "id"; v: string }
  | { t: "op"; v: string };

const OPS = ["<=", ">=", "==", "!=", "&&", "||", "+", "-", "*", "/", "%", "<", ">", "!", "(", ")", ",", "?", ":", "&", "|", "="];

/** With `dashes`, "airlock-open" is one name and not a subtraction. */
function tokenize(src: string, dashes = false): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j]!)) j++;
      const v = Number(src.slice(i, j));
      if (Number.isNaN(v)) throw new ExprError(`bad number "${src.slice(i, j)}"`);
      out.push({ t: "num", v });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && (/[A-Za-z0-9_.]/.test(src[j]!) || (dashes && src[j] === "-" && /[A-Za-z0-9_]/.test(src[j + 1] ?? "")))) j++;
      out.push({ t: "id", v: src.slice(i, j) });
      i = j;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExprError(`unexpected "${c}"`);
    out.push({ t: "op", v: op === "&" ? "&&" : op === "|" ? "||" : op === "=" ? "==" : op });
    i += op.length;
  }
  return out;
}

export class ExprError extends Error {}

const FUNCS: Record<string, (...a: number[]) => number> = {
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  abs: Math.abs,
  min: (...a) => Math.min(...a),
  max: (...a) => Math.max(...a),
  clamp: (v, lo, hi) => Math.min(Math.max(v ?? 0, lo ?? -Infinity), hi ?? Infinity),
  sign: Math.sign,
  sqrt: Math.sqrt,
};

function lookup(vars: Vars, name: string): number {
  let v: unknown;
  if (typeof vars === "function") v = vars(name);
  else if (name in vars) v = vars[name];
  else {
    // dotted path: attacker.str_mod
    v = name.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), vars);
  }
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) return Number(v);
  if (name === "true") return 1;
  if (name === "false") return 0;
  return 0; // unknown variables count as 0 (a flag that is not set)
}

/** Evaluates an expression. Throws ExprError on a syntax error. */
export function evaluate(src: string, vars: Vars = {}, dashes = false): number {
  const toks = tokenize(src, dashes);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => { const t = toks[p]; return t?.t === "op" && t.v === v; };
  const expect = (v: string) => {
    if (!isOp(v)) throw new ExprError(`expected "${v}" in "${src}"`);
    p++;
  };

  function ternary(): number {
    const c = or();
    if (isOp("?")) {
      p++;
      const a = ternary();
      expect(":");
      const b = ternary();
      return c ? a : b;
    }
    return c;
  }
  function or(): number {
    let l = and();
    while (isOp("||")) { p++; const r = and(); l = l || r ? 1 : 0; }
    return l;
  }
  function and(): number {
    let l = cmp();
    while (isOp("&&")) { p++; const r = cmp(); l = l && r ? 1 : 0; }
    return l;
  }
  function cmp(): number {
    let l = add();
    for (;;) {
      const t = peek();
      if (t?.t !== "op" || !["<", "<=", ">", ">=", "==", "!="].includes(t.v)) return l;
      p++;
      const r = add();
      switch (t.v) {
        case "<": l = l < r ? 1 : 0; break;
        case "<=": l = l <= r ? 1 : 0; break;
        case ">": l = l > r ? 1 : 0; break;
        case ">=": l = l >= r ? 1 : 0; break;
        case "==": l = l === r ? 1 : 0; break;
        case "!=": l = l !== r ? 1 : 0; break;
      }
    }
  }
  function add(): number {
    let l = mul();
    for (;;) {
      if (isOp("+")) { p++; l += mul(); }
      else if (isOp("-")) { p++; l -= mul(); }
      else return l;
    }
  }
  function mul(): number {
    let l = unary();
    for (;;) {
      if (isOp("*")) { p++; l *= unary(); }
      else if (isOp("/")) { p++; const r = unary(); l = r === 0 ? 0 : l / r; }
      else if (isOp("%")) { p++; const r = unary(); l = r === 0 ? 0 : l % r; }
      else return l;
    }
  }
  function unary(): number {
    if (isOp("-")) { p++; return -unary(); }
    if (isOp("+")) { p++; return unary(); }
    if (isOp("!")) { p++; return unary() ? 0 : 1; }
    return primary();
  }
  function primary(): number {
    const t = peek();
    if (!t) throw new ExprError(`unexpected end of "${src}"`);
    if (t.t === "num") { p++; return t.v; }
    if (t.t === "id") {
      p++;
      if (isOp("(")) {
        const fn = FUNCS[t.v];
        if (!fn) throw new ExprError(`unknown function "${t.v}"`);
        p++;
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(ternary());
          while (isOp(",")) { p++; args.push(ternary()); }
        }
        expect(")");
        return fn(...args);
      }
      return lookup(vars, t.v);
    }
    if (isOp("(")) {
      p++;
      const v = ternary();
      expect(")");
      return v;
    }
    throw new ExprError(`unexpected "${t.v}" in "${src}"`);
  }

  if (toks.length === 0) return 1; // an empty condition is true
  const v = ternary();
  if (p < toks.length) throw new ExprError(`unexpected "${(toks[p] as { v: unknown }).v}" in "${src}"`);
  return v;
}

/** Evaluates a condition; an empty one is true. */
export function test(src: string | undefined | null, vars: Vars = {}, dashes = false): boolean {
  if (!src || !src.trim()) return true;
  return evaluate(src, vars, dashes) !== 0;
}

/** Checks the syntax only. Returns an error message or null. */
export function checkExpr(src: string): string | null {
  try {
    evaluate(src, () => 1);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Replaces each {expression} in a template with its value, for example
 *  "1d20+{attacker.str_mod}" becomes "1d20+3". */
export function interpolate(template: string, vars: Vars = {}): string {
  return template.replace(/\{([^{}]+)\}/g, (_, e: string) => {
    const v = evaluate(e, vars);
    return String(Number.isInteger(v) ? v : Math.floor(v));
  });
}
