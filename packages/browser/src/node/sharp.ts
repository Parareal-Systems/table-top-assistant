// sharp, as far as server/src/pictures.ts uses it, done with a canvas. Steps are
// noted down and only run when somebody wants the result, as sharp does it.

import { Buffer } from "buffer";
import { readFileSync, writeFileSync } from "./fs.ts";

interface Img { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number; channels: number }
type Colour = string | { r: number; g: number; b: number; alpha?: number };
interface Size { width?: number; height?: number; fit?: "cover" | "contain" | "fill" | "inside"; withoutEnlargement?: boolean; background?: Colour }
const css = (c: Colour) => (typeof c === "string" ? c : `rgba(${c.r},${c.g},${c.b},${c.alpha ?? 1})`);

function canvas(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const c = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
  if (!c) throw new Error("This browser can't work on pictures (no canvas)");
  c.imageSmoothingQuality = "high";
  return c;
}
const read = (c: OffscreenCanvasRenderingContext2D): Img => { const d = c.getImageData(0, 0, c.canvas.width, c.canvas.height); return { data: d.data as Uint8ClampedArray<ArrayBuffer>, width: d.width, height: d.height, channels: 4 }; };

/** The same picture with another number of channels: 1 (grey), 3 or 4. */
function as({ data, width, height, channels: from }: Img, to: number): Img {
  if (from === to) return { data, width, height, channels: to };
  const out = new Uint8ClampedArray(width * height * to);
  for (let i = 0, n = width * height; i < n; i++) for (let c = 0; c < to; c++) out[i * to + c] = c === 3 ? 255 : data[i * from + (from === 1 ? 0 : c)]!;
  return { data: out, width, height, channels: to };
}
function draw(img: Img): OffscreenCanvas { const p = as(img, 4), c = canvas(p.width, p.height); c.putImageData(new ImageData(p.data, p.width, p.height), 0, 0); return c.canvas; }

function resized(img: Img, o: Size): Img {
  const { width: w, height: h } = img, fit = o.fit ?? "cover", kx = (o.width ?? Infinity) / w, ky = (o.height ?? Infinity) / h;
  const both = o.width !== undefined && o.height !== undefined;
  let W: number, H: number, dw: number, dh: number;
  if (both && fit === "fill") [W, H, dw, dh] = [o.width!, o.height!, o.width!, o.height!];
  else {
    let k = both && fit === "cover" ? Math.max(kx, ky) : Math.min(kx, ky);
    if (o.withoutEnlargement) k = Math.min(k, 1);
    dw = Math.max(1, Math.round(w * k)); dh = Math.max(1, Math.round(h * k));
    [W, H] = both && fit !== "inside" ? [o.width!, o.height!] : [dw, dh];
  }
  if (W === w && H === h && dw === w && dh === h) return img;
  const c = canvas(W, H);
  if (o.background) { c.fillStyle = css(o.background); c.fillRect(0, 0, W, H); }
  c.drawImage(draw(img), Math.round((W - dw) / 2), Math.round((H - dh) / 2), dw, dh);
  return read(c);
}

function blurred(img: Img, sigma: number): Img {
  const { width: w, height: h, channels: n } = img, reach = Math.ceil(sigma * 3), weight = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma))), all = weight.reduce((a, b) => a + b, 0);
  const pass = (from: ArrayLike<number>, to: Float32Array | Uint8ClampedArray, step: number, at: (i: number) => number, last: number) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < n; c++) {
      const i = (y * w + x) * n + c, here = at(step === n ? x : y);
      let s = 0;
      for (let k = -reach; k <= reach; k++) s += from[i + (Math.min(Math.max(here + k, 0), last) - here) * step]! * weight[k + reach]!;
      to[i] = s / all;
    }
  };
  const half = new Float32Array(img.data.length), out = new Uint8ClampedArray(img.data.length);
  pass(img.data, half, n, (x) => x, w - 1);
  pass(half, out, w * n, (y) => y, h - 1);
  return { ...img, data: out };
}

export class Sharp {
  private from: () => Promise<Img>;
  private steps: ((i: Img) => Img)[] = [];
  private as: { type: string; quality: number } | null = null;

  constructor(input: string | Uint8Array, o?: { raw?: { width: number; height: number; channels: number } }) {
    this.from = async () => {
      if (o?.raw) { const d = input as Uint8Array; return { ...o.raw, data: new Uint8ClampedArray(d.buffer as ArrayBuffer, d.byteOffset, d.byteLength) }; }
      const bytes = typeof input === "string" ? readFileSync(input) as Uint8Array : input;
      let b: ImageBitmap;
      // turned the way the camera was held, and in the colours of a screen
      try { b = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]), { imageOrientation: "from-image" }); } catch { throw new Error("that picture can't be read"); }
      if (b.width * b.height > 60e6) throw new Error("that picture is too large");
      const c = canvas(b.width, b.height);
      c.drawImage(b, 0, 0);
      b.close();
      return read(c);
    };
  }
  private then(f: (i: Img) => Img): this { this.steps.push(f); return this; }

  rotate(): this { return this; } // done when it's read
  toColourspace(_c: "srgb"): this { return this; } // so is this
  ensureAlpha(): this { return this.then((i) => as(i, 4)); }
  removeAlpha(): this { return this.then((i) => as(i, 3)); }
  extractChannel(n: number): this { return this.then((i) => { const out = new Uint8ClampedArray(i.width * i.height); for (let k = 0; k < out.length; k++) out[k] = i.data[k * i.channels + n]!; return { ...i, data: out, channels: 1 }; }); }
  flatten(o: { background: Colour }): this { return this.then((i) => { const c = canvas(i.width, i.height); c.fillStyle = css(o.background); c.fillRect(0, 0, i.width, i.height); c.drawImage(draw(i), 0, 0); return read(c); }); }
  extract(r: { left: number; top: number; width: number; height: number }): this { return this.then((i) => { const c = canvas(r.width, r.height); c.drawImage(draw(i), -r.left, -r.top); return read(c); }); }
  resize(a: number | Size, h?: number, o: Size = {}): this { const s = typeof a === "number" ? { ...o, width: a, height: h } : a; return this.then((i) => resized(i, s)); }
  blur(sigma: number): this { return this.then((i) => blurred(i, sigma)); }
  raw(): this { return this; }
  jpeg(o: { quality: number; chromaSubsampling?: string }): this { this.as = { type: "image/jpeg", quality: o.quality / 100 }; return this; }
  webp(o: { quality: number }): this { this.as = { type: "image/webp", quality: o.quality / 100 }; return this; }

  private async run(): Promise<Img> { let i = await this.from(); for (const f of this.steps) i = f(i); return i; }
  toBuffer(): Promise<Buffer>;
  toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number; channels: number } }>;
  async toBuffer(o?: { resolveWithObject: true }): Promise<unknown> {
    const i = await this.run(), data = Buffer.from(i.data.buffer, i.data.byteOffset, i.data.byteLength);
    return o ? { data, info: { width: i.width, height: i.height, channels: i.channels } } : data;
  }
  /** Safari can't write WebP and makes a PNG of it. Whoever reads it looks at what's inside, so that's fine, only bigger. */
  async toFile(to: string): Promise<void> {
    const i = await this.run(), b = await draw(i).convertToBlob(this.as ?? { type: "image/png" });
    writeFileSync(to, new Uint8Array(await b.arrayBuffer()));
  }
}

export default function sharp(input: string | Uint8Array, o?: { raw?: { width: number; height: number; channels: number } }): Sharp { return new Sharp(input, o); }
