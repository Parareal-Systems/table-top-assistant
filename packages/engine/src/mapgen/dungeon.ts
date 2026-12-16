// Room-and-corridor dungeons by binary space partitioning.
//
// Split the map into leaves, put one room in each leaf, then join sibling
// subtrees with L-shaped corridors so every room is reachable. Rooms then get
// roles: the entrance, the room furthest from it (the "boss" room), dead ends
// (treasure), and the rest. Chests, doors, traps and lights follow from that.

import { createRng, type Rng } from "../rng.ts";
import type { MapDoc, Room } from "../types.ts";
import { T, at, blankMap, distances, fillDetail, inB, obj, roomName, set, type GenOptions } from "./common.ts";

interface Leaf { x: number; y: number; w: number; h: number; a?: Leaf; b?: Leaf; room?: Room }

export function generateDungeon(o: GenOptions): MapDoc {
  const w = clampInt(o.width, 24, 160, 64);
  const h = clampInt(o.height, 20, 120, 48);
  const minLeaf = clampInt(o.minLeaf, 6, 30, 10);
  const rng = createRng(`dungeon/${o.seed}`);
  const m = blankMap("dungeon", o, w, h, T.wall!);
  m.name ||= "Dungeon";

  const root: Leaf = { x: 1, y: 1, w: w - 2, h: h - 2 };
  split(root, rng.fork("split"), minLeaf);
  const leaves: Leaf[] = [];
  const walk = (l: Leaf) => { if (l.a && l.b) { walk(l.a); walk(l.b); } else leaves.push(l); };
  walk(root);

  const rr = rng.fork("rooms");
  for (const l of leaves) {
    const rw = rr.int(Math.max(3, Math.floor(l.w * 0.45)), Math.max(3, l.w - 2));
    const rh = rr.int(Math.max(3, Math.floor(l.h * 0.45)), Math.max(3, l.h - 2));
    const rx = l.x + rr.int(1, Math.max(1, l.w - rw - 1));
    const ry = l.y + rr.int(1, Math.max(1, l.h - rh - 1));
    l.room = { x: rx, y: ry, w: rw, h: rh };
    for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) set(m, x, y, T.floor!);
  }

  const cr = rng.fork("corridors");
  const connect = (l: Leaf): Room | undefined => {
    if (!l.a || !l.b) return l.room;
    const ra = connect(l.a)!, rb = connect(l.b)!;
    corridor(m, center(ra), center(rb), cr);
    return cr.chance(0.5) ? ra : rb;
  };
  connect(root);
  // a few extra loops so the dungeon is not a pure tree
  const extra = rng.fork("loops");
  const rooms = leaves.map((l) => l.room!);
  for (let i = 0; i < Math.floor(rooms.length / 4); i++) {
    const a = extra.pick(rooms), b = extra.pick(rooms);
    if (a !== b) corridor(m, center(a), center(b), extra);
  }

  // roles
  const startRoom = rooms.reduce((best, r) => (r.x + r.y < best.x + best.y ? r : best), rooms[0]!);
  const c0 = center(startRoom);
  const dist = distances(m, c0[1] * w + c0[0], (c) => c !== T.wall);
  const used = new Set<string>();
  let boss = startRoom, far = -1;
  for (const r of rooms) {
    const [cx, cy] = center(r);
    const d = dist[cy * w + cx]!;
    if (d > far) { far = d; boss = r; }
  }
  for (const r of rooms) {
    const exits = countExits(m, r);
    r.kind = r === startRoom ? "entrance" : r === boss ? "boss" : exits <= 1 ? "treasure" : "common";
    r.name = roomName(r.kind, rng, used);
  }
  m.rooms = rooms;

  // doors where a corridor meets a room wall
  const dr = rng.fork("doors");
  for (const r of rooms) {
    for (let x = r.x - 1; x <= r.x + r.w; x++) for (const y of [r.y - 1, r.y + r.h]) maybeDoor(m, x, y, dr);
    for (let y = r.y; y < r.y + r.h; y++) for (const x of [r.x - 1, r.x + r.w]) maybeDoor(m, x, y, dr);
  }

  // furniture
  const fr = rng.fork("furniture");
  const free = (r: Room) => {
    for (let i = 0; i < 30; i++) {
      const x = fr.int(r.x, r.x + r.w - 1), y = fr.int(r.y, r.y + r.h - 1);
      if (!m.objects.some((ob) => ob.x === x && ob.y === y)) return [x, y] as const;
    }
    return [r.x, r.y] as const;
  };
  const [sx, sy] = free(startRoom);
  m.objects.push(obj("stairs", sx, sy, { direction: "up" }, { name: "Stairs up" }));
  const [bx, by] = free(boss);
  m.objects.push(obj("stairs", bx, by, { direction: "down" }, { name: "Stairs down" }));
  let chestNo = 0;
  for (const r of rooms) {
    const isTreasure = r.kind === "treasure" || r.kind === "boss";
    if (isTreasure || fr.chance(0.22)) {
      const [x, y] = free(r);
      chestNo++;
      m.objects.push(obj("chest", x, y, {
        lootTable: isTreasure ? "chest-rare" : "chest-common",
        seed: `${o.seed}/chest/${chestNo}`,
        opened: false,
        locked: fr.chance(isTreasure ? 0.6 : 0.25),
        trapped: fr.chance(0.15),
        lockDc: 10 + fr.int(0, 3) * 2,
      }, { name: isTreasure ? "Iron-bound chest" : "Old chest" }));
    }
    if (fr.chance(0.4)) {
      const [x, y] = free(r);
      m.objects.push(obj("light", x, y, { radius: fr.int(3, 6), color: "#ffb35c" }, { name: fr.pick(["Brazier", "Torch sconce", "Candles", "Glowing moss"]) }));
    }
  }
  // traps in corridors, hidden from players
  const tr = rng.fork("traps");
  for (let i = 0; i < Math.floor(rooms.length / 3); i++) {
    for (let tries = 0; tries < 40; tries++) {
      const x = tr.int(1, w - 2), y = tr.int(1, h - 2);
      if (at(m, x, y) === T.corridor && !m.objects.some((ob) => ob.x === x && ob.y === y)) {
        m.objects.push(obj("trap", x, y, { dc: 12 + tr.int(0, 3), damage: tr.pick(["2d6[piercing]", "1d10[bludgeoning]", "2d4[poison]", "3d6[fire]"]) }, { name: tr.pick(["Pressure plate", "Tripwire", "Pit", "Dart trap"]), hidden: true }));
        break;
      }
    }
  }
  m.fog = { enabled: true, revealed: new Array(w * h).fill(0) };
  fillDetail(m, rng.fork("detail"));
  return m;
}

