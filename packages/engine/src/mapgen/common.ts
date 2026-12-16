// Terrain palette, grid helpers and noise shared by the map generators.

import { createRng, type Rng } from "../rng.ts";
import type { MapDoc, MapObject, TerrainDef } from "../types.ts";

/** The built-in terrains. Codes are stable: maps store codes, not keys. */
export const TERRAIN: TerrainDef[] = [
  { code: 0, key: "void", name: "Unknown", color: "#0b0b10", look: "void", blocksMove: true, blocksSight: true },
  { code: 1, key: "floor", name: "Stone floor", color: "#8a8478", look: "floor", texturePrompt: "worn grey dungeon flagstones with thin dark mortar lines and scattered grit" },
  { code: 2, key: "wall", name: "Stone wall", color: "#3a3631", look: "wall", blocksMove: true, blocksSight: true, cover: "heavy", texturePrompt: "rough hewn dark grey stone blocks of a dungeon wall, chisel marks" },
  { code: 3, key: "corridor", name: "Corridor", color: "#7a7468", look: "floor", texturePrompt: "dusty packed stone corridor floor with cracks and pebbles" },
  { code: 4, key: "water", name: "Shallow water", color: "#3f7fa0", look: "liquid", texturePrompt: "clear shallow water over smooth pebbles, gentle ripples" },
  { code: 5, key: "deep-water", name: "Deep water", color: "#1f4a73", look: "liquid", blocksMove: true, texturePrompt: "deep dark blue water surface with small waves" },
  { code: 6, key: "grass", name: "Grass", color: "#5f8a3a", look: "natural", texturePrompt: "short meadow grass with clover and tiny wildflowers" },
  { code: 7, key: "forest", name: "Forest", color: "#2f5a2a", look: "natural", blocksSight: true, cover: "light", texturePrompt: "dense forest canopy seen from above, leafy treetops" },
  { code: 8, key: "sand", name: "Sand", color: "#cdb57a", look: "natural", texturePrompt: "fine rippled desert sand" },
  { code: 9, key: "hills", name: "Hills", color: "#7d8a4a", look: "natural", cover: "light", texturePrompt: "grassy rolling hill ground with rocks and heather" },
  { code: 10, key: "mountain", name: "Mountain", color: "#6e6a66", look: "wall", blocksMove: true, blocksSight: true, texturePrompt: "grey mountain rock and scree with patches of snow" },
  { code: 11, key: "snow", name: "Snow", color: "#e4ebf0", look: "natural", texturePrompt: "fresh powder snow with soft wind ripples" },
  { code: 12, key: "road", name: "Road", color: "#9b8461", look: "floor", texturePrompt: "packed dirt road with wheel ruts and small stones" },
  { code: 13, key: "cave-floor", name: "Cave floor", color: "#6b5f52", look: "floor", texturePrompt: "uneven brown cave floor of damp rock and gravel" },
  { code: 14, key: "rock", name: "Cave rock", color: "#2e2823", look: "wall", blocksMove: true, blocksSight: true, cover: "heavy", texturePrompt: "dark wet cave rock with mineral streaks" },
  { code: 15, key: "lava", name: "Lava", color: "#d2501e", look: "liquid", blocksMove: true, texturePrompt: "glowing molten lava with dark cooling crust" },
  { code: 16, key: "building", name: "Building", color: "#7b4a35", look: "wall", blocksMove: true, blocksSight: true, cover: "heavy", texturePrompt: "weathered wooden roof shingles seen from above" },
  { code: 17, key: "plaza", name: "Cobblestones", color: "#9a948a", look: "floor", texturePrompt: "rounded grey cobblestones of a town square" },
  { code: 18, key: "rubble", name: "Ruins", color: "#77706a", look: "natural", cover: "heavy", texturePrompt: "broken concrete and stone rubble with twisted debris" },
  { code: 19, key: "crater", name: "Crater", color: "#4e463e", look: "natural", cover: "light", texturePrompt: "scorched cratered earth with ash and blast marks" },
  { code: 20, key: "swamp", name: "Swamp", color: "#4a5a3a", look: "natural", cover: "light", texturePrompt: "murky swamp mud with reeds and green algae" },
  { code: 21, key: "wood-floor", name: "Wooden floor", color: "#8a5f3a", look: "floor", texturePrompt: "old wooden floor planks, warm brown, nail heads" },
  { code: 22, key: "farmland", name: "Farmland", color: "#8f8a3c", look: "natural", texturePrompt: "ploughed farm field furrows with young green crops" },
  { code: 23, key: "wasteland", name: "Ash waste", color: "#6a625a", look: "natural", texturePrompt: "grey ash wasteland dust with cracked dry earth" },
];

export const T = Object.fromEntries(TERRAIN.map((t) => [t.key, t.code])) as Record<string, number>;

export function terrainByKey(key: string): TerrainDef | undefined {
  return TERRAIN.find((t) => t.key === key);
}

export interface GenOptions {
  seed: string;
  width?: number;
  height?: number;
  name?: string;
  worldId?: string;
  /** Hexagons, unless something else is asked for. */
  grid?: MapDoc["grid"];
  /** Free generator-specific options. */
  [k: string]: unknown;
}

