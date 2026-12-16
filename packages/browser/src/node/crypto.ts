// node:crypto, as far as the app uses it. The browser's own SHA-256 only
// answers later, and the app asks for it on the spot.

import { Buffer } from "buffer";

export const randomBytes = (n: number): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(n)).buffer);

// the first 32 bits of the fractions of the square and cube roots of the first primes
const primes: number[] = [];
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
const part = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0, K = Int32Array.from(primes, (p) => part(Math.cbrt(p))), START = primes.slice(0, 8).map((p) => part(Math.sqrt(p)));

export function sha256(data: Uint8Array): Uint8Array {
  const full = new Uint8Array(((data.length + 8) >> 6) * 64 + 64), view = new DataView(full.buffer), h = Int32Array.from(START), w = new Int32Array(64);
  full.set(data);
  full[data.length] = 0x80;
  view.setUint32(full.length - 8, Math.floor(data.length / 2 ** 29));
  view.setUint32(full.length - 4, (data.length << 3) >>> 0);
  const turn = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < full.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15]!, b = w[i - 2]!; w[i] = w[i - 16]! + (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) + w[i - 7]! + (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10)); }
    let [a, b, c, d, e, f, g, k] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t = (k + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) | 0, u = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
    }
    [a, b, c, d, e, f, g, k].forEach((v, i) => { h[i] = h[i]! + v; });
  }
  const out = new DataView(new ArrayBuffer(32));
  h.forEach((v, i) => out.setInt32(i * 4, v));
  return new Uint8Array(out.buffer);
}

export function createHash(kind: string): { update(x: string | Uint8Array): { digest(as: "hex"): string } } {
  if (kind !== "sha256") throw new Error(`no ${kind} here`);
  return { update: (x) => ({ digest: () => Array.from(sha256(typeof x === "string" ? new TextEncoder().encode(x) : x), (b) => b.toString(16).padStart(2, "0")).join("") }) };
}
