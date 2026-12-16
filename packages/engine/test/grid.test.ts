// Cells on a map: hexagons (the default) and squares.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAP_KINDS, around, cellAt, cellsApart, centre, clearLine, closest, corners, extent, footprint, generateMap, middle, moveField, pushed, sides, visibleCells, within, type Grid, type MapDoc } from "../src/index.ts";

const GRIDS: Grid[] = ["hex", "square"];
const field = (grid: Grid, walls: [number, number][] = []): MapDoc => { const m = generateMap("blank", { seed: "x", width: 21, height: 21, grid, fill: "floor" }), wall = m.terrain.find((t) => t.key === "wall")!.code; for (const [x, y] of walls) m.cells[y * 21 + x] = wall; return m; };

test("new maps have hexagons unless something else is asked for", () => {
  for (const k of MAP_KINDS) { assert.equal(generateMap(k.kind, { seed: "a" }).grid, "hex", k.kind); assert.equal(generateMap(k.kind, { seed: "a", grid: "square" }).grid, "square"); }
  // the grid doesn't change what is drawn from a seed
  assert.deepEqual(generateMap("dungeon", { seed: "a" }).cells, generateMap("dungeon", { seed: "a", grid: "square" }).cells);
});

test("cells, points and neighbours agree", () => {
  for (const g of GRIDS) {
    const c = corners(g);
    for (let y = -2; y < 8; y++) for (let x = -2; x < 8; x++) {
      const m = centre(g, { x, y });
      assert.deepEqual(cellAt(g, m.x, m.y), { x, y });
      sides(g, x, y).forEach((n, k) => { // the cell across a side is as far again as the side
        const o = centre(g, n), a = c[k]!, b = c[(k + 1) % c.length]!;
        assert.ok(Math.hypot(m.x + a.x + b.x - o.x, m.y + a.y + b.y - o.y) < 1e-9);
      });
      for (const n of around(g, x, y)) { assert.equal(cellsApart(g, { x, y }, n), 1); assert.ok(around(g, n.x, n.y).some((k) => k.x === x && k.y === y)); }
    }
    const map = field(g), at = { x: 9, y: 10 }, f = moveField(map, at, 99);
    for (const [k, d] of f.cost) assert.equal(cellsApart(g, at, { x: k % 21, y: Math.floor(k / 21) }), d, "as far as it is to walk");
    assert.equal(f.cost.size, 21 * 21);
    const e = extent(map);
    for (let y = 0; y < 21; y++) for (const x of [0, 20]) for (const p of c) { const m = centre(g, { x, y }); assert.ok(m.x + p.x > -1e-9 && m.y + p.y > -1e-9 && m.x + p.x < e.w + 1e-9 && m.y + p.y < e.h + 1e-9); }
  }
  assert.equal(within(field("hex"), { x: 10, y: 10 }, 2).length, 19);
  assert.equal(within(field("square"), { x: 10, y: 10 }, 2).length, 25);
});

test("big creatures cover several cells, and reach from all of them", () => {
  for (const y of [8, 9]) assert.deepEqual([1, 2, 3, 4].map((size) => footprint("hex", { x: 8, y, size }).length), [1, 3, 7, 12]);
  assert.deepEqual([1, 2, 3].map((size) => footprint("square", { x: 8, y: 8, size }).length), [1, 4, 9]);
  assert.equal(cellsApart("hex", { x: 8, y: 8, size: 3 }, { x: 11, y: 8 }), 2);
  assert.ok(footprint("hex", { x: 8, y: 8, size: 2 }).every((c) => { const a = centre("hex", c), b = middle("hex", { x: 8, y: 8, size: 2 }); return Math.hypot(a.x - b.x, a.y - b.y) < 0.6; }));
});

test("walls block sight and movement on hexagons, seen from either end", () => {
  const m = field("hex", Array.from({ length: 20 }, (_, y) => [10, y] as [number, number])); // a wall with a way round at the bottom
  assert.equal(clearLine(m, { x: 8, y: 5 }, { x: 12, y: 5 }), false);
  assert.equal(clearLine(m, { x: 8, y: 5 }, { x: 8, y: 12 }), true);
  assert.ok(moveField(m, { x: 9, y: 2 }, 99).cost.get(2 * 21 + 11)! > 30, "the long way round");
  assert.ok(!visibleCells(m, 8, 5, 8).some((c) => c % 21 > 10 && Math.floor(c / 21) < 12));
  const r = field("hex", [[7, 7], [12, 9], [10, 12], [13, 13], [6, 14]]);
  for (let a = 0; a < 441; a += 7) for (let b = 0; b < 441; b += 11) { const p = { x: a % 21, y: Math.floor(a / 21) }, q = { x: b % 21, y: Math.floor(b / 21) }; assert.equal(clearLine(r, p, q), clearLine(r, q, p)); }
});

test("a shove goes straight away, and the closest free cell is found", () => {
  for (const g of GRIDS) for (const to of around(g, 10, 10)) {
    let now = { ...to };
    for (let i = 0; i < 3; i++) now = pushed(g, { x: 10, y: 10 }, to, now);
    assert.equal(cellsApart(g, { x: 10, y: 10 }, now), 4);
    const a = centre(g, { x: 10, y: 10 }), b = centre(g, to), c = centre(g, now);
    assert.ok(Math.hypot(c.x - (a.x + (b.x - a.x) * 4), c.y - (a.y + (b.y - a.y) * 4)) < 1e-9, "in a straight line");
  }
  assert.deepEqual(closest(field("hex"), { x: 4, y: 4 }, (x, y) => y === 7 && x > 3), { x: 4, y: 7 });
});
