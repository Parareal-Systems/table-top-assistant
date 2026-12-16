// A road through the woods: a trail from edge to edge, a side path, a stream
// with a ford, thickets that close in away from the trail, boulders, an old camp.

import { createRng } from "../rng.ts";
import type { MapDoc } from "../types.ts";
import { N8, T, at, blankMap, distances, fbm, fillDetail, inB, makeNoise, obj, set, type GenOptions } from "./common.ts";
import { clampInt } from "./dungeon.ts";

export function generateWilds(o: GenOptions): MapDoc {
  const w = clampInt(o.width, 24, 160, 48), h = clampInt(o.height, 18, 120, 34);
  const rng = createRng(`wilds/${o.seed}`), bend = makeNoise(`${o.seed}/bend`), wood = makeNoise(`${o.seed}/wood`);
  const m = blankMap("wilds", o, w, h, T.grass!);
  m.name ||= rng.pick(["The Old Road", "Wolf Hollow", "The King's Mile", "Thornwood Lane", "The Drovers' Way"]);
  const GRASS = T.grass!, ROAD = T.road!, WATER = T.water!, DEEP = T["deep-water"]!;
  const clampY = (y: number) => Math.max(4, Math.min(h - 6, Math.round(y)));

  // the trail, two cells wide, wandering around the middle
  const trail = Array.from({ length: w }, (_, x) => clampY(h / 2 + (fbm(bend, x / 13, 3.5, 3) - 0.5) * h * 1.1));
  for (let x = 1; x < w; x++) trail[x] = Math.max(trail[x - 1]! - 1, Math.min(trail[x - 1]! + 1, trail[x]!));
  // a stream across it, shallow where they meet
  const sx = Math.round(w * (rng.chance(0.5) ? 0.3 : 0.7)), stream = Array.from({ length: h }, (_, y) => Math.round(sx + (fbm(bend, 40.5, y / 9, 3) - 0.5) * w * 0.28));
  for (let y = 0; y < h; y++) {
    if (y) stream[y] = Math.max(stream[y - 1]! - 1, Math.min(stream[y - 1]! + 1, stream[y]!));
    for (let dx = -1; dx <= 1; dx++) set(m, stream[y]! + dx, y, WATER);
  }
  const ford = Math.max(3, Math.min(w - 4, stream.find((x, y) => inB(m, x, y) && Math.abs(trail[Math.max(0, Math.min(w - 1, x))]! - y) <= 1) ?? sx));
  for (let y = 0; y < h; y++) if (Math.abs(y - trail[ford]!) > 3) set(m, stream[y]!, y, DEEP);
  // a side path from the crossroads, up or down, on the far side of the stream
  const cross = Math.round(w * (sx < w / 2 ? 0.6 : 0.4)), up = trail[cross]! > h / 2;
  let px = cross;
  for (let y = trail[cross]!; up ? y >= 0 : y < h; y += up ? -1 : 1) {
    if (rng.chance(0.35)) px = Math.max(2, Math.min(w - 4, px + rng.int(-1, 1)));
    for (const x of [px, px + 1]) if (at(m, x, y) === GRASS) set(m, x, y, ROAD);
  }
  for (let x = 0; x < w; x++) for (const y of [trail[x]!, trail[x]! + 1]) set(m, x, y, at(m, x, y) === GRASS || at(m, x, y) === ROAD ? ROAD : WATER);

  // a clearing with an old camp, well off the trail
  const away = (x: number, y: number) => { let d = 99; for (let i = Math.max(0, x - 8); i <= Math.min(w - 1, x + 8); i++) d = Math.min(d, Math.max(Math.abs(i - x), Math.abs(trail[i]! - y))); return d; };
  let camp = { x: Math.round(w * 0.82), y: up ? h - 5 : 4 };
  for (let i = 0; i < 200; i++) { const c = { x: rng.int(4, w - 5), y: rng.int(4, h - 5) }, d = away(c.x, c.y); if (d >= 5 && d <= 9 && N8.every(([a, b]) => at(m, c.x + a * 2, c.y + b * 2) === GRASS)) { camp = c; break; } }
  const clear = (x: number, y: number) => Math.hypot(x - camp.x, y - camp.y) < 3.2;

  // thickets: thin beside the trail, dense further off
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (at(m, x, y) !== GRASS || clear(x, y)) continue;
    const d = away(x, y), n = fbm(wood, x / 5.5, y / 5.5, 4);
    if (d >= 2 && n > 0.62 - Math.min(0.2, d * 0.022)) set(m, x, y, T.forest!);
    else if (n < 0.3) set(m, x, y, T.hills!);
  }
  // boulders to stand behind
  for (let i = 0; i < Math.round((w * h) / 130); i++) {
    const x = rng.int(1, w - 3), y = rng.int(1, h - 3);
    if (away(x, y) < 2 || clear(x, y) || at(m, x, y) === DEEP || at(m, x, y) === WATER) continue;
    set(m, x, y, T.rock!);
    if (rng.chance(0.4) && at(m, x + 1, y) !== ROAD && at(m, x + 1, y) !== WATER) set(m, x + 1, y, T.rock!);
  }

  const name = (x: number, y: number, n: string) => m.objects.push(obj("feature", x, y, {}, { name: n }));
  name(2, trail[2]!, "Start of the trail");
  name(cross, trail[cross]!, "Crossroads");
  name(ford, trail[ford]!, "Ford");
  name(w - 3, trail[w - 3]!, "End of the trail");
  m.objects.push(obj("light", camp.x, camp.y, { radius: 5, color: "#ffb45a" }, { name: "Old camp" }));
  // something left behind where nobody passes by
  const open = (c: number) => !m.terrain.find((t) => t.code === c)?.blocksMove, dist = distances(m, trail[2]! * w + 2, open);
  const spots = m.cells.map((_, i) => i).filter((i) => dist[i]! > 8 && at(m, i % w, Math.floor(i / w)) === T.forest && away(i % w, Math.floor(i / w)) >= 5);
  if (spots.length) { const c = rng.pick(spots); m.objects.push(obj("chest", c % w, Math.floor(c / w), { lootTable: "chest-common", seed: `${o.seed}/chest/1`, opened: false, locked: false, trapped: rng.chance(0.15), lockDc: 12 }, { name: "Satchel in the roots" })); }
  fillDetail(m, rng.fork("detail"));
  return m;
}
