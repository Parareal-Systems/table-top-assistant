// Overland regions: a fractal heightmap and a moisture map pick a biome per
// cell; rivers run downhill to the sea; settlements sit on good land and roads
// join them along the cheapest path.

import { createRng } from "../rng.ts";
import type { MapDoc } from "../types.ts";
import { N4, N8, T, at, blankMap, fbm, fillDetail, inB, makeNoise, obj, placeName, set, type GenOptions } from "./common.ts";
import { clampInt } from "./dungeon.ts";

export function generateOverland(o: GenOptions): MapDoc {
  const w = clampInt(o.width, 32, 256, 96);
  const h = clampInt(o.height, 24, 192, 64);
  const island = o.island !== false;
  const seaLevel = typeof o.seaLevel === "number" ? o.seaLevel : 0.42;
  const rng = createRng(`overland/${o.seed}`);
  const m = blankMap("overland", o, w, h, T.grass!);
  m.name ||= "The Region";
  m.cellPx = 32;
  const hn = makeNoise(`${o.seed}/height`), mn = makeNoise(`${o.seed}/moist`);
  const height = new Float32Array(w * h), moist = new Float32Array(w * h);
  const scale = 22;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let e = fbm(hn, x / scale, y / scale, 6);
    if (island) {
      const nx = (2 * x) / w - 1, ny = (2 * y) / h - 1;
      const d = Math.min(1, Math.sqrt(nx * nx + ny * ny) / Math.SQRT2);
      e = (e + (1 - d * d * 1.6)) / 2;
    }
    height[y * w + x] = e;
    moist[y * w + x] = fbm(mn, x / 18 + 100, y / 18 + 100, 4);
  }
  const biome = (e: number, mo: number): number => {
    if (e < seaLevel - 0.06) return T["deep-water"]!;
    if (e < seaLevel) return T.water!;
    if (e < seaLevel + 0.025) return T.sand!;
    if (e > 0.78) return T.snow!;
    if (e > 0.7) return T.mountain!;
    if (e > 0.62) return T.hills!;
    if (mo > 0.62) return e < seaLevel + 0.08 ? T.swamp! : T.forest!;
    if (mo > 0.5) return T.forest!;
    if (mo < 0.32) return T.sand!;
    return T.grass!;
  };
  for (let i = 0; i < w * h; i++) m.cells[i] = biome(height[i]!, moist[i]!);

  // rivers: start high, walk to the lowest neighbour until the sea
  const rr = rng.fork("rivers");
  const rivers = clampInt(o.rivers, 0, 12, Math.round((w * h) / 2000));
  for (let r = 0; r < rivers; r++) {
    let best = -1;
    for (let t = 0; t < 200; t++) {
      const i = rr.int(0, w * h - 1);
      if (height[i]! > 0.62 && height[i]! < 0.75) { best = i; break; }
    }
    if (best < 0) continue;
    let c = best;
    for (let steps = 0; steps < w * h; steps++) {
      const x = c % w, y = Math.floor(c / w);
      if (m.cells[c] === T.water || m.cells[c] === T["deep-water"]) break;
      if (m.cells[c] !== T.mountain && m.cells[c] !== T.snow) m.cells[c] = T.water!;
      let next = -1, low = height[c]!;
      for (const [dx, dy] of N4) {
        const nx = x + dx, ny = y + dy;
        if (!inB(m, nx, ny)) continue;
        const ni = ny * w + nx;
        if (height[ni]! < low) { low = height[ni]!; next = ni; }
      }
      if (next < 0) { height[c] = height[c]! + 0.01; next = c; } // a pit: fill it a little and go on
      if (next === c) {
        const opts = N4.map(([dx, dy]) => [x + dx, y + dy] as const).filter(([a, b]) => inB(m, a, b));
        const [ax, ay] = rr.pick(opts);
        next = ay * w + ax;
      }
      c = next;
    }
  }

  // settlements on grass or farmland near water, spread apart
  const sr = rng.fork("settlements");
  const want = clampInt(o.settlements, 0, 20, Math.max(3, Math.round((w * h) / 900)));
  const towns: { x: number; y: number; size: string; name: string }[] = [];
  for (let t = 0; t < 4000 && towns.length < want; t++) {
    const x = sr.int(2, w - 3), y = sr.int(2, h - 3);
    if (at(m, x, y) !== T.grass) continue;
    let nearWater = false;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const c = at(m, x + dx, y + dy);
      if (c === T.water) nearWater = true;
    }
    if (!nearWater && sr.chance(0.7)) continue;
    if (towns.some((s) => Math.abs(s.x - x) + Math.abs(s.y - y) < Math.max(10, (w + h) / 8))) continue;
    const size = towns.length === 0 ? "city" : sr.chance(0.35) ? "town" : "village";
    towns.push({ x, y, size, name: placeName(sr) });
  }
  for (const s of towns) {
    for (const [dx, dy] of N8) if (at(m, s.x + dx, s.y + dy) === T.grass && sr.chance(0.6)) set(m, s.x + dx, s.y + dy, T.farmland!);
    m.objects.push(obj("feature", s.x, s.y, { settlement: s.size }, { name: s.name }));
  }
  // roads between neighbouring settlements
  const cost = (c: number) => (c === T["deep-water"] || c === T.mountain || c === T.snow ? Infinity : c === T.water ? 12 : c === T.forest || c === T.swamp ? 4 : c === T.hills ? 3 : c === T.road ? 0.5 : 1);
  for (let i = 1; i < towns.length; i++) {
    let nearest = 0, nd = Infinity;
    for (let j = 0; j < i; j++) {
      const d = Math.abs(towns[i]!.x - towns[j]!.x) + Math.abs(towns[i]!.y - towns[j]!.y);
      if (d < nd) { nd = d; nearest = j; }
    }
    const path = cheapestPath(m, towns[i]!, towns[nearest]!, cost);
    for (const c of path) if (m.cells[c] !== T.water && m.cells[c] !== T.farmland) m.cells[c] = T.road!;
  }
  // a dungeon entrance or two, for adventure
  const dr = rng.fork("lairs");
  for (let i = 0; i < Math.max(1, Math.floor(want / 2)); i++) {
    for (let t = 0; t < 400; t++) {
      const x = dr.int(1, w - 2), y = dr.int(1, h - 2);
      const c = at(m, x, y);
      if (c === T.hills || c === T.forest || c === T.swamp) {
        m.objects.push(obj("feature", x, y, { lair: true }, { name: dr.pick(["Old barrow", "Ruined tower", "Sunken shrine", "Bandit camp", "Hollow hill", "Witch's hut"]) }));
        break;
      }
    }
  }
  fillDetail(m, rng.fork("detail"));
  return m;
}

