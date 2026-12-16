// Caves by cellular automata: random fill, smooth a few times with the 4-5
// rule, keep the largest connected cavern, then flood low spots with water.

import { createRng } from "../rng.ts";
import type { MapDoc } from "../types.ts";
import { N8, T, at, blankMap, distances, fbm, fillDetail, inB, makeNoise, obj, regions, set, type GenOptions } from "./common.ts";
import { clampInt } from "./dungeon.ts";

export function generateCave(o: GenOptions): MapDoc {
  const w = clampInt(o.width, 20, 160, 60);
  const h = clampInt(o.height, 16, 120, 45);
  const fill = typeof o.fill === "number" ? o.fill : 0.46;
  const rng = createRng(`cave/${o.seed}`);
  const m = blankMap("cave", o, w, h, T.rock!);
  m.name ||= "Cavern";
  const ROCK = T.rock!, FLOOR = T["cave-floor"]!;

  let grid = new Array(w * h).fill(0).map((_, i) => {
    const x = i % w, y = Math.floor(i / w);
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return ROCK;
    return rng.chance(fill) ? ROCK : FLOOR;
  });
  for (let step = 0; step < 5; step++) {
    const next = grid.slice();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      let walls = 0;
      for (const [dx, dy] of N8) if (grid[(y + dy) * w + x + dx] === ROCK) walls++;
      next[y * w + x] = walls >= 5 ? ROCK : walls <= 3 ? FLOOR : grid[y * w + x]!;
    }
    grid = next;
  }
  m.cells = grid;
  // keep the largest cavern
  const regs = regions(m, (c) => c === FLOOR);
  for (const r of regs.slice(1)) for (const i of r) m.cells[i] = ROCK;

  // pools of water in the low parts
  const noise = makeNoise(`${o.seed}/water`);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (at(m, x, y) !== FLOOR) continue;
    const n = fbm(noise, x / 9, y / 9, 3);
    if (n > 0.7) set(m, x, y, T["deep-water"]!);
    else if (n > 0.63) set(m, x, y, T.water!);
  }

  // entrance on the westmost floor, treasure in the far dead ends
  const floor = (c: number) => c !== ROCK && c !== T["deep-water"];
  let start = -1;
  for (let x = 0; x < w && start < 0; x++) for (let y = 0; y < h; y++) if (at(m, x, y) === FLOOR) { start = y * w + x; break; }
  if (start >= 0) {
    m.objects.push(obj("stairs", start % w, Math.floor(start / w), { direction: "up" }, { name: "Cave mouth" }));
    const dist = distances(m, start, floor);
    const deadEnds: number[] = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      if (at(m, x, y) !== FLOOR) continue;
      let open = 0;
      for (const [dx, dy] of N8) if (inB(m, x + dx, y + dy) && at(m, x + dx, y + dy) !== ROCK) open++;
      if (open <= 3 && dist[y * w + x]! > 10) deadEnds.push(y * w + x);
    }
    deadEnds.sort((a, b) => dist[b]! - dist[a]!);
    const picks: number[] = [];
    for (const d of deadEnds) {
      if (picks.every((p) => Math.abs((p % w) - (d % w)) + Math.abs(Math.floor(p / w) - Math.floor(d / w)) > 8)) picks.push(d);
      if (picks.length >= Math.max(2, Math.floor((w * h) / 700))) break;
    }
    picks.forEach((c, i) => {
      m.objects.push(obj("chest", c % w, Math.floor(c / w), {
        lootTable: i === 0 ? "chest-rare" : "chest-common", seed: `${o.seed}/chest/${i + 1}`, opened: false,
        locked: rng.chance(0.3), trapped: rng.chance(0.1), lockDc: 12,
      }, { name: i === 0 ? "Half-buried strongbox" : "Abandoned pack" }));
    });
    let far = start;
    for (let i = 0; i < dist.length; i++) if (dist[i]! > dist[far]!) far = i;
    m.objects.push(obj("feature", far % w, Math.floor(far / w), {}, { name: "The deepest point" }));
  }
  m.fog = { enabled: true, revealed: new Array(w * h).fill(0) };
  fillDetail(m, rng.fork("detail"));
  return m;
}
