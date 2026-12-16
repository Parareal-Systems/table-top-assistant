// Where the cells of a map are. Maps are stored row by row, whatever their
// grid. On a hex map every odd row sits half a cell to the right and the rows
// are closer together, so the cells touch on six sides. Lengths are in cells:
// a hexagon is one wide, flat side to flat side.

import type { MapDoc } from "./types.ts";

export type Grid = MapDoc["grid"];
export interface Point { x: number; y: number }
/** Something on a map. `size` is how many cells across it is. */
export interface Placed extends Point { size?: number }

/** From the middle of one row of hexagons to the next. */
export const ROW = Math.sqrt(3) / 2;
/** From the middle of a hexagon to its corners. */
const TIP = 1 / Math.sqrt(3);

const odd = (y: number) => y & 1;

/** The middle of a cell. */
export function centre(g: Grid, c: Point): Point {
  return g === "hex" ? { x: c.x + 0.5 + odd(c.y) / 2, y: TIP + c.y * ROW } : { x: c.x + 0.5, y: c.y + 0.5 };
}

/** The middle of something that may cover several cells. On squares it grows
 *  right and down from its own cell. On hexagons it grows all round it, or
 *  around the corner it shares with the next two when it is an even number across. */
export function middle(g: Grid, t: Placed): Point {
  const s = t.size || 1;
  if (g !== "hex") return { x: t.x + s / 2, y: t.y + s / 2 };
  const c = centre(g, t);
  return s % 2 ? c : { x: c.x + 0.5, y: c.y + TIP / 2 };
}

/** The cell at a point. It can lie outside the map. */
export function cellAt(g: Grid, x: number, y: number): Point {
  if (g !== "hex") return { x: Math.floor(x), y: Math.floor(y) };
  const row = Math.round((y - TIP) / ROW);
  let best = { x: 0, y: 0 }, near = Infinity;
  for (let r = row - 1; r <= row + 1; r++) {
    const c = { x: Math.round(x - 0.5 - odd(r) / 2), y: r }, m = centre(g, c), d = (m.x - x) ** 2 + (m.y - y) ** 2;
    if (d < near) { near = d; best = c; }
  }
  return best;
}

/** How much room a map takes up. */
export function extent(m: { grid: Grid; width: number; height: number }): { w: number; h: number } {
  return m.grid === "hex" ? { w: m.width + (m.height > 1 ? 0.5 : 0), h: (m.height - 1) * ROW + 2 * TIP } : { w: m.width, h: m.height };
}

/** The corners of a cell, from its middle. Side k runs from corner k to the
 *  next, and the cell across it is `sides(...)[k]`. */
export function corners(g: Grid): Point[] {
  return g === "hex" ? [0, 1, 2, 3, 4, 5].map((k) => ({ x: [0.5, 0.5, 0, -0.5, -0.5, 0][k]!, y: [-TIP / 2, TIP / 2, TIP, TIP / 2, -TIP / 2, -TIP][k]! }))
    : [{ x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }, { x: -0.5, y: -0.5 }];
}

/** The cells across each side, starting right and going round clockwise. */
export function sides(g: Grid, x: number, y: number): Point[] {
  if (g !== "hex") return [{ x: x + 1, y }, { x, y: y + 1 }, { x: x - 1, y }, { x, y: y - 1 }];
  const o = odd(y);
  return [{ x: x + 1, y }, { x: x + o, y: y + 1 }, { x: x + o - 1, y: y + 1 }, { x: x - 1, y }, { x: x + o - 1, y: y - 1 }, { x: x + o, y: y - 1 }];
}

/** The cells one step away: six on hexagons, eight on squares. */
export function around(g: Grid, x: number, y: number): Point[] {
  const out = sides(g, x, y);
  return g === "hex" ? out : [...out, { x: x + 1, y: y + 1 }, { x: x + 1, y: y - 1 }, { x: x - 1, y: y + 1 }, { x: x - 1, y: y - 1 }];
}

