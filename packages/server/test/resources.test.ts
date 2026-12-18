// One graphics card, and more than one program that borrows it under our name:
// the app itself, and a campaign being built beside it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { sameMachine, type Forge } from "../src/adapters/forge.ts";
import type { Parley } from "../src/adapters/parley.ts";
import { loadConfig } from "../src/config.ts";
import { Resources } from "../src/resources.ts";

function setup(only: "" | "play", shared: { llm?: boolean; voice?: boolean } = {}) {
  const base = loadConfig(), cfg = { ...base, only, parley: { ...base.parley, enabled: true }, swap: { ...base.swap, voiceStop: [], voiceStart: [], pollSec: 0.02 } } as typeof base;
  const it = { held: true, by: cfg.parley.clientName, holds: 0, releases: 0, stopped: 0, voiceHolds: 0, voiceReleases: 0 };
  const parley = {
    cfg: cfg.parley,
    status: async () => ({ up: true, model: { current: "m", status: "loaded", progress: null }, hold: { held: it.held, by: it.held ? it.by : null, reason: null }, voice: { up: true } }),
    gpuHold: async () => { it.holds++; it.held = true; return { held: true, unloaded: null }; }, gpuRelease: async () => { it.releases++; it.held = false; return { held: false, reloading: null }; },
    voiceHold: async () => { it.voiceHolds++; }, voiceRelease: async () => { it.voiceReleases++; },
  } as unknown as Parley;
  const forge = { mock: false, sharesGpuWith: async (url: string) => (url === cfg.parley.llmUrl ? shared.llm : shared.voice) ?? true, health: async () => ({ up: false }), problem: () => null, missing: async () => null, start: async () => undefined, stop: async () => { it.stopped++; } } as unknown as Forge;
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

test("ComfyUI and Parley on different machines don't wait on each other", async (t) => {
  const { it, res } = setup("play", { llm: false, voice: false });
  it.held = false;
  await res.init();
  const timers = t.mock.method(globalThis, "setInterval");
  await res.switchTo("forge", "a hero's new look");
  assert.deepEqual([res.state.mode, res.state.error, it.holds, it.voiceHolds], ["forge", null, 0, 0]);
  assert.equal(timers.mock.calls.length, 0, "no hold to renew");
  timers.mock.restore();
  await res.switchTo("table", "done");
  assert.deepEqual([res.state.mode, it.releases, it.voiceReleases], ["table", 0, 0], "nothing to wake");
  res.stop();
});

test("only what is on ComfyUI's machine makes room, and gets it back", async () => {
  for (const [shared, want] of [[{}, [1, 1, 1, 1]], [{ voice: false }, [1, 0, 1, 0]], [{ llm: false }, [0, 1, 0, 1]]] as const) {
    const { it, res } = setup("play", shared);
    it.held = false;
    await res.init();
    await res.switchTo("forge", "a hero's new look");
    await res.switchTo("table", "done");
    assert.deepEqual([it.holds, it.voiceHolds, it.releases, it.voiceReleases], want, JSON.stringify(shared));
    res.stop();
  }
});

test("machines are told apart", async () => {
  const here = ["http://localhost:8188", "http://127.0.0.1:8770", "http://[::1]:8188", "http://host.docker.internal:8771/v1"];
  for (const a of here) for (const b of here) assert.equal(await sameMachine(a, b, ""), true, `${a} ${b}`);
  assert.equal(await sameMachine("http://192.0.2.7:8188", "http://127.0.0.1:8770", ""), false, "ComfyUI elsewhere, Parley here");
  assert.equal(await sameMachine("http://127.0.0.1:8188", "http://192.0.2.7:8770", ""), false, "ComfyUI here, Parley elsewhere");
  assert.equal(await sameMachine("http://192.0.2.7:8188", "http://192.0.2.7:8770", ""), true, "both on another machine");
  assert.equal(await sameMachine("http://192.0.2.7:8188", "http://192.0.2.8:8770", ""), false, "on two other machines");
  assert.equal(await sameMachine("http://127.0.0.1:8188", "http://192.0.2.7:8770", "10.0.0.1, 192.0.2.7"), true, "the host's address, given to a container");
  assert.equal(await sameMachine("not a url", "http://192.0.2.7:8770", ""), true, "not knowing counts as shared");
});

test("a storyteller that won't load again doesn't keep the forge lit, and another Parley can be connected", async () => {
  const { it, res } = setup("play");
  it.held = false;
  await res.init();
  await res.switchTo("forge", "a hero's new look");
  assert.deepEqual(res.state.resting, { llm: true, voice: true });
  (res as unknown as { parley: Parley }).parley.gpuRelease = async () => { it.releases++; return { held: false, reloading: "m" }; };
  (res as unknown as { parley: Parley }).parley.status = async () => ({ up: true, model: { current: "m", status: "failed", progress: null }, hold: { held: false, by: null, reason: null }, voice: { up: true } }) as never;
  await res.switchTo("table", "done");
  assert.match(res.state.error ?? "", /failed to load/);
  assert.deepEqual([res.state.mode, res.state.resting], ["table", { llm: false, voice: false }]);
  // and lit again, then let go of for another Parley
  await res.switchTo("forge", "again");
  const before = it.releases;
  await res.letGo(false);
  assert.deepEqual([res.state.mode, res.state.resting, res.state.error, it.releases - before], ["table", { llm: false, voice: false }, null, 1]);
  res.stop();
});
