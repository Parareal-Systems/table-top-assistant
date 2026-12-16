import { cellAt, centre } from "../grid.ts";
import { createRng } from "../rng.ts";
import type { MapDoc } from "../types.ts";
import { generateBattlefield } from "./battlefield.ts";
import { generateCave } from "./cave.ts";
import { T, blankMap, type GenOptions } from "./common.ts";
import { clampInt, generateDungeon } from "./dungeon.ts";
import { generateOverland } from "./overland.ts";
import { generateTown } from "./town.ts";
import { generateWilds } from "./wilds.ts";

export * from "./common.ts";
export { generateBattlefield, generateCave, generateDungeon, generateOverland, generateTown, generateWilds };

export const MAP_KINDS: { kind: MapDoc["kind"]; name: string; blurb: string; defaults: { width: number; height: number } }[] = [
  { kind: "dungeon", name: "Dungeon", blurb: "Rooms and corridors, doors, traps and chests", defaults: { width: 64, height: 48 } },
  { kind: "cave", name: "Cavern", blurb: "Winding natural caves with underground pools", defaults: { width: 60, height: 45 } },
  { kind: "town", name: "Town", blurb: "Streets, a plaza, buildings and landmarks", defaults: { width: 64, height: 64 } },
  { kind: "wilds", name: "Woods and road", blurb: "A trail through the trees, a stream with a ford, an old camp", defaults: { width: 48, height: 34 } },
  { kind: "overland", name: "Region", blurb: "Coasts, forests, mountains, rivers, settlements and roads", defaults: { width: 96, height: 64 } },
  { kind: "battlefield", name: "Battlefield", blurb: "A wargame table in inches with area terrain and objectives", defaults: { width: 60, height: 44 } },
  { kind: "blank", name: "Blank", blurb: "An empty grid to paint by hand", defaults: { width: 40, height: 30 } },
];

export function generateMap(kind: MapDoc["kind"], o: GenOptions): MapDoc {
  switch (kind) {
    case "dungeon": return generateDungeon(o);
    case "cave": return generateCave(o);
    case "town": return generateTown(o);
    case "wilds": return generateWilds(o);
    case "overland": return generateOverland(o);
    case "battlefield": return generateBattlefield(o);
    case "blank": {
      const w = clampInt(o.width, 4, 200, 40), h = clampInt(o.height, 4, 200, 30);
      const m = blankMap("blank", o, w, h, typeof o.fill === "string" && T[o.fill] !== undefined ? T[o.fill]! : T.grass!);
      m.name ||= "Blank map";
      void createRng;
      return m;
    }
  }
}

/** Cells a token at (x, y) can see within `radius`, by casting rays and stopping
 *  at the first cell that blocks sight. Used for fog of war. */
export function visibleCells(m: MapDoc, x: number, y: number, radius: number): number[] {
  const blocks = new Set(m.terrain.filter((t) => t.blocksSight).map((t) => t.code));
  const closedDoors = new Set(m.objects.filter((o) => o.type === "door" && !o.props.open).map((o) => o.y * m.width + o.x));
  const out = new Set<number>();
  const rays = Math.max(64, Math.ceil(radius * 8));
  for (let r = 0; r < rays; r++) {
    const a = (r / rays) * Math.PI * 2;
    const dx = Math.cos(a), dy = Math.sin(a);
    const from = centre(m.grid, { x, y });
    let px = from.x, py = from.y;
    for (let s = 0; s <= radius * 2; s++) {
      const { x: cx, y: cy } = cellAt(m.grid, px, py);
      if (cx < 0 || cy < 0 || cx >= m.width || cy >= m.height) break;
      const i = cy * m.width + cx;
      out.add(i);
      if ((blocks.has(m.cells[i]!) || closedDoors.has(i)) && !(cx === x && cy === y)) break;
      px += dx * 0.5;
      py += dy * 0.5;
      if ((px - from.x) ** 2 + (py - from.y) ** 2 > radius * radius) break;
    }
  }
  return [...out];
}
