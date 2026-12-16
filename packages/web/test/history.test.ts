// Undo and redo, as the map editor uses them.

import assert from "node:assert/strict";
import { test } from "node:test";
import { back, forth, oneField, step, type Steps } from "../src/lib/history.ts";

interface Doc { name: string; cells: number[]; things: { name: string; x: number; open?: boolean }[] }
const doc: Doc = { name: "Hall", cells: [0, 0, 0], things: [{ name: "Door", x: 1 }] };
const start = (): Steps<Doc> => ({ past: [], now: doc, future: [] });

test("typing a name is one step, and a pause or another field begins a new one", () => {
  let s = start();
  ["Hal", "Ha", "H", "Cr", "Crypt"].forEach((name, i) => { s = step(s, { ...s.now, name }, 1000 + i * 300); });
  assert.equal(s.past.length, 1);
  assert.equal(back(s).now, doc);
  s = step(s, { ...s.now, name: "Crypts" }, 9000);
  assert.equal(s.past.length, 2, "after a pause");
  s = step(s, { ...s.now, things: [{ ...s.now.things[0]!, name: "Gate" }] }, 9100);
  assert.equal(s.past.length, 3, "another field");
  assert.equal(back(back(s)).now.name, "Crypt");
});

test("strokes, moves and switches are steps of their own, however quick", () => {
  let s = start();
  s = step(s, { ...s.now, cells: [1, 0, 0] }, 1, true);
  s = step(s, { ...s.now, cells: [2, 0, 0] }, 2, true);
  assert.equal(s.past.length, 2, "two dabs on the same cell");
  for (const open of [true, false]) s = step(s, { ...s.now, things: [{ ...s.now.things[0]!, open }] }, 3);
  assert.equal(s.past.length, 4);
  s = step(s, { ...s.now, things: [...s.now.things, { name: "Chest", x: 2 }] }, 4);
  assert.equal(s.past.length, 5);
  assert.equal(step(s, s.now, 5), s, "nothing changed");
});

test("redo brings back what was undone, until something else is done", () => {
  let s = start();
  for (let i = 1; i <= 3; i++) s = step(s, { ...s.now, cells: [i] }, i, true);
  s = back(back(s));
  assert.deepEqual([s.now.cells, s.future.length], [[1], 2]);
  assert.deepEqual(forth(forth(s)).now.cells, [3]);
  assert.equal(forth(forth(forth(s))).now.cells[0], 3, "there's an end to it");
  assert.equal(step(s, { ...s.now, cells: [9] }, 9, true).future.length, 0);
  assert.equal(back(start()).now, doc);
  // typing right after an undo doesn't swallow the step it went back to
  let t = step(step(start(), { ...doc, name: "A" }, 1), { ...doc, name: "A", cells: [1] }, 2, true);
  t = step(back(t), { ...doc, name: "AB" }, 3);
  assert.equal(back(t).now.name, "A");
});

test("old steps are let go of", () => {
  let s = start();
  for (let i = 1; i <= 500; i++) s = step(s, { ...s.now, cells: [i] }, i, true);
  assert.equal(s.past.length, 200);
});

test("one changed field is found wherever it is", () => {
  assert.equal(oneField(doc, { ...doc, things: [{ name: "Door", x: 4 }] }), ".things.0.x");
  assert.equal(oneField(doc, { ...doc, things: [{ name: "Gate", x: 4 }] }), null, "two at once");
  assert.equal(oneField({ a: undefined }, { a: "x" }), ".a");
});
