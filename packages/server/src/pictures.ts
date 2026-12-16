// What has to happen to a picture before the game can use it: covers are shrunk,
// ground is made to tile, and figures are cut out and get a token. All of it
// works without Python or a graphics card.

import sharp, { type Sharp } from "sharp";

/** Any picture as a JPEG that fits in a box. */
export async function toJpeg(from: string, to: string, box: { width: number; height: number; fit: "inside" | "cover" } = { width: 1600, height: 1600, fit: "inside" }): Promise<void> {
  await sharp(from).rotate().flatten({ background: "#15110e" }).resize({ ...box, withoutEnlargement: box.fit === "inside" }).jpeg({ quality: 86 }).toFile(to);
}

type Raw = { data: Buffer; width: number; height: number };
const pixels = async (p: Sharp): Promise<Raw> => { const { data, info } = await p.ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, width: info.width, height: info.height }; };

/** Trims a figure that is cut out already and makes its token: the head of a
 *  person, all of a creature. False when the picture has a background. */
export async function cropFigure(from: string, sprite: string, token: string, creature: boolean): Promise<boolean> { return crop(await pixels(sharp(from).rotate()), sprite, token, creature); }

/** Cuts a figure out of a plain backdrop, then does the same. False when what's left can't be right. */
export async function cutFigure(from: string, sprite: string, token: string, creature: boolean): Promise<boolean> {
  const p = await pixels(sharp(from).rotate().flatten({ background: "#fff" }).resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true }));
  await clearBackdrop(p);
  return crop(p, sprite, token, creature);
}

async function crop({ data, width: w, height: h }: Raw, sprite: string, token: string, creature: boolean): Promise<boolean> {
  const alpha = (x: number, y: number) => data[(y * w + x) * 4 + 3]!, cols = new Uint32Array(w), rows = new Uint32Array(h);
  let clear = 0, solid = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = alpha(x, y);
    if (a < 10) clear++;
    if (a > 127) solid++;
    if (a > 24) { cols[x]!++; rows[y]!++; }
  }
  if (clear < w * h * 0.04 || solid < w * h * 0.04) return false;
  // a speck or two outside the figure doesn't count
  const ends = (n: Uint32Array) => [n.findIndex((v) => v > 2), n.findLastIndex((v) => v > 2)] as const, [left, right] = ends(cols), [top, bottom] = ends(rows);
  const cut = { left, top, width: right - left + 1, height: bottom - top + 1 }, figure = () => sharp(data, { raw: { width: w, height: h, channels: 4 } });
  await figure().extract(cut).resize({ height: 1100, withoutEnlargement: true }).webp({ quality: 88 }).toFile(sprite);
  if (creature) {
    await figure().extract(cut).resize({ width: 320, height: 320, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88 }).toFile(token);
    return true;
  }
  // the head is in the middle of whatever is in the top third
  let sum = 0, at = 0;
  for (let y = top; y < top + cut.height * 0.34; y++) for (let x = left; x <= right; x++) { const a = alpha(x, y); sum += a; at += a * x; }
  const side = Math.max(1, Math.floor(Math.min(cut.width, cut.height) * 0.62)), x = Math.round(Math.min(Math.max(at / Math.max(1, sum) - side / 2, left), right + 1 - side));
  await figure().extract({ left: x, top, width: side, height: side }).resize(320, 320).webp({ quality: 88 }).toFile(token);
  return true;
}

/** Makes a plain backdrop see-through, in place. Painted backdrops are plain but
 *  not flat, and pale cloth comes close to their colour. So the backdrop's own
 *  shading is worked out first, as a smooth sheet of colour over the whole
 *  picture, and only what lies very close to that sheet goes: whatever can be
 *  reached from the edges, and then pockets of it, as between an arm and a hip. */
