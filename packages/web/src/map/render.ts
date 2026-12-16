// Draws maps on a canvas. The terrain is painted once into an offscreen
// "base" picture (rebuilt only when cells or textures change); objects,
// tokens, fog and overlays are drawn over it every frame.
//
// Terrain uses the world's forged textures where it has them, and otherwise a
// procedural pattern made from the terrain's colour and look.

import { ahead, around, cellsApart, centre, corners, createRng, extent, footprint, middle, sides, within, type Grid, type MapDoc, type MapObject, type Placed, type Point, type TerrainDef, type Token, shortName } from "@tta/engine";
import { assetUrl } from "../lib/api.ts";

/** What the canvas shows: the point in its top left corner, and pixels per cell. */
export interface View { x: number; y: number; scale: number }

// ---------------------------------------------------------------- cells

/** Adds the outline of a cell to the path, around its middle. */
function cellPath(g: CanvasRenderingContext2D | Path2D, grid: Grid, cx: number, cy: number, s: number): void {
  if (grid !== "hex") { g.rect(cx - s / 2, cy - s / 2, s, s); return; }
  corners(grid).forEach((c, k) => (k ? g.lineTo(cx + c.x * s, cy + c.y * s) : g.moveTo(cx + c.x * s, cy + c.y * s)));
  g.closePath();
}

/** Every cell of a group as one path, and the line around the whole group. */
function groupPaths(grid: Grid, cells: Iterable<Point>, sx: (x: number) => number, sy: (y: number) => number, s: number): { fill: Path2D; edge: Path2D } {
  const fill = new Path2D(), edge = new Path2D(), list = [...cells], has = new Set(list.map((c) => `${c.x},${c.y}`)), k6 = corners(grid);
  for (const c of list) {
    const m = centre(grid, c), px = sx(m.x), py = sy(m.y);
    cellPath(fill, grid, px, py, s);
    sides(grid, c.x, c.y).forEach((n, k) => {
      if (has.has(`${n.x},${n.y}`)) return;
      const a = k6[k]!, b = k6[(k + 1) % k6.length]!;
      edge.moveTo(px + a.x * s, py + a.y * s); edge.lineTo(px + b.x * s, py + b.y * s);
    });
  }
  return { fill, edge };
}
const block = (r: { x: number; y: number; w: number; h: number }): Point[] => Array.from({ length: r.w * r.h }, (_, i) => ({ x: r.x + (i % r.w), y: r.y + Math.floor(i / r.w) }));

// ---------------------------------------------------------------- images

const images = new Map<string, HTMLImageElement>();
const waiting = new Set<() => void>();
export function loadImage(url: string, onLoad: () => void): HTMLImageElement | null {
  let img = images.get(url);
  if (!img) {
    img = new Image();
    img.decoding = "async";
    img.onload = () => { for (const f of [...waiting]) f(); };
    img.src = url;
    images.set(url, img);
  }
  if (img.complete && img.naturalWidth > 0) return img;
  waiting.add(onLoad);
  return null;
}
export function forgetWaiter(fn: () => void): void { waiting.delete(fn); }

// ---------------------------------------------------------------- base layer

export function basePx(m: MapDoc): number {
  return Math.max(8, Math.min(32, Math.floor(4096 / Math.max(m.width, m.height))));
}

const tileCache = new Map<string, HTMLCanvasElement>();