function cheapestPath(m: MapDoc, a: { x: number; y: number }, b: { x: number; y: number }, cost: (c: number) => number): number[] {
  const w = m.width, size = w * m.height;
  const dist = new Float64Array(size).fill(Infinity);
  const prev = new Int32Array(size).fill(-1);
  const start = a.y * w + a.x, goal = b.y * w + b.x;
  dist[start] = 0;
  // binary heap of [dist, cell]
  const heap: [number, number][] = [[0, start]];
  const push = (n: [number, number]) => {
    heap.push(n);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p]![0] <= heap[i]![0]) break; [heap[p], heap[i]] = [heap[i]!, heap[p]!]; i = p; }
  };
  const pop = () => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < heap.length && heap[l]![0] < heap[s]![0]) s = l;
        if (r < heap.length && heap[r]![0] < heap[s]![0]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i]!, heap[s]!];
        i = s;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, c] = pop();
    if (c === goal) break;
    if (d > dist[c]!) continue;
    const x = c % w, y = Math.floor(c / w);
    for (const [dx, dy] of N4) {
      const nx = x + dx, ny = y + dy;
      if (!inB(m, nx, ny)) continue;
      const ni = ny * w + nx;
      const nd = d + cost(m.cells[ni]!);
      if (nd < dist[ni]!) { dist[ni] = nd; prev[ni] = c; push([nd, ni]); }
    }
  }
  if (!Number.isFinite(dist[goal]!)) return [];
  const path: number[] = [];
  for (let c = goal; c !== -1 && c !== start; c = prev[c]!) path.push(c);
  return path.slice(1);
}