function split(l: Leaf, rng: Rng, min: number): void {
  const canH = l.h >= min * 2, canV = l.w >= min * 2;
  if (!canH && !canV) return;
  // stop sometimes, for a mix of big and small rooms
  if (l.w < min * 3 && l.h < min * 3 && rng.chance(0.25)) return;
  const horizontal = canH && (!canV || (l.h > l.w ? rng.chance(0.75) : rng.chance(0.25)));
  if (horizontal) {
    const cut = rng.int(min, l.h - min);
    l.a = { x: l.x, y: l.y, w: l.w, h: cut };
    l.b = { x: l.x, y: l.y + cut, w: l.w, h: l.h - cut };
  } else {
    const cut = rng.int(min, l.w - min);
    l.a = { x: l.x, y: l.y, w: cut, h: l.h };
    l.b = { x: l.x + cut, y: l.y, w: l.w - cut, h: l.h };
  }
  split(l.a, rng, min);
  split(l.b, rng, min);
}

const center = (r: Room): [number, number] => [Math.floor(r.x + r.w / 2), Math.floor(r.y + r.h / 2)];

function corridor(m: MapDoc, [x1, y1]: [number, number], [x2, y2]: [number, number], rng: Rng): void {
  const carve = (x: number, y: number) => { if (at(m, x, y) === T.wall) set(m, x, y, T.corridor!); };
  if (rng.chance(0.5)) {
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) carve(x, y1);
    for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) carve(x2, y);
  } else {
    for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) carve(x1, y);
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) carve(x, y2);
  }
}

function countExits(m: MapDoc, r: Room): number {
  let n = 0;
  for (let x = r.x; x < r.x + r.w; x++) {
    if (at(m, x, r.y - 1) === T.corridor) n++;
    if (at(m, x, r.y + r.h) === T.corridor) n++;
  }
  for (let y = r.y; y < r.y + r.h; y++) {
    if (at(m, r.x - 1, y) === T.corridor) n++;
    if (at(m, r.x + r.w, y) === T.corridor) n++;
  }
  return n;
}

function maybeDoor(m: MapDoc, x: number, y: number, rng: Rng): void {
  if (!inB(m, x, y) || at(m, x, y) !== T.corridor) return;
  const wallsH = at(m, x - 1, y) === T.wall && at(m, x + 1, y) === T.wall;
  const wallsV = at(m, x, y - 1) === T.wall && at(m, x, y + 1) === T.wall;
  if (!(wallsH || wallsV)) return;
  if (m.objects.some((o) => o.type === "door" && Math.abs(o.x - x) + Math.abs(o.y - y) <= 1)) return;
  if (!rng.chance(0.65)) return;
  m.objects.push(obj("door", x, y, { open: false, locked: rng.chance(0.15), orientation: wallsH ? "vertical" : "horizontal" }, { name: "Door" }));
}

export function clampInt(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d;
}