/** The cells something stands on. */
export function footprint(g: Grid, t: Placed): Point[] {
  const s = t.size || 1, out: Point[] = [];
  if (s === 1) return [{ x: t.x, y: t.y }];
  if (g !== "hex") { for (let y = t.y; y < t.y + s; y++) for (let x = t.x; x < t.x + s; x++) out.push({ x, y }); return out; }
  const m = middle(g, t);
  for (let y = t.y - s; y <= t.y + s; y++) for (let x = t.x - s; x <= t.x + s; x++) { const c = centre(g, { x, y }); if (Math.hypot(c.x - m.x, c.y - m.y) <= s / 2) out.push({ x, y }); }
  return out;
}

/** Steps between two things; on squares a diagonal is one. Next to is 1. */
export function cellsApart(g: Grid, a: Placed, b: Placed): number {
  if (g === "hex") {
    const step = (p: Point, q: Point) => { const dy = q.y - p.y, dx = q.x - (q.y - odd(q.y)) / 2 - (p.x - (p.y - odd(p.y)) / 2); return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dx + dy)); };
    if ((a.size || 1) === 1 && (b.size || 1) === 1) return step(a, b);
    const to = footprint(g, b);
    return Math.min(...footprint(g, a).flatMap((p) => to.map((q) => step(p, q))));
  }
  const gap = (p: number, ps: number, q: number, qs: number) => Math.max(0, q - (p + ps - 1), p - (q + qs - 1));
  return Math.max(gap(a.x, a.size || 1, b.x, b.size || 1), gap(a.y, a.size || 1, b.y, b.size || 1));
}

/** Every cell of the map within so many steps, itself included. */
export function within(m: { grid: Grid; width: number; height: number }, at: Placed, steps: number): Point[] {
  const out: Point[] = [], r = steps + (at.size || 1);
  for (let y = Math.max(0, at.y - r); y <= Math.min(m.height - 1, at.y + r); y++) for (let x = Math.max(0, at.x - r); x <= Math.min(m.width - 1, at.x + r); x++) if (cellsApart(m.grid, at, { x, y }) <= steps) out.push({ x, y });
  return out;
}

/** The closest cell that will do, walls or not in between. */
export function closest(m: { grid: Grid; width: number; height: number }, at: Point, ok: (x: number, y: number) => boolean): Point | undefined {
  const from = centre(m.grid, at);
  let best: Point | undefined, near = Infinity;
  for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) {
    if (!ok(x, y)) continue;
    const c = centre(m.grid, { x, y }), d = cellsApart(m.grid, at, { x, y }) + Math.hypot(c.x - from.x, c.y - from.y) / 1000;
    if (d < near) { near = d; best = { x, y }; }
  }
  return best;
}

/** Whether a cell lies in front of something that faces `at`: a quarter turn wide. */
export function ahead(g: Grid, from: Placed, at: Point, o: Placed): boolean {
  const m = middle(g, from), a = centre(g, at), b = middle(g, o);
  const off = Math.atan2(b.y - m.y, b.x - m.x) - Math.atan2(a.y - m.y, a.x - m.x);
  return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= Math.PI / 4 + 0.01;
}

/** The next cell for something pushed straight away from `from`. */
export function pushed(g: Grid, from: Placed, start: Placed, now: Placed): Point {
  const a = middle(g, from), s = middle(g, start), way = Math.atan2(s.y - a.y, s.x - a.x), apart = cellsApart(g, from, now);
  const off = (c: Point) => { const p = middle(g, { ...now, ...c }), d = Math.atan2(p.y - a.y, p.x - a.x) - way; return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))); };
  return around(g, now.x, now.y).filter((c) => cellsApart(g, from, { ...now, ...c }) > apart).sort((p, q) => off(p) - off(q))[0] ?? { x: now.x, y: now.y };
}