/** A repeating tile, four cells across, for one terrain. */
function terrainTile(t: TerrainDef, B: number, tex: HTMLImageElement | null): HTMLCanvasElement {
  const key = `${t.key}/${t.color}/${B}/${tex ? tex.src : ""}`;
  const hit = tileCache.get(key);
  if (hit) return hit;
  const S = B * 4;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  if (tex) {
    g.drawImage(tex, 0, 0, S, S);
    tileCache.set(key, c);
    return c;
  }
  const rng = createRng(`tile/${t.key}`);
  g.fillStyle = t.color;
  g.fillRect(0, 0, S, S);
  const shade = (amt: number, a = 1) => tint(t.color, amt, a);
  // fine grain everywhere
  for (let i = 0; i < S * S / 10; i++) {
    g.fillStyle = shade(rng.next() * 0.24 - 0.12, 0.55);
    const s = rng.next() < 0.85 ? 1 : 2;
    g.fillRect(Math.floor(rng.next() * S), Math.floor(rng.next() * S), s, s);
  }
  g.lineCap = "round";
  switch (t.key) {
    case "floor": {
      // flagstones, offset every other row
      g.strokeStyle = shade(-0.28, 0.7); g.lineWidth = Math.max(1, B / 16);
      const h = B;
      for (let y = 0; y < S; y += h) {
        g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(S, y + 0.5); g.stroke();
        const off = (y / h) % 2 ? B / 2 : 0;
        for (let x = off; x < S + B; x += B * (rng.next() < 0.5 ? 1 : 1.5)) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + h); g.stroke(); }
      }
      break;
    }
    case "wall": case "rock": case "mountain": {
      g.strokeStyle = shade(-0.35, 0.8); g.lineWidth = Math.max(1, B / 12);
      for (let i = 0; i < 26; i++) { const x = rng.next() * S, y = rng.next() * S; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rng.next() - 0.5) * B, y + (rng.next() - 0.5) * B); g.stroke(); }
      g.fillStyle = shade(0.12, 0.35);
      for (let i = 0; i < 30; i++) { g.beginPath(); g.arc(rng.next() * S, rng.next() * S, B * (0.05 + rng.next() * 0.12), 0, 7); g.fill(); }
      break;
    }
    case "wood-floor": {
      g.strokeStyle = shade(-0.3, 0.8); g.lineWidth = Math.max(1, B / 14);
      const ph = B / 2;
      for (let y = 0; y < S; y += ph) {
        g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(S, y + 0.5); g.stroke();
        let x = rng.next() * B * 2;
        while (x < S) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + ph); g.stroke(); x += B * (1.5 + rng.next() * 2); }
      }
      break;
    }
    case "plaza": {
      for (let y = 0; y < S; y += B / 3) for (let x = ((y / (B / 3)) % 2) * B / 6; x < S; x += B / 3) {
        g.fillStyle = shade(rng.next() * 0.2 - 0.1);
        g.beginPath(); g.ellipse(x + B / 6, y + B / 6, B / 7, B / 8, 0, 0, 7); g.fill();
        g.strokeStyle = shade(-0.3, 0.5); g.lineWidth = 1; g.stroke();
      }
      break;
    }
    case "water": case "deep-water": case "lava": {
      g.strokeStyle = t.key === "lava" ? "rgba(255,210,90,.55)" : shade(0.25, 0.45); g.lineWidth = Math.max(1, B / 14);
      for (let i = 0; i < 22; i++) {
        const x = rng.next() * S, y = rng.next() * S, w = B * (0.4 + rng.next() * 0.8);
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - B * 0.12, x + w, y); g.stroke();
      }
      if (t.key === "lava") { g.fillStyle = "rgba(40,20,10,.45)"; for (let i = 0; i < 14; i++) { g.beginPath(); g.ellipse(rng.next() * S, rng.next() * S, B * 0.4, B * 0.25, rng.next() * 3, 0, 7); g.fill(); } }
      break;
    }
    case "grass": case "hills": case "farmland": case "swamp": {
      if (t.key === "farmland") {
        g.strokeStyle = shade(-0.22, 0.8); g.lineWidth = Math.max(1, B / 10);
        for (let y = 0; y < S; y += B / 3) { g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke(); }
      }
      g.strokeStyle = shade(t.key === "swamp" ? -0.2 : 0.18, 0.6); g.lineWidth = 1;
      for (let i = 0; i < 160; i++) { const x = rng.next() * S, y = rng.next() * S; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rng.next() - 0.5) * 3, y - B * 0.15); g.stroke(); }
      if (t.key === "hills") { g.strokeStyle = shade(-0.25, 0.6); g.lineWidth = Math.max(1, B / 12); for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(rng.next() * S, rng.next() * S, B * 0.6, Math.PI * 1.1, Math.PI * 1.9); g.stroke(); } }
      if (t.key === "swamp") { g.fillStyle = "rgba(60,90,70,.6)"; for (let i = 0; i < 10; i++) { g.beginPath(); g.ellipse(rng.next() * S, rng.next() * S, B * 0.35, B * 0.2, 0, 0, 7); g.fill(); } }
      break;
    }
    case "forest": {
      for (let i = 0; i < 34; i++) {
        const x = rng.next() * S, y = rng.next() * S, r = B * (0.35 + rng.next() * 0.3);
        g.fillStyle = shade(-0.25, 0.9); g.beginPath(); g.arc(x + r * 0.2, y + r * 0.25, r, 0, 7); g.fill();
        g.fillStyle = shade(rng.next() * 0.2 - 0.05); g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        g.fillStyle = shade(0.2, 0.5); g.beginPath(); g.arc(x - r * 0.3, y - r * 0.3, r * 0.35, 0, 7); g.fill();
      }
      break;
    }
    case "sand": case "snow": case "wasteland": case "crater": {
      g.strokeStyle = shade(t.key === "snow" ? -0.06 : -0.12, 0.6); g.lineWidth = Math.max(1, B / 16);
      for (let i = 0; i < 18; i++) { const x = rng.next() * S, y = rng.next() * S; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + B * 0.3, y - B * 0.1, x + B * 0.6, y + B * 0.1, x + B, y); g.stroke(); }
      if (t.key === "crater") { g.strokeStyle = "rgba(0,0,0,.35)"; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(rng.next() * S, rng.next() * S, B * (0.4 + rng.next()), 0, 7); g.stroke(); } }
      break;
    }
    case "rubble": {
      for (let i = 0; i < 40; i++) {
        g.fillStyle = shade(rng.next() * 0.4 - 0.2);
        const x = rng.next() * S, y = rng.next() * S, r = B * (0.08 + rng.next() * 0.22);
        g.beginPath(); for (let k = 0; k < 5; k++) { const a = (k / 5) * 6.28 + rng.next(); g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.closePath(); g.fill();
      }
      break;
    }
    case "building": {
      g.strokeStyle = shade(-0.3, 0.7); g.lineWidth = Math.max(1, B / 14);
      for (let y = 0; y < S; y += B / 4) {
        g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke();
        for (let x = ((y / (B / 4)) % 2) * B / 6; x < S; x += B / 3) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + B / 4); g.stroke(); }
      }
      break;
    }
    default: break;
  }
  tileCache.set(key, c);
  return c;
}

export interface BaseLayer { canvas: HTMLCanvasElement; B: number; key: string }

