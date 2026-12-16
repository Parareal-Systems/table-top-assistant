// Moving and seeing on a map, for fights: reachable cells, paths and line of
// sight.

import { around, cellAt, centre, type Placed } from "./grid.ts";
import type { MapDoc } from "./types.ts";

/** A test for "can anything stand here": terrain and closed doors. */
export function walkable(m: MapDoc): (x: number, y: number) => boolean {
  const blocks = new Set(m.terrain.filter((t) => t.blocksMove).map((t) => t.code));
  const doors = new Set(m.objects.filter((o) => o.type === "door" && !o.props.open).map((o) => o.y * m.width + o.x));
  return (x, y) => x >= 0 && y >= 0 && x < m.width && y < m.height && !blocks.has(m.cells[y * m.width + x]!) && !doors.has(y * m.width + x);
}

export interface Field { cost: Map<number, number>; prev: Map<number, number> }

/** Every cell within `max` steps. `taken` cells can't be entered. */
export function moveField(m: MapDoc, from: Placed, max: number, taken: Set<number> = new Set()): Field {
  const ok = walkable(m);
  const start = from.y * m.width + from.x;
  const cost = new Map([[start, 0]]), prev = new Map<number, number>();
  const q = [start];
  for (let h = 0; h < q.length; h++) {
    const c = q[h]!, d = cost.get(c)!;
    if (d >= max) continue;
    const x = c % m.width, y = Math.floor(c / m.width);
    for (const { x: nx, y: ny } of around(m.grid, x, y)) {
      const n = ny * m.width + nx;
      if (!ok(nx, ny) || taken.has(n) || cost.has(n)) continue;
      // on squares, no squeezing diagonally between two walls
      if (m.grid !== "hex" && nx !== x && ny !== y && !ok(nx, y) && !ok(x, ny)) continue;
      cost.set(n, d + 1);
      prev.set(n, c);
      q.push(n);
    }
  }
  return { cost, prev };
}

/** The cells walked through to reach `to`, start excluded; null if it can't be reached. */
export function pathIn(m: MapDoc, f: Field, to: number): { x: number; y: number }[] | null {
  if (!f.cost.has(to)) return null;
  const out: { x: number; y: number }[] = [];
  for (let c: number | undefined = to; c !== undefined && f.prev.has(c); c = f.prev.get(c)) out.push({ x: c % m.width, y: Math.floor(c / m.width) });
  return out.reverse();
}

/** Nothing solid between two cells. */
export function clearLine(m: MapDoc, a: Placed, b: Placed): boolean {
  const blocks = new Set(m.terrain.filter((t) => t.blocksSight && t.blocksMove).map((t) => t.code));
  const doors = new Set(m.objects.filter((o) => o.type === "door" && !o.props.open).map((o) => o.y * m.width + o.x));
  if (m.grid === "hex") {
    // a line that runs along the edge of a wall is clear: it only has to pass on one side
    const p = centre("hex", a), q = centre("hex", b), far = Math.hypot(q.x - p.x, q.y - p.y) || 1, n = Math.ceil(far * 4);
    const clear = (off: number) => {
      const ox = (-(q.y - p.y) / far) * off, oy = ((q.x - p.x) / far) * off;
      for (let i = 1; i < n; i++) {
        const c = cellAt("hex", p.x + ((q.x - p.x) * i) / n + ox, p.y + ((q.y - p.y) * i) / n + oy), k = c.y * m.width + c.x;
        if ((c.x === a.x && c.y === a.y) || (c.x === b.x && c.y === b.y) || c.x < 0 || c.x >= m.width) continue;
        if (blocks.has(m.cells[k]!) || doors.has(k)) return false;
      }
      return true;
    };
    return clear(0.02) || clear(-0.02);
  }
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 2;
  for (let i = 1; i < steps; i++) {
    const x = Math.round(a.x + ((b.x - a.x) * i) / steps), y = Math.round(a.y + ((b.y - a.y) * i) / steps);
    if ((x === a.x && y === a.y) || (x === b.x && y === b.y)) continue;
    const c = y * m.width + x;
    if (blocks.has(m.cells[c]!) || doors.has(c)) return false;
  }
  return true;
}

/** Free cells around a point, nearest first. */
export function freeNear(m: MapDoc, at: Placed, n: number, taken: Set<number>, max = 12): { x: number; y: number }[] {
  const f = moveField(m, at, max);
  return [...f.cost.entries()].sort((a, b) => a[1] - b[1]).map(([c]) => c).filter((c) => !taken.has(c)).slice(0, n).map((c) => ({ x: c % m.width, y: Math.floor(c / m.width) }));
}