export async function clearBackdrop({ data, width: w, height: h }: Raw): Promise<void> {
  const n = w * h, at = (i: number, c: number) => data[i * 4 + c]!, apart = (i: number, j: number) => Math.abs(at(i, 0) - at(j, 0)) + Math.abs(at(i, 1) - at(j, 1)) + Math.abs(at(i, 2) - at(j, 2));
  const back = new Uint8Array(n), queue = new Int32Array(n);
  /** Marks everything that can be reached from the seeds; the queue then holds it. */
  const walk = (seeds: number[], ok: (i: number, from: number) => boolean): number => {
    let head = 0, tail = 0;
    for (const s of seeds) if (!back[s] && ok(s, s)) { back[s] = 1; queue[tail++] = s; }
    while (head < tail) {
      const i = queue[head++]!, x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !back[j] && ok(j, i)) { back[j] = 1; queue[tail++] = j; }
    }
    return tail;
  };

  // a first guess: from the edges inwards for as long as the colour hardly changes. Not from the bottom: figures stand there
  const rim: number[] = [];
  for (let x = 0; x < w; x++) rim.push(x);
  for (let y = 0; y < h; y++) rim.push(y * w, y * w + w - 1);
  const high = rim.filter((i) => i < n * 0.6), middle = [0, 1, 2].map((c) => high.map((i) => at(i, c)).sort((a, b) => a - b)[high.length >> 1]!);
  walk(rim, (i, from) => Math.abs(at(i, 0) - middle[0]!) + Math.abs(at(i, 1) - middle[1]!) + Math.abs(at(i, 2) - middle[2]!) < 60 && apart(i, from) < 12);
  let sample: number[] = [];
  for (let i = 0; i < n; i += 37) if (back[i]) sample.push(i);
  back.fill(0);

  // the sheet: each colour as a + bx + cy + dxx + exy + fyy, by least squares, twice more without what doesn't fit
  let sheet = [0, 1, 2].map((c) => [middle[c]!, 0, 0, 0, 0, 0]);
  const terms = (i: number) => { const x = (i % w) / w - 0.5, y = Math.floor(i / w) / h - 0.5; return [1, x, y, x * x, x * y, y * y]; };
  const plain = (i: number, c: number) => { const x = (i % w) / w - 0.5, y = Math.floor(i / w) / h - 0.5, k = sheet[c]!; return k[0]! + k[1]! * x + k[2]! * y + k[3]! * x * x + k[4]! * x * y + k[5]! * y * y; };
  const off = (i: number) => Math.abs(at(i, 0) - plain(i, 0)) + Math.abs(at(i, 1) - plain(i, 1)) + Math.abs(at(i, 2) - plain(i, 2));
  let grain = 1; // how rough it is: the middle distance from the sheet
  for (let round = 0; round < 3 && sample.length > 50; round++) {
    const m = Array.from({ length: 6 }, () => new Array<number>(9).fill(0));
    for (const i of sample) { const b = terms(i); for (let r = 0; r < 6; r++) { for (let c = 0; c < 6; c++) m[r]![c]! += b[r]! * b[c]!; for (let c = 0; c < 3; c++) m[r]![6 + c]! += b[r]! * at(i, c); } }
    for (let p = 0; p < 6; p++) {
      const d = m[p]![p]! + 1e-6 * sample.length;
      for (let c = 0; c < 9; c++) m[p]![c]! /= d;
      for (let r = 0; r < 6; r++) if (r !== p) { const k = m[r]![p]!; for (let c = 0; c < 9; c++) m[r]![c]! -= k * m[p]![c]!; }
    }
    sheet = [0, 1, 2].map((c) => m.map((r) => r[6 + c]!));
    const far = sample.map(off).sort((a, b) => a - b);
    grain = far[far.length >> 1]!;
    sample = sample.filter((i) => off(i) < Math.max(6, grain * 4));
  }

  walk(rim, (i) => off(i) < Math.max(NEAR, grain * 6));
  // pockets have to be even and, taken together, the backdrop's colour. Pale cloth has folds
  const close = Math.max(NEAR, grain * 4);
  for (let i = 0; i < n; i++) {
    if (back[i] || off(i) >= close) continue;
    const size = walk([i], (j) => off(j) < close), lean = [0, 0, 0];
    let rough = 0;
    for (let k = 0; k < size; k++) { const p = queue[k]!; rough += off(p); for (let c = 0; c < 3; c++) lean[c]! += at(p, c) - plain(p, c); }
    if (size < n * 0.0002 || rough / size > EVEN || lean.reduce((a, v) => a + Math.abs(v / size), 0) > EVEN) for (let k = 0; k < size; k++) back[queue[k]!] = 2;
  }
  for (let i = 0; i < n; i++) if (back[i] === 2) back[i] = 0;

  // crumbs the walk went round are backdrop too
  const label = new Int32Array(n), sizes = [0];
  for (let i = 0; i < n; i++) {
    if (back[i] || label[i]) continue;
    let head = 0, tail = 0;
    label[i] = sizes.length; queue[tail++] = i;
    while (head < tail) { const k = queue[head++]!, x = k % w; for (const j of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, k - w, k + w]) if (j >= 0 && j < n && !back[j] && !label[j]) { label[j] = sizes.length; queue[tail++] = j; } }
    sizes.push(tail);
  }
  const least = Math.max(...sizes) * 0.01, mask = Buffer.alloc(n);
  for (let i = 0; i < n; i++) mask[i] = !back[i] && sizes[label[i]!]! >= least ? 255 : 0;

  // a soft edge just inside the hard one, without the backdrop's colour in it
  const soft = await sharp(mask, { raw: { width: w, height: h, channels: 1 } }).blur(1.1).extractChannel(0).raw().toBuffer();
  for (let i = 0; i < n; i++) {
    const a = Math.min(1, Math.max(0, (soft[i]! / 255 - 0.42) / 0.5));
    if (a > 0 && a < 1) { const t = Math.max(a, 0.3); for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.min(255, Math.max(0, (at(i, c) - plain(i, c) * (1 - t)) / t)); }
    data[i * 4 + 3] = Math.round(a * 255);
  }
}
/** How far from the sheet still counts as backdrop, and how far a pocket may be from it on average. Sums over red, green and blue. */
const NEAR = 22, EVEN = 9;