/** Paints the terrain of a map at B pixels per cell. */
export function buildBase(m: MapDoc, textures: Record<string, HTMLImageElement | null>, key: string): BaseLayer {
  const B = basePx(m), hex = m.grid === "hex", size = extent(m);
  const c = document.createElement("canvas");
  c.width = Math.ceil(size.w * B);
  c.height = Math.ceil(size.h * B);
  const g = c.getContext("2d")!;
  g.fillStyle = "#0b0b10";
  g.fillRect(0, 0, c.width, c.height);
  const byCode = new Map(m.terrain.map((t) => [t.code, t]));
  const patterns = new Map<number, CanvasPattern | string>();
  const fillFor = (code: number) => {
    let p = patterns.get(code);
    if (!p) {
      const t = byCode.get(code);
      if (!t || t.look === "void") p = "#0b0b10";
      else p = g.createPattern(terrainTile(t, B, textures[t.key] ?? null), "repeat") ?? t.color;
      patterns.set(code, p);
    }
    return p;
  };
  // a rock or two standing alone are boulders on the ground around them, not walls
  const stones = boulders(m, byCode), ground = m.cells.slice();
  for (const [i, under] of stones) ground[i] = under;
  // equal cells are filled in one go
  if (hex) {
    const paths = new Map<number, Path2D>();
    for (let i = 0; i < ground.length; i++) {
      const code = ground[i]!;
      if (!code) continue;
      let p = paths.get(code);
      if (!p) paths.set(code, p = new Path2D());
      const at = centre("hex", { x: i % m.width, y: Math.floor(i / m.width) });
      cellPath(p, "hex", at.x * B, at.y * B, B);
    }
    // the thin line closes the hairlines between neighbours
    g.lineWidth = 1;
    for (const [code, p] of paths) { g.fillStyle = g.strokeStyle = fillFor(code); g.fill(p); g.stroke(p); }
  } else for (let y = 0; y < m.height; y++) {
    let x = 0;
    while (x < m.width) {
      const code = ground[y * m.width + x]!;
      let x2 = x + 1;
      while (x2 < m.width && ground[y * m.width + x2] === code) x2++;
      if (code !== 0) { g.fillStyle = fillFor(code); g.fillRect(x * B, y * B, (x2 - x) * B, B); }
      x = x2;
    }
  }
  // edges: shadows where walls meet floors, foam where water meets land
  const look = (x: number, y: number) => (x < 0 || y < 0 || x >= m.width || y >= m.height ? "void" : byCode.get(ground[y * m.width + x]!)?.look ?? "void");
  const solid = (l: string) => l === "wall";
  const e = Math.max(2, Math.round(B * 0.18));
  if (hex) hexEdges(g, m, ground, B, look, (code) => byCode.get(code)?.key === "building");
  else for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) {
    const code = ground[y * m.width + x]!;
    if (code === 0) continue;
    const l = look(x, y);
    const px = x * B, py = y * B;
    if (!solid(l)) {
      g.fillStyle = "rgba(0,0,0,.38)";
      if (solid(look(x, y - 1))) g.fillRect(px, py, B, e);
      if (solid(look(x - 1, y))) g.fillRect(px, py, e * 0.7, B);
      if (solid(look(x + 1, y))) g.fillRect(px + B - e * 0.5, py, e * 0.5, B);
      if (l === "liquid") {
        g.fillStyle = "rgba(255,255,255,.18)";
        const dry = (xx: number, yy: number) => { const o = look(xx, yy); return o !== "liquid" && o !== "void"; };
        if (dry(x, y - 1)) g.fillRect(px, py, B, 2);
        if (dry(x, y + 1)) g.fillRect(px, py + B - 2, B, 2);
        if (dry(x - 1, y)) g.fillRect(px, py, 2, B);
        if (dry(x + 1, y)) g.fillRect(px + B - 2, py, 2, B);
      }
    } else {
      // walls sit higher than the floor: darker on top, with a lit rim where
      // they meet open ground and a face below it
      // (a roof is meant to be looked at, so it's hardly darkened)
      g.fillStyle = byCode.get(code)?.key === "building" ? "rgba(10,8,6,.12)" : "rgba(6,5,10,.58)"; g.fillRect(px, py, B, B);
      const open = (xx: number, yy: number) => { const o = look(xx, yy); return o !== "wall" && o !== "void"; };
      const rim = Math.max(1.5, B * 0.09);
      g.fillStyle = "rgba(255,236,205,.34)";
      if (open(x, y - 1)) g.fillRect(px, py, B, rim);
      if (open(x - 1, y)) g.fillRect(px, py, rim, B);
      if (open(x + 1, y)) g.fillRect(px + B - rim, py, rim, B);
      if (open(x, y + 1)) { g.fillStyle = "rgba(255,236,205,.16)"; g.fillRect(px, py + B * 0.55, B, B * 0.45); g.fillStyle = "rgba(255,236,205,.4)"; g.fillRect(px, py + B * 0.55, B, rim); }
    }
  }
  const mid = (i: number) => centre(m.grid, { x: i % m.width, y: Math.floor(i / m.width) });
  for (const i of stones.keys()) drawBoulder(g, (mid(i).x - 0.5) * B, (mid(i).y - 0.5) * B, B, fillFor(m.cells[i]!), byCode.get(m.cells[i]!)!.color, i * 7919 + m.cells.length);
  return { canvas: c, B, key };
}

/** The same edges on hexagons: each is a strip along one side of a cell, cut to
 *  the corners so that strips on neighbouring sides meet. */
function hexEdges(g: CanvasRenderingContext2D, m: MapDoc, ground: number[], B: number, look: (x: number, y: number) => string, roof: (code: number) => boolean): void {
  const c = corners("hex");
  for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) {
    const code = ground[y * m.width + x]!;
    if (code === 0) continue;
    const l = look(x, y), at = centre("hex", { x, y }), px = at.x * B, py = at.y * B, next = sides("hex", x, y).map((n) => look(n.x, n.y));
    /** Between `from` and `to` of the way from side k to the middle. */
    const strip = (k: number, from: number, to: number, fill: string) => {
      const a = c[k]!, b = c[(k + 1) % 6]!, p = (v: Point, f: number) => [px + v.x * B * (1 - f), py + v.y * B * (1 - f)] as const;
      g.fillStyle = fill; g.beginPath(); g.moveTo(...p(a, from)); g.lineTo(...p(b, from)); g.lineTo(...p(b, to)); g.lineTo(...p(a, to)); g.closePath(); g.fill();
    };
    // sides: 0 right, 1 and 2 below, 3 left, 4 and 5 above
    if (l !== "wall") next.forEach((n, k) => {
      if (n === "wall") { const deep = [0.14, 0, 0, 0.22, 0.34, 0.34][k]!; if (deep) strip(k, 0, deep, "rgba(0,0,0,.36)"); }
      else if (l === "liquid" && n !== "liquid" && n !== "void") strip(k, 0, 4 / B, "rgba(255,255,255,.18)");
    });
    else {
      g.fillStyle = roof(code) ? "rgba(10,8,6,.12)" : "rgba(6,5,10,.58)"; g.beginPath(); cellPath(g, "hex", px, py, B); g.fill();
      const rim = Math.max(0.1, 3 / B);
      next.forEach((n, k) => {
        if (n === "wall" || n === "void") return;
        if (k === 1 || k === 2) { strip(k, 0, 0.62, "rgba(255,236,205,.15)"); strip(k, 0.62 - rim, 0.62, "rgba(255,236,205,.34)"); } // the face of the wall
        else strip(k, 0, rim * 1.6, "rgba(255,236,205,.34)");
      });
    }
  }
}

