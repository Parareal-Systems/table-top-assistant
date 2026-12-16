// Towns: two crossing main streets, a plaza where they meet, blocks of
// buildings along every street, alleys between them, and named landmarks.

import { createRng } from "../rng.ts";
import type { MapDoc } from "../types.ts";
import { T, at, blankMap, fillDetail, obj, placeName, set, type GenOptions } from "./common.ts";
import { clampInt } from "./dungeon.ts";

const LANDMARKS = ["The Gilded Tankard (tavern)", "Temple of the Dawn", "Smithy", "Market Hall", "Guard House", "Apothecary", "Stables", "Moneylender", "Tailor", "Chandler", "Bathhouse", "Scribe's Office", "General Store", "Mill"];

export function generateTown(o: GenOptions): MapDoc {
  const w = clampInt(o.width, 32, 160, 64);
  const h = clampInt(o.height, 32, 160, 64);
  const rng = createRng(`town/${o.seed}`);
  const m = blankMap("town", o, w, h, T.grass!);
  m.name ||= placeName(rng);
  const walled = o.walled !== false;

  const cx = Math.floor(w / 2) + rng.int(-4, 4), cy = Math.floor(h / 2) + rng.int(-4, 4);
  // streets: a few horizontal and vertical lines, with jitter
  const hStreets = [cy, ...Array.from({ length: rng.int(1, 2) }, () => rng.int(8, h - 9))];
  const vStreets = [cx, ...Array.from({ length: rng.int(1, 2) }, () => rng.int(8, w - 9))];
  for (const y of hStreets) for (let x = 2; x < w - 2; x++) { set(m, x, y, T.road!); if (y === cy) set(m, x, y + 1, T.road!); }
  for (const x of vStreets) for (let y = 2; y < h - 2; y++) { set(m, x, y, T.road!); if (x === cx) set(m, x + 1, y, T.road!); }
  // plaza
  for (let y = cy - 4; y <= cy + 5; y++) for (let x = cx - 5; x <= cx + 6; x++) set(m, x, y, T.plaza!);
  m.objects.push(obj("feature", cx, cy, {}, { name: rng.pick(["Old Well", "Market Cross", "Statue of the Founder", "Town Fountain"]) }));

  // buildings: small rectangles near roads, not on roads
  const br = rng.fork("buildings");
  const nearRoad = (x: number, y: number, r: number) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const c = at(m, x + dx, y + dy);
      if (c === T.road || c === T.plaza) return true;
    }
    return false;
  };
  const buildings: { x: number; y: number; w: number; h: number }[] = [];
  for (let t = 0; t < 1400; t++) {
    const bw = br.int(3, 6), bh = br.int(3, 5);
    const x = br.int(4, w - bw - 4), y = br.int(4, h - bh - 4);
    let ok = true;
    for (let yy = y - 1; yy <= y + bh && ok; yy++) for (let xx = x - 1; xx <= x + bw && ok; xx++) {
      if (at(m, xx, yy) !== T.grass) ok = false;
    }
    if (!ok || !nearRoad(x + Math.floor(bw / 2), y + Math.floor(bh / 2), 4)) continue;
    for (let yy = y; yy < y + bh; yy++) for (let xx = x; xx < x + bw; xx++) set(m, xx, yy, T.building!);
    buildings.push({ x, y, w: bw, h: bh });
  }
  // landmarks: the buildings nearest the plaza get names
  buildings.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
  const names = br.shuffle([...LANDMARKS]);
  buildings.slice(0, Math.min(names.length, 8)).forEach((b, i) => {
    m.objects.push(obj("feature", b.x + Math.floor(b.w / 2), b.y + Math.floor(b.h / 2), { building: true }, { name: names[i] }));
    m.rooms.push({ x: b.x, y: b.y, w: b.w, h: b.h, name: names[i], kind: "building" });
  });
  // gardens and fields around the edge
  const fr = rng.fork("fields");
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (at(m, x, y) !== T.grass) continue;
    const edge = Math.min(x, y, w - 1 - x, h - 1 - y);
    if (edge < 6 && fr.chance(0.5)) set(m, x, y, T.farmland!);
    else if (fr.chance(0.02)) set(m, x, y, T.forest!);
  }
  if (walled) {
    for (let x = 3; x < w - 3; x++) for (const y of [3, h - 4]) if (at(m, x, y) !== T.road) set(m, x, y, T.wall!);
    for (let y = 3; y < h - 3; y++) for (const x of [3, w - 4]) if (at(m, x, y) !== T.road) set(m, x, y, T.wall!);
    for (const y of hStreets) { m.objects.push(obj("door", 3, y, { open: true, gate: true }, { name: "West gate" })); m.objects.push(obj("door", w - 4, y, { open: true, gate: true }, { name: "East gate" })); break; }
  }
  // a stream through one side
  if (rng.chance(0.6)) {
    let x = rng.int(6, w - 7);
    for (let y = 0; y < h; y++) {
      x = Math.max(1, Math.min(w - 2, x + rng.int(-1, 1)));
      for (const xx of [x, x + 1]) if (at(m, xx, y) === T.road || at(m, xx, y) === T.plaza) continue; else set(m, xx, y, T.water!);
    }
  }
  m.cellPx = 40;
  fillDetail(m, rng.fork("detail"));
  return m;
}