/** Makes ground tile: what was at the edges goes to the middle, and the seam
 *  there is covered with ground from half a tile away. (Mirroring would hide it
 *  too, and leave a butterfly in every tile.) */
export async function makeSeamless(from: string, to: string, size = 768): Promise<void> {
  const { data, info: { width: w, height: h } } = await sharp(from).rotate().removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  // a painter asked for bare ground sometimes frames it: cut the even border off
  const spread = (line: (k: number) => number, long: number) => { let s = 0, q = 0; for (let k = 0; k < long; k++) { const i = line(k) * 3, v = data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114; s += v; q += v * v; } return Math.sqrt(Math.max(0, q / long - (s / long) ** 2)); };
  const inwards = (line: (i: number) => (k: number) => number, deep: number, long: number) => { let i = 0; while (i < deep >> 2 && spread(line(i), long) < 3) i++; return i; };
  const mat = [inwards((i) => (k) => i * w + k, h, w), inwards((i) => (k) => (h - 1 - i) * w + k, h, w), inwards((i) => (k) => k * w + i, w, h), inwards((i) => (k) => k * w + w - 1 - i, w, h)], pad = mat.some(Boolean) ? 6 : 0;
  const x0 = mat[2]! + pad, y0 = mat[0]! + pad, W = w - x0 - mat[3]! - pad, H = h - y0 - mat[1]! - pad;
  let a = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = ((y0 + (y + (H >> 1)) % H) * w + x0 + (x + (W >> 1)) % W) * 3, o = (y * W + x) * 3; a[o] = data[i]!; a[o + 1] = data[i + 1]!; a[o + 2] = data[i + 2]!; }
  const mend = (across: boolean) => {
    const long = across ? W : H, band = Math.max(2, Math.floor(long * 0.16)), out = new Float32Array(a);
    for (let k = 0; k < long; k++) {
      let t = Math.max(0, 1 - Math.abs(k - (long >> 1)) / band); t = t * t * (3 - 2 * t);
      if (!t) continue;
      const far = (k + (long >> 1)) % long;
      for (let m = 0; m < (across ? H : W); m++) { const o = (across ? m * W + k : k * W + m) * 3, f = (across ? m * W + far : far * W + m) * 3; for (let c = 0; c < 3; c++) out[o + c] = a[o + c]! * (1 - t) + a[f + c]! * t; }
    }
    a = out;
  };
  mend(true); mend(false);
  await sharp(Buffer.from(Uint8ClampedArray.from(a).buffer), { raw: { width: W, height: H, channels: 3 } }).resize(size, size, { fit: "fill" }).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toFile(to);
}