/** Up to three rock cells with open ground all round, and the ground that goes under each. */
function boulders(m: MapDoc, byCode: Map<number, MapDoc["terrain"][number]>): Map<number, number> {
  const out = new Map<number, number>(), seen = new Set<number>(), rock = (i: number) => ["rock", "mountain"].includes(byCode.get(m.cells[i]!)?.key ?? "");
  for (let i = 0; i < m.cells.length; i++) {
    if (seen.has(i) || !rock(i)) continue;
    const group = [i], near: number[] = [];
    let alone = true;
    seen.add(i);
    for (let k = 0; k < group.length; k++) {
      const x = group[k]! % m.width, y = Math.floor(group[k]! / m.width);
      for (const { x: xx, y: yy } of around(m.grid, x, y)) {
        const n = yy * m.width + xx;
        if (xx < 0 || yy < 0 || xx >= m.width || yy >= m.height) continue;
        if (rock(n)) { if (!seen.has(n)) { seen.add(n); group.push(n); } } else if (["wall", "void"].includes(byCode.get(m.cells[n]!)?.look ?? "void")) alone = false; else near.push(m.cells[n]!);
      }
    }
    if (!alone || group.length > 3 || !near.length) continue;
    const under = near.sort((a, b) => near.filter((v) => v === b).length - near.filter((v) => v === a).length)[0]!;
    for (const k of group) out.set(k, under);
  }
  return out;
}

