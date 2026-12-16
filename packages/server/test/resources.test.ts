// One graphics card, and more than one program that borrows it under our name:
// the app itself, and a campaign being built beside it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Forge } from "../src/adapters/forge.ts";
import type { Parley } from "../src/adapters/parley.ts";
import { loadConfig } from "../src/config.ts";
import { Resources } from "../src/resources.ts";

function setup(only: "" | "play") {
  const base = loadConfig(), cfg = { ...base, only, parley: { ...base.parley, enabled: true }, swap: { ...base.swap, voiceStop: [], voiceStart: [], pollSec: 0.02 } } as typeof base;
  const it = { held: true, by: cfg.parley.clientName, holds: 0, releases: 0, stopped: 0 };
  const parley = {
    cfg: cfg.parley,
    status: async () => ({ up: true, model: { current: "m", status: "loaded", progress: null }, hold: { held: it.held, by: it.held ? it.by : null, reason: null }, voice: { up: true } }),
    gpuHold: async () => { it.holds++; it.held = true; return { held: true, unloaded: null }; }, gpuRelease: async () => { it.releases++; it.held = false; return { held: false, reloading: null }; },
    voiceHold: async () => undefined, voiceRelease: async () => undefined,
  } as unknown as Parley;
  const forge = { mock: false, health: async () => ({ up: false }), problem: () => null, missing: async () => null, start: async () => undefined, stop: async () => { it.stopped++; } } as unknown as Forge;
  return { it, res: new Resources(cfg, parley, forge, {}, () => undefined) };
}
const soon = () => new Promise((r) => setTimeout(r, 120));

test("an app that starts while a campaign is being built leaves the GPU alone", async (t) => {
  for (const only of ["", "play"] as const) {
    const { it, res } = setup(only), timers = t.mock.method(globalThis, "setInterval");
    await res.init();
    assert.equal(res.state.mode, "forge", "it can see that the voices are away");
    assert.deepEqual(timers.mock.calls.map((c) => c.arguments[1]), [20], "nothing renews the hold");
    timers.mock.restore();
    await soon();
    assert.deepEqual([res.state.mode, it.holds, it.releases], ["forge", 0, 0]);
    // the build is done, or the hold has run out
    it.held = false;
    await soon();
    assert.deepEqual([res.state.mode, res.state.error, it.holds], ["table", null, 0]);
    assert.equal(it.stopped, only === "play" ? 0 : 1, "only an app with a forge puts it out");
    res.stop();
  }
});

test("a hold by somebody else isn't ours", async () => {
  const { it, res } = setup("");
  it.by = "voice training";
  await res.init();
  assert.equal(res.state.mode, "table");
  res.stop();
});

test("painting on after a restart takes the hold over", async (t) => {
  const { res } = setup("");
  await res.init();
  const timers = t.mock.method(globalThis, "setInterval");
  await res.switchTo("forge", "the next picture");
  assert.deepEqual(timers.mock.calls.map((c) => c.arguments[1]), [60_000]);
  timers.mock.restore();
  res.stop();
});
