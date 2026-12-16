// Wargame tables: one cell is one inch. The ground is open, with area terrain
// (ruins, woods, craters, hills) scattered with rough point symmetry so neither
// side gets a better half, objectives on the centre line and both diagonals,
// and two deployment zones.

import { createRng } from "../rng.ts";
import type { MapDoc } from "../types.ts";
import { T, at, blankMap, fillDetail, obj, set, type GenOptions } from "./common.ts";
import { clampInt } from "./dungeon.ts";

export function generateBattlefield(o: GenOptions): MapDoc {
  const w = clampInt(o.width, 22, 120, 60);
  const h = clampInt(o.height, 22, 90, 44);
  const theme = (o.theme as string) || "grimdark";
  const rng = createRng(`battlefield/${o.seed}`);
  const ground = theme === "grimdark" ? T.wasteland! : T.grass!;
  const m = blankMap("battlefield", o, w, h, ground);
  m.name ||= "Battlefield";
  m.cellPx = 20;

  const pieces = clampInt(o.terrainPieces, 2, 24, 10);
  const kinds = theme === "grimdark"
    ? [{ t: T.rubble!, n: "Ruins", wt: 4 }, { t: T.crater!, n: "Crater field", wt: 2 }, { t: T.forest!, n: "Petrified woods", wt: 1 }, { t: T.hills!, n: "Rise", wt: 1 }]
    : [{ t: T.forest!, n: "Woods", wt: 3 }, { t: T.hills!, n: "Hill", wt: 2 }, { t: T.rubble!, n: "Ruined farmhouse", wt: 2 }, { t: T.water!, n: "Pond", wt: 1 }];
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const free = (x: number, y: number, pw: number, ph: number) =>
    placed.every((p) => x + pw + 2 < p.x || p.x + p.w + 2 < x || y + ph + 2 < p.y || p.y + p.h + 2 < y);
  for (let i = 0, t = 0; i < Math.ceil(pieces / 2) && t < 500; t++) {
    const k = rng.weighted(kinds, (k) => k.wt);
    const pw = rng.int(5, 10), ph = rng.int(4, 8);
    const x = rng.int(1, w - pw - 1), y = rng.int(1, Math.floor(h / 2) - 1);
    const mx = w - x - pw, my = h - y - ph; // mirror through the centre
    if (!free(x, y, pw, ph) || !free(mx, my, pw, ph)) continue;
    for (const [px, py, mirror] of [[x, y, false], [mx, my, true]] as const) {
      blob(m, px, py, pw, ph, k.t, rng, mirror);
      placed.push({ x: px, y: py, w: pw, h: ph });
      m.objects.push(obj("feature", px + Math.floor(pw / 2), py + Math.floor(ph / 2), { area: true }, { name: k.n }));
    }
    i++;
  }
  // objectives
  const objs: [number, number][] = [
    [Math.floor(w / 2), Math.floor(h / 2)],
    [Math.floor(w / 4), Math.floor(h / 2)], [w - 1 - Math.floor(w / 4), Math.floor(h / 2)],
    [Math.floor(w / 2), Math.floor(h / 4)], [Math.floor(w / 2), h - 1 - Math.floor(h / 4)],
  ];
  objs.forEach(([x, y], i) => m.objects.push(obj("objective", x, y, { number: i + 1, radius: 3 }, { name: `Objective ${i + 1}` })));
  // deployment zones
  const depth = Math.max(6, Math.floor(h / 4));
  m.rooms.push({ x: 0, y: 0, w, h: depth, name: "Deployment: Attacker", kind: "deployment" });
  m.rooms.push({ x: 0, y: h - depth, w, h: depth, name: "Deployment: Defender", kind: "deployment" });
  m.notes = `One cell is one inch. Table ${w}" × ${h}". Area terrain gives cover as its terrain type says.`;
  fillDetail(m, rng.fork("detail"));
  return m;
}

function blob(m: MapDoc, x: number, y: number, w: number, h: number, code: number, rng: ReturnType<typeof createRng>, mirror: boolean): void {
  const cx = x + w / 2, cy = y + h / 2;
  const cells: [number, number][] = [];
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
    const dx = (xx + 0.5 - cx) / (w / 2), dy = (yy + 0.5 - cy) / (h / 2);
    if (dx * dx + dy * dy <= 1.05) cells.push([xx, yy]);
  }
  // irregular edge: drop some outer cells
  const r2 = createRng(`${rng.seed}/${mirror ? w * 1000 + h : x * 1000 + y}`);
  for (const [xx, yy] of cells) {
    const dx = (xx + 0.5 - cx) / (w / 2), dy = (yy + 0.5 - cy) / (h / 2);
    if (dx * dx + dy * dy > 0.6 && r2.chance(0.3)) continue;
    set(m, xx, yy, code);
  }
  // ruins get a few wall sections that block sight
  if (code === T.rubble) {
    const wx = x + 1, wy = y + 1;
    for (let i = 0; i < Math.max(2, w - 3); i++) if (at(m, wx + i, wy) === code) set(m, wx + i, wy, T.wall!);
    for (let i = 0; i < Math.max(2, h - 3); i++) if (at(m, wx, wy + i) === code) set(m, wx, wy + i, T.wall!);
  }
}