function drawBoulder(g: CanvasRenderingContext2D, px: number, py: number, B: number, fill: CanvasPattern | string, color: string, seed: number): void {
  const wob = (k: number) => { const v = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
  const cx = px + B / 2, cy = py + B / 2, path = (dx: number, dy: number, size: number) => {
    g.beginPath();
    for (let k = 0; k < 9; k++) { const a = (k / 9) * Math.PI * 2, r = B * (0.4 + wob(k) * 0.12) * size; g.lineTo(cx + dx + Math.cos(a) * r, cy + dy + Math.sin(a) * r * 0.9); }
    g.closePath();
  };
  g.save();
  g.lineJoin = "round";
  path(B * 0.07, B * 0.1, 1.04); g.fillStyle = "rgba(0,0,0,.42)"; g.fill();
  path(0, 0, 1); g.fillStyle = color; g.fill(); g.fillStyle = fill; g.fill();
  g.strokeStyle = "rgba(0,0,0,.5)"; g.lineWidth = Math.max(1, B * 0.05); g.stroke();
  g.clip();
  const light = g.createRadialGradient(cx - B * 0.16, cy - B * 0.2, B * 0.04, cx, cy, B * 0.62);
  light.addColorStop(0, "rgba(255,240,215,.5)"); light.addColorStop(0.5, "rgba(255,240,215,.12)"); light.addColorStop(1, "rgba(0,0,0,.4)");
  g.fillStyle = light; g.fillRect(px - B, py - B, B * 3, B * 3);
  g.restore();
}

// ---------------------------------------------------------------- frame

export interface DrawOptions {
  dm: boolean;
  me?: string;
  selected?: string | null;
  turnTokenId?: string | null;
  hover?: { x: number; y: number } | null;
  paint?: Map<number, number>;
  fogPaint?: { cells: Set<number>; reveal: boolean } | null;
  measure?: { from: { x: number; y: number }; to: { x: number; y: number }; label: string } | null;
  drag?: { token: Token; x: number; y: number } | null;
  brush?: { size: number; color: string } | null;
  portraits: Record<string, string>;
  invalidate: () => void;
  showGrid: boolean;
  /** Locations for triggers and scenes: only the DM sees them. */
  areas?: { selected?: number | null; draft?: { x: number; y: number; w: number; h: number } | null } | null;
  /** Cells the acting character can walk to. */
  reach?: Set<number> | null;
  /** While aiming: which tokens can be picked, and which have been. */
  marks?: Record<string, "ok" | "no" | "picked"> | null;
  /** While aiming at a spot: how far it reaches and what it covers. */
  aim?: { from: { x: number; y: number; size: number }; range: number; radius: number; cone: boolean } | null;
  /** Where the middles of tokens are while they walk. */
  at?: Map<string, { x: number; y: number }>;
  fx?: { tokenId: string; amount: number; age: number }[];
}

export function drawFrame(ctx: CanvasRenderingContext2D, w: number, h: number, m: MapDoc, base: BaseLayer, v: View, o: DrawOptions): void {
  const s = v.scale, hex = m.grid === "hex", size = extent(m);
  ctx.fillStyle = "#08080c";
  ctx.fillRect(0, 0, w, h);
  const sx = (cx: number) => (cx - v.x) * s;
  const sy = (cy: number) => (cy - v.y) * s;
  // the top left corner of a box one cell wide, around the middle of a cell
  const cx = (c: Point) => sx(centre(m.grid, c).x - 0.5), cy = (c: Point) => sy(centre(m.grid, c).y - 0.5);
  const group = (cells: Iterable<Point>) => groupPaths(m.grid, cells, sx, sy, s);
  const at = (i: number): Point => ({ x: i % m.width, y: Math.floor(i / m.width) });

  // terrain
  ctx.imageSmoothingEnabled = s < base.B;
  ctx.drawImage(base.canvas, sx(0), sy(0), (base.canvas.width / base.B) * s, (base.canvas.height / base.B) * s);

  // visible window in cells
  const row = size.h / m.height, spare = hex ? 1 : 0;
  const x0 = Math.max(0, Math.floor(v.x) - spare), y0 = Math.max(0, Math.floor(v.y / row) - spare);
  const x1 = Math.min(m.width, Math.ceil(v.x + w / s) + spare), y1 = Math.min(m.height, Math.ceil((v.y + h / s) / row) + spare);

  // paint preview
  if (o.paint?.size) {
    const byCode = new Map(m.terrain.map((t) => [t.code, t.color]));
    for (const [i, code] of o.paint) { const c = centre(m.grid, at(i)); ctx.fillStyle = byCode.get(code) ?? "#f0f"; ctx.beginPath(); cellPath(ctx, m.grid, sx(c.x), sy(c.y), s + 0.5); ctx.fill(); }
  }

  // battlefield deployment zones and dungeon room names
  for (const r of m.rooms) {
    if (r.kind !== "deployment") continue;
    const { fill, edge } = group(block(r)), color = r.y === 0 ? "224,90,80" : "80,140,224";
    ctx.fillStyle = `rgba(${color},.10)`; ctx.fill(fill);
    ctx.strokeStyle = `rgba(${color},.6)`; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.5; ctx.stroke(edge); ctx.setLineDash([]);
  }

  if (o.dm && o.areas) {
    const box = (r: { x: number; y: number; w: number; h: number }, on: boolean) => {
      const { fill, edge } = group(block(r));
      ctx.fillStyle = on ? "rgba(224,168,79,.26)" : "rgba(95,179,163,.18)"; ctx.fill(fill);
      ctx.strokeStyle = on ? "#f3cf8a" : "rgba(120,214,196,.9)"; ctx.lineWidth = on ? 2.5 : 1.5; ctx.stroke(edge);
    };
    m.rooms.forEach((r, i) => { if (r.drawn) box(r, i === o.areas!.selected); });
    if (o.areas.draft) box(o.areas.draft, true);
  }

  // grid
  if (o.showGrid && m.grid !== "none" && s >= 9) {
    ctx.strokeStyle = s > 30 ? "rgba(0,0,0,.28)" : "rgba(0,0,0,.18)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (hex) {
      // three sides each; the others are drawn by the neighbours, unless there are none
      const c = corners("hex");
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        if (!m.cells[y * m.width + x]) continue;
        const mid = centre("hex", { x, y }), px = sx(mid.x), py = sy(mid.y);
        sides("hex", x, y).forEach((n, k) => {
          if (k > 2 && n.x >= 0 && n.y >= 0 && n.x < m.width && m.cells[n.y * m.width + n.x]) return;
          const a = c[k]!, b = c[(k + 1) % 6]!;
          ctx.moveTo(px + a.x * s, py + a.y * s); ctx.lineTo(px + b.x * s, py + b.y * s);
        });
      }
    } else for (let y = y0; y < y1; y++) {
      const top = Math.round(sy(y)) + 0.5, bottom = Math.round(sy(y + 1)) + 0.5;
      for (let x = x0; x < x1; x++) {
        if (!m.cells[y * m.width + x]) continue;
        const left = Math.round(sx(x)) + 0.5, right = Math.round(sx(x + 1)) + 0.5;
        ctx.moveTo(left, bottom); ctx.lineTo(left, top); ctx.lineTo(right, top);
      }
    }
    ctx.stroke();
  } else if (m.grid === "none" && m.kind === "battlefield" && s >= 6) {
    // wargame tables: a faint 6-inch grid helps judge distances
    ctx.strokeStyle = "rgba(255,255,255,.06)";
    ctx.beginPath();
    for (let x = 0; x <= m.width; x += 6) { ctx.moveTo(sx(x), sy(0)); ctx.lineTo(sx(x), sy(m.height)); }
    for (let y = 0; y <= m.height; y += 6) { ctx.moveTo(sx(0), sy(y)); ctx.lineTo(sx(m.width), sy(y)); }
    ctx.stroke();
  }

  // lights glow under everything else
  for (const ob of m.objects) {
    if (ob.type !== "light") continue;
    const r = Number(ob.props.radius ?? 4) * s;
    const mid = centre(m.grid, ob), lx = sx(mid.x), ly = sy(mid.y), g = ctx.createRadialGradient(lx, ly, 0, lx, ly, r);
    g.addColorStop(0, hexA(String(ob.props.color ?? "#ffb35c"), 0.32));
    g.addColorStop(1, hexA(String(ob.props.color ?? "#ffb35c"), 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(lx, ly, r, 0, 7); ctx.fill();
  }

  // the DM sees unexplored cells dimmed
  if (o.dm && m.fog.enabled) {
    ctx.fillStyle = "rgba(5,5,12,.55)";
    if (hex) {
      ctx.beginPath();
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (!m.fog.revealed[y * m.width + x]) { const c = centre("hex", { x, y }); cellPath(ctx, "hex", sx(c.x), sy(c.y), s); }
      ctx.fill();
    } else for (let y = y0; y < y1; y++) {
      let x = x0;
      while (x < x1) {
        if (m.fog.revealed[y * m.width + x]) { x++; continue; }
        let x2 = x + 1;
        while (x2 < x1 && !m.fog.revealed[y * m.width + x2]) x2++;
        ctx.fillRect(sx(x), sy(y), (x2 - x) * s + 0.5, s + 0.5);
        x = x2;
      }
    }
  }
  if (o.fogPaint?.cells.size) {
    ctx.fillStyle = o.fogPaint.reveal ? "rgba(255,230,160,.25)" : "rgba(0,0,0,.6)";
    ctx.fill(group([...o.fogPaint.cells].map(at)).fill);
  }

  // where you can go this turn
  if (o.reach?.size) {
    const { fill, edge } = group([...o.reach].map(at));
    ctx.fillStyle = "rgba(95,179,163,.2)"; ctx.fill(fill);
    ctx.strokeStyle = "rgba(120,214,196,.75)"; ctx.lineWidth = 1.5; ctx.stroke(edge);
  }
  if (o.aim) {
    const a = o.aim;
    ctx.strokeStyle = "rgba(243,207,138,.6)"; ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5;
    ctx.stroke(group(within(m, a.from, a.range)).edge); ctx.setLineDash([]);
    if (o.hover && a.radius > 0) {
      const { fill, edge } = group(a.cone ? within(m, a.from, a.radius).filter((c) => cellsApart(m.grid, a.from, c) > 0 && ahead(m.grid, a.from, o.hover!, c)) : within(m, o.hover, a.radius));
      ctx.fillStyle = "rgba(224,106,90,.28)"; ctx.fill(fill);
      ctx.strokeStyle = "rgba(255,150,120,.9)"; ctx.lineWidth = 2; ctx.stroke(edge);
    }
  }

  // objects
  for (const ob of m.objects) {
    if (ob.x < x0 - 3 || ob.x > x1 + 3 || ob.y < y0 - 3 || ob.y > y1 + 3) continue;
    drawObject(ctx, m, ob, cx(ob), cy(ob), s, o);
  }

  // names of places, when zoomed in enough to read them
  if (s >= 10) {
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const ob of m.objects) {
      if (ob.type !== "feature" || !ob.name) continue;
      label(ctx, ob.name, cx(ob) + s / 2, cy(ob) + s * 1.45, Math.max(11, Math.min(15, s * 0.45)));
    }
    if (o.dm && o.areas) for (const r of m.rooms) if (r.drawn && r.name) { ctx.textAlign = "left"; label(ctx, r.name, cx(r) + 5, cy(r) + 11, 12); ctx.textAlign = "center"; }
    if (o.dm && s >= 14) {
      for (const r of m.rooms) if (r.name && r.kind !== "deployment" && !r.drawn) label(ctx, r.name, cx(r) + (r.w * s) / 2, cy(r) + 10, 11, 0.55);
    }
  }

  // tokens
  const sorted = [...m.tokens].sort((a, b) => (a.kind === "marker" ? -1 : 0) - (b.kind === "marker" ? -1 : 0));
  const place = (t: Token): Point => o.at?.get(t.id) ?? middle(m.grid, t);
  const token = (t: Token, p: Point) => drawToken(ctx, t, sx(p.x - (t.size || 1) / 2), sy(p.y - (t.size || 1) / 2), s, o);
  for (const t of sorted) {
    if (o.drag && o.drag.token.id === t.id) {
      ctx.globalAlpha = 0.35;
      token(t, middle(m.grid, t));
      ctx.globalAlpha = 1;
      continue;
    }
    token(t, place(t));
  }
  drawNames(ctx, m, place, sx, sy, s, o);
  for (const f of o.fx ?? []) {
    const t = m.tokens.find((k) => k.id === f.tokenId);
    if (!t) continue;
    const mid = place(t), size = t.size || 1, k = f.age / 1500;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.globalAlpha = k < 0.7 ? 1 : Math.max(0, (1 - k) / 0.3);
    const px = Math.max(20, s * 0.75) * (k < 0.12 ? 0.6 + k * 4 : 1.08);
    ctx.font = `800 ${px}px Georgia, serif`; ctx.lineWidth = 5; ctx.strokeStyle = "rgba(10,6,4,.9)";
    const text = f.amount < 0 ? `−${-f.amount}` : f.amount > 0 ? `+${f.amount}` : "miss", tx = sx(mid.x), ty = sy(mid.y - size / 2) - k * s * 0.9;
    ctx.strokeText(text, tx, ty); ctx.fillStyle = f.amount < 0 ? "#ff8a73" : f.amount > 0 ? "#97e08f" : "#d9cdb8"; ctx.fillText(text, tx, ty);
    ctx.globalAlpha = 1;
  }
  if (o.drag) {
    const { token: t, x, y } = o.drag, from = middle(m.grid, t), to = middle(m.grid, { x, y, size: t.size });
    ctx.strokeStyle = "rgba(224,168,79,.9)"; ctx.setLineDash([4, 4]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(sx(from.x), sy(from.y)); ctx.lineTo(sx(to.x), sy(to.y)); ctx.stroke(); ctx.setLineDash([]);
    token({ ...t, x, y }, to);
  }

  // hover and brush
  if (o.hover) {
    ctx.strokeStyle = o.brush?.color ?? "rgba(255,255,255,.55)";
    ctx.lineWidth = 2;
    ctx.stroke(group(brushCells(m, o.hover, o.brush?.size ?? 1)).edge);
  }

  // ruler
  if (o.measure) {
    const { from, to } = o.measure;
    const a = centre(m.grid, from), b = centre(m.grid, to), ax = sx(a.x), ay = sy(a.y), bx = sx(b.x), by = sy(b.y);
    ctx.strokeStyle = "#f3cf8a"; ctx.lineWidth = 3; ctx.setLineDash([8, 5]);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = "#f3cf8a"; ctx.beginPath(); ctx.arc(ax, ay, 4, 0, 7); ctx.arc(bx, by, 4, 0, 7); ctx.fill();
    ctx.textAlign = "left"; ctx.textBaseline = "bottom";
    label(ctx, o.measure.label, bx + 10, by - 6, 14);
  }
}

/** What a brush covers: one cell, or everything within a step or more. */
export const brushCells = (m: MapDoc, c: Placed, size: number): Point[] => within(m, { x: c.x, y: c.y }, size - 1);

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, alpha = 0.9): void {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.lineWidth = 3;
  ctx.strokeStyle = `rgba(10,8,6,${alpha})`;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = `rgba(245,235,220,${alpha})`;
  ctx.fillText(text, x, y);
}