export function blankMap(kind: MapDoc["kind"], o: GenOptions, w: number, h: number, fill: number): MapDoc {
  return {
    id: "",
    worldId: o.worldId ?? "",
    name: o.name ?? "",
    kind,
    seed: o.seed,
    width: w,
    height: h,
    cellPx: 48,
    grid: o.grid ?? "hex",
    terrain: TERRAIN.map((t) => ({ ...t })),
    cells: new Array(w * h).fill(fill),
    detail: new Array(w * h).fill(0),
    rooms: [],
    objects: [],
    tokens: [],
    fog: { enabled: false, revealed: new Array(w * h).fill(0) },
    notes: "",
    params: { ...o },
    updated: Date.now(),
  };
}

export const inB = (m: { width: number; height: number }, x: number, y: number) => x >= 0 && y >= 0 && x < m.width && y < m.height;
export const at = (m: MapDoc, x: number, y: number) => (inB(m, x, y) ? m.cells[y * m.width + x]! : 0);
export const set = (m: MapDoc, x: number, y: number, code: number) => { if (inB(m, x, y)) m.cells[y * m.width + x] = code; };

export const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
export const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

let objSeq = 0;
export function obj(type: MapObject["type"], x: number, y: number, props: Record<string, unknown> = {}, extra: Partial<MapObject> = {}): MapObject {
  objSeq = (objSeq + 1) % 1e9;
  return { id: `o${Date.now().toString(36)}${objSeq.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, type, x, y, props, ...extra };
}

/** Fills per-cell detail with seeded noise, used by the renderer for variety. */
export function fillDetail(m: MapDoc, rng: Rng): void {
  m.detail = m.cells.map(() => rng.int(0, 255));
}

// ------------------------------------------------------------------ noise

/** Seeded 2D value noise with quintic fade, in [0,1]. */
export function makeNoise(seed: string): (x: number, y: number) => number {
  const rng = createRng(`noise/${seed}`);
  const perm = rng.shuffle([...Array(256).keys()]);
  const vals = Array.from({ length: 256 }, () => rng.next());
  const h = (x: number, y: number) => vals[perm[(perm[x & 255]! + y) & 255]!]!;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = fade(xf), v = fade(yf);
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

/** Fractal noise: several octaves of value noise. */
export function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves = 5, lacunarity = 2, gain = 0.5): number {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/** Connected regions of cells passing a test, largest first. */
export function regions(m: MapDoc, pass: (code: number) => boolean): number[][] {
  const seen = new Uint8Array(m.width * m.height);
  const out: number[][] = [];
  for (let i = 0; i < m.cells.length; i++) {
    if (seen[i] || !pass(m.cells[i]!)) continue;
    const region: number[] = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      region.push(c);
      const x = c % m.width, y = Math.floor(c / m.width);
      for (const [dx, dy] of N4) {
        const nx = x + dx, ny = y + dy;
        if (!inB(m, nx, ny)) continue;
        const ni = ny * m.width + nx;
        if (!seen[ni] && pass(m.cells[ni]!)) { seen[ni] = 1; stack.push(ni); }
      }
    }
    out.push(region);
  }
  return out.sort((a, b) => b.length - a.length);
}

/** Breadth-first distances over passable cells from a start cell. */
export function distances(m: MapDoc, start: number, pass: (code: number) => boolean): Int32Array {
  const dist = new Int32Array(m.width * m.height).fill(-1);
  dist[start] = 0;
  const q = [start];
  for (let h = 0; h < q.length; h++) {
    const c = q[h]!;
    const x = c % m.width, y = Math.floor(c / m.width);
    for (const [dx, dy] of N4) {
      const nx = x + dx, ny = y + dy;
      if (!inB(m, nx, ny)) continue;
      const ni = ny * m.width + nx;
      if (dist[ni] === -1 && pass(m.cells[ni]!)) { dist[ni] = dist[c]! + 1; q.push(ni); }
    }
  }
  return dist;
}

// ------------------------------------------------------------------ names

const ROOM_NAMES: Record<string, string[]> = {
  entrance: ["Entry Hall", "Collapsed Gate", "Antechamber", "Threshold"],
  boss: ["Throne Room", "Inner Sanctum", "Ritual Chamber", "The Deep Vault", "Heart of the Warren"],
  treasure: ["Treasury", "Forgotten Storeroom", "Reliquary", "Hidden Cache"],
  common: ["Guard Room", "Barracks", "Larder", "Crypt", "Shrine", "Library", "Well Room", "Kennels", "Armoury", "Cells", "Workshop", "Ossuary", "Mushroom Grotto", "Flooded Chamber", "Gallery of Statues"],
};

export function roomName(kind: string, rng: Rng, used: Set<string>): string {
  const pool = (ROOM_NAMES[kind] ?? ROOM_NAMES.common!).filter((n) => !used.has(n));
  const name = pool.length ? rng.pick(pool) : `${rng.pick(ROOM_NAMES.common!)} ${used.size + 1}`;
  used.add(name);
  return name;
}

const PLACE_A = ["Ash", "Bram", "Cold", "Dun", "East", "Fen", "Gold", "Hollow", "Iron", "Kings", "Long", "Mill", "North", "Oak", "Raven", "Salt", "Stone", "Thorn", "West", "Wolf", "Black", "Elder", "High", "Low", "Red"];
const PLACE_B = ["brook", "bury", "dale", "ford", "gate", "haven", "holm", "march", "mere", "moor", "port", "reach", "stead", "ton", "vale", "watch", "wick", "wood", "fell", "hollow"];

export function placeName(rng: Rng): string {
  return rng.pick(PLACE_A) + rng.pick(PLACE_B);
}
