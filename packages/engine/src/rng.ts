// Seeded and unseeded random number generators.
//
// Maps, chests and generated NPCs use a seeded generator so the same seed always
// gives the same result (a DM can share a seed, or re-roll by changing it).
// Dice rolled at the table use the crypto generator, on the server, so nobody can
// predict or fake a roll.

export interface Rng {
  /** A float in [0, 1). */
  next(): number;
  /** An integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
  /** True with probability p. */
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  weighted<T>(items: readonly T[], weight: (item: T) => number): T;
  shuffle<T>(items: T[]): T[];
  /** An independent generator derived from this one and a label, so adding a
   *  roll in one part of a generator does not shift every later part. */
  fork(label: string): Rng;
  readonly seed: string;
}

/** cyrb128: a fast string hash giving four 32-bit seeds. */
export function hash128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** A 32-bit hash of a string, handy for per-cell noise. */
export function hash32(str: string): number {
  return hash128(str)[0];
}

/** sfc32: small, fast, passes PractRand to large sizes. */
function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

function wrap(seed: string, next: () => number): Rng {
  const rng: Rng = {
    seed,
    next,
    int(min, max) {
      if (max < min) [min, max] = [max, min];
      return min + Math.floor(next() * (max - min + 1));
    },
    chance(p) {
      return next() < p;
    },
    pick(items) {
      if (items.length === 0) throw new Error("pick from an empty list");
      return items[Math.floor(next() * items.length)]!;
    },
    weighted(items, weight) {
      if (items.length === 0) throw new Error("weighted pick from an empty list");
      let total = 0;
      for (const it of items) total += Math.max(0, weight(it));
      if (total <= 0) return items[Math.floor(next() * items.length)]!;
      let r = next() * total;
      for (const it of items) {
        r -= Math.max(0, weight(it));
        if (r < 0) return it;
      }
      return items[items.length - 1]!;
    },
    shuffle(items) {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [items[i], items[j]] = [items[j]!, items[i]!];
      }
      return items;
    },
    fork(label) {
      return createRng(`${seed}/${label}`);
    },
  };
  return rng;
}

/** A reproducible generator: the same seed always gives the same sequence. */
export function createRng(seed: string | number): Rng {
  const s = String(seed);
  const [a, b, c, d] = hash128(s);
  const gen = sfc32(a, b, c, d);
  for (let i = 0; i < 12; i++) gen(); // warm up
  return wrap(s, gen);
}

/** An unpredictable generator for table dice. Uses the platform's CSPRNG. */
export function cryptoRng(): Rng {
  const buf = new Uint32Array(64);
  let idx = buf.length;
  const next = () => {
    if (idx >= buf.length) {
      globalThis.crypto.getRandomValues(buf);
      idx = 0;
    }
    return buf[idx++]! / 4294967296;
  };
  const rng = wrap("crypto", next);
  rng.fork = (label: string) => createRng(`${label}/${Math.floor(next() * 2 ** 32)}`);
  return rng;
}

/** A short random seed, readable enough to share at the table. */
export function randomSeed(rng: Rng = cryptoRng()): string {
  const words = [
    "amber", "ash", "brine", "cinder", "copper", "dusk", "ember", "fern", "frost", "gloam",
    "hollow", "iron", "jade", "kestrel", "lantern", "marrow", "moss", "night", "oak", "onyx",
    "pale", "quill", "raven", "rust", "salt", "shale", "thorn", "umber", "vale", "willow", "wyrm", "yew",
  ];
  return `${rng.pick(words)}-${rng.pick(words)}-${rng.int(100, 999)}`;
}