function drawObject(ctx: CanvasRenderingContext2D, m: MapDoc, ob: MapObject, x: number, y: number, s: number, o: DrawOptions): void {
  const p = ob.props;
  const sel = o.selected === ob.id;
  ctx.save();
  if (ob.hidden) ctx.globalAlpha = 0.6;
  switch (ob.type) {
    case "chest": {
      const i = s * 0.18;
      const opened = !!p.opened;
      ctx.fillStyle = "rgba(0,0,0,.4)"; ctx.fillRect(x + i + 2, y + i + 3, s - 2 * i, s - 2 * i);
      ctx.fillStyle = opened ? "#4a2f17" : "#7a4b22"; ctx.fillRect(x + i, y + i, s - 2 * i, s - 2 * i);
      ctx.fillStyle = opened ? "#2a1a0c" : "#93602f"; ctx.fillRect(x + i, y + i, s - 2 * i, (s - 2 * i) * 0.38);
      ctx.fillStyle = "#e0b050"; ctx.fillRect(x + s / 2 - s * 0.05, y + i, s * 0.1, s - 2 * i);
      if (p.locked) { ctx.fillStyle = "#1b1209"; ctx.beginPath(); ctx.arc(x + s / 2, y + s * 0.55, Math.max(1.5, s * 0.06), 0, 7); ctx.fill(); }
      if (o.dm && p.trapped) { ctx.strokeStyle = "#e06a5a"; ctx.lineWidth = 2; ctx.strokeRect(x + i - 2, y + i - 2, s - 2 * i + 4, s - 2 * i + 4); }
      break;
    }
    case "door": {
      const open = !!p.open;
      // `orientation` is the way the passage runs; the door bar lies across it.
      // across = the bar runs left to right (walls on the left and right).
      const across = p.orientation ? p.orientation === "vertical" : isWall(m, ob.x - 1, ob.y) && isWall(m, ob.x + 1, ob.y);
      const th = Math.max(3, s * 0.24);
      ctx.fillStyle = p.gate ? "#5b4636" : "#6b4423";
      ctx.strokeStyle = "#2a1a0c"; ctx.lineWidth = Math.max(1, s * 0.05);
      if (open) {
        // swung open against the frame
        ctx.globalAlpha *= 0.85;
        if (across) ctx.fillRect(x, y + s * 0.05, th, s * 0.9); else ctx.fillRect(x + s * 0.05, y, s * 0.9, th);
      } else {
        if (across) { ctx.fillRect(x, y + s / 2 - th / 2, s, th); ctx.strokeRect(x, y + s / 2 - th / 2, s, th); }
        else { ctx.fillRect(x + s / 2 - th / 2, y, th, s); ctx.strokeRect(x + s / 2 - th / 2, y, th, s); }
        if (p.locked) { ctx.fillStyle = "#e0b050"; ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, Math.max(1.5, s * 0.07), 0, 7); ctx.fill(); }
      }
      break;
    }
    case "stairs": {
      ctx.fillStyle = "rgba(20,16,12,.55)"; ctx.fillRect(x + 1, y + 1, s - 2, s - 2);
      ctx.strokeStyle = "#d8cbb4"; ctx.lineWidth = Math.max(1, s * 0.06);
      for (let k = 1; k < 5; k++) { const yy = y + (s * k) / 5; const inset = p.direction === "down" ? (s * k) / 14 : (s * (5 - k)) / 14; ctx.beginPath(); ctx.moveTo(x + inset + 2, yy); ctx.lineTo(x + s - inset - 2, yy); ctx.stroke(); }
      break;
    }
    case "trap": {
      ctx.strokeStyle = "#e06a5a"; ctx.lineWidth = Math.max(1.5, s * 0.08);
      ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, s * 0.32, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + s * 0.3, y + s * 0.3); ctx.lineTo(x + s * 0.7, y + s * 0.7); ctx.moveTo(x + s * 0.7, y + s * 0.3); ctx.lineTo(x + s * 0.3, y + s * 0.7); ctx.stroke();
      break;
    }
    case "light": {
      ctx.fillStyle = String(p.color ?? "#ffb35c");
      ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, Math.max(2, s * 0.14), 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,220,.9)"; ctx.beginPath(); ctx.arc(x + s / 2, y + s / 2, Math.max(1, s * 0.06), 0, 7); ctx.fill();
      break;
    }
    case "note": {
      ctx.fillStyle = "#e9dcc0"; ctx.fillRect(x + s * 0.22, y + s * 0.18, s * 0.56, s * 0.64);
      ctx.fillStyle = "#6b4423"; ctx.font = `700 ${Math.max(8, s * 0.5)}px Georgia, serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("!", x + s / 2, y + s / 2 + 1);
      break;
    }
    case "objective": {
      const cx = x + s / 2, cy = y + s / 2;
      const range = Number(p.radius ?? 3) * s;
      ctx.strokeStyle = "rgba(243,207,138,.35)"; ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, range, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#e0a84f"; ctx.strokeStyle = "#2a1a08"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, Math.max(6, s * 0.8), 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#2a1a08"; ctx.font = `800 ${Math.max(9, s * 0.9)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(p.number ?? ""), cx, cy + 1);
      break;
    }
    case "feature": {
      if (p.area) break; // battlefield terrain pieces are labels only
      const cx = x + s / 2, cy = y + s / 2, r = Math.max(4, s * 0.32);
      ctx.fillStyle = p.lair ? "#b0413e" : p.settlement ? "#e0a84f" : "#5fb3a3";
      ctx.strokeStyle = "#140f0b"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath(); ctx.fill(); ctx.stroke();
      break;
    }
  }
  if (sel) { ctx.globalAlpha = 1; ctx.strokeStyle = "#f3cf8a"; ctx.lineWidth = 2; ctx.setLineDash([4, 3]); ctx.strokeRect(x + 1, y + 1, s - 2, s - 2); ctx.setLineDash([]); }
  ctx.restore();
}

function isWall(m: MapDoc, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= m.width || y >= m.height) return true;
  const code = m.cells[y * m.width + x];
  return !!m.terrain.find((t) => t.code === code)?.blocksMove;
}

function drawToken(ctx: CanvasRenderingContext2D, t: Token, x: number, y: number, s: number, o: DrawOptions): void {
  const size = t.size || 1;
  const cx = x + (size * s) / 2, cy = y + (size * s) / 2;
  const r = Math.max(4, size * s * 0.42);
  ctx.save();
  if (t.hidden) ctx.globalAlpha *= 0.55;
  if (t.kind === "marker") {
    ctx.fillStyle = hexA(t.color, 0.35); ctx.strokeStyle = t.color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill(); ctx.stroke();
    ctx.restore();
    return;
  }
  // turn ring
  if (o.turnTokenId === t.id) { ctx.strokeStyle = "#5fb3a3"; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, r + 5, 0, 7); ctx.stroke(); }
  ctx.fillStyle = "rgba(0,0,0,.45)"; ctx.beginPath(); ctx.arc(cx + 1.5, cy + 2.5, r, 0, 7); ctx.fill();
  ctx.fillStyle = t.color || "#888";
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
  const down = typeof t.hp === "number" && t.hp <= 0;
  const face = !!t.image;
  const url = t.image ? assetUrl(t.image) : t.npcId ? o.portraits[t.npcId] : undefined;
  const img = url ? loadImage(url, o.invalidate) : null;
  if (img) {
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r - 2, 0, 7); ctx.clip();
    const k = Math.max((2 * r) / img.naturalWidth, (2 * r) / img.naturalHeight);
    ctx.drawImage(img, cx - (img.naturalWidth * k) / 2, cy - (img.naturalHeight * k) / 2 + (face ? 0 : r * 0.25), img.naturalWidth * k, img.naturalHeight * k);
    ctx.restore();
  } else if (r >= 7) {
    ctx.fillStyle = readable(t.color);
    ctx.font = `700 ${Math.max(8, r * 0.85)}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(t.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase(), cx, cy + 1);
  }
  ctx.lineWidth = o.selected === t.id ? 3 : 2;
  ctx.strokeStyle = o.selected === t.id ? "#f3cf8a" : t.owner && t.owner === o.me ? "#ffffff" : "rgba(15,10,8,.9)";
  if (t.hidden) ctx.setLineDash([4, 3]);
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
  if (down) {
    ctx.fillStyle = "rgba(20,6,6,.6)"; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
    ctx.strokeStyle = "#e06a5a"; ctx.lineWidth = Math.max(2, s * 0.09);
    ctx.beginPath(); ctx.moveTo(cx - r * 0.45, cy - r * 0.45); ctx.lineTo(cx + r * 0.45, cy + r * 0.45); ctx.moveTo(cx + r * 0.45, cy - r * 0.45); ctx.lineTo(cx - r * 0.45, cy + r * 0.45); ctx.stroke();
  }
  const mark = o.marks?.[t.id];
  if (mark === "no") { ctx.fillStyle = "rgba(10,8,8,.62)"; ctx.beginPath(); ctx.arc(cx, cy, r + 1, 0, 7); ctx.fill(); }
  else if (mark) { ctx.strokeStyle = mark === "picked" ? "#97e08f" : "#f3cf8a"; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, 7); ctx.stroke(); }
  // HP bar
  if (typeof t.hp === "number" && t.maxHp) {
    const w = r * 1.8, bh = Math.max(3, s * 0.1), bx = cx - w / 2, by = cy + r + 2;
    const f = Math.max(0, Math.min(1, t.hp / t.maxHp));
    ctx.fillStyle = "rgba(0,0,0,.7)"; ctx.fillRect(bx - 1, by - 1, w + 2, bh + 2);
    ctx.fillStyle = f > 0.5 ? "#79c27a" : f > 0.25 ? "#e7c25a" : "#e06a5a"; ctx.fillRect(bx, by, w * f, bh);
  }
  // conditions
  const cs = [...(t.conditions ?? []), ...(t.effects ?? []).map((x) => x.key)];
  cs.slice(0, 6).forEach((_, i) => { ctx.fillStyle = "#e7c25a"; ctx.strokeStyle = "#140f0b"; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx - r + 4 + i * 7, cy - r + 2, 3.2, 0, 7); ctx.fill(); ctx.stroke(); });
  ctx.restore();
}

/** Names under tokens, leaving out those that would run into each other. The
 *  one under the pointer always shows. */
function drawNames(ctx: CanvasRenderingContext2D, m: MapDoc, place: (t: Token) => Point, sx: (x: number) => number, sy: (y: number) => number, s: number, o: DrawOptions): void {
  if (s < 22) return;
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const used: { x: number; y: number; w: number }[] = [];
  const tokens = m.tokens, hovered = (t: Token) => !!o.hover && footprint(m.grid, t).some((c) => c.x === o.hover!.x && c.y === o.hover!.y);
  const list = tokens.filter((t) => t.kind !== "marker").sort((a, b) => Number(hovered(b)) - Number(hovered(a)) || Number(o.turnTokenId === b.id) - Number(o.turnTokenId === a.id));
  ctx.font = "600 11px system-ui, sans-serif";
  for (const t of list) {
    const at = place(t), size = t.size || 1, text = hovered(t) ? t.name : t.charId ? shortName(t.name) : t.name;
    const x = sx(at.x), y = sy(at.y) + Math.max(4, size * s * 0.42) + (t.maxHp ? 8 : 3), w = ctx.measureText(text).width + 8;
    const covers = tokens.some((k) => k !== t && k.kind !== "marker" && (() => { const p = place(k), n = k.size || 1; return x + w / 2 > sx(p.x - n / 2) && x - w / 2 < sx(p.x + n / 2) && y + 12 > sy(p.y - n / 2) && y < sy(p.y + n / 2); })());
    if (!hovered(t) && (covers || used.some((u) => Math.abs(u.x - x) < (u.w + w) / 2 && Math.abs(u.y - y) < 14))) continue;
    used.push({ x, y, w });
    label(ctx, text, x, y, 11, 0.9);
  }
}

// ---------------------------------------------------------------- colours

function parseHex(c: string): [number, number, number] {
  const h = c.replace("#", "");
  const n = h.length === 3 ? h.split("").map((x) => x + x).join("") : h.padEnd(6, "0");
  return [parseInt(n.slice(0, 2), 16) || 0, parseInt(n.slice(2, 4), 16) || 0, parseInt(n.slice(4, 6), 16) || 0];
}
export function tint(c: string, amt: number, a = 1): string {
  const [r, g, b] = parseHex(c);
  const f = (v: number) => Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt));
  return `rgba(${f(r)},${f(g)},${f(b)},${a})`;
}
export function hexA(c: string, a: number): string { const [r, g, b] = parseHex(c); return `rgba(${r},${g},${b},${a})`; }
function readable(c: string): string { const [r, g, b] = parseHex(c); return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#1a120a" : "#fff"; }
