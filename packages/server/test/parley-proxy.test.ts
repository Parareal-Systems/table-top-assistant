// A Parley behind a proxy: its voices are at /voice of its own address, and
// the port they'd have of their own answers nothing.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { Parley } from "../src/adapters/parley.ts";
import { loadConfig } from "../src/config.ts";

test("voices behind Parley's own address are found", async () => {
  const server = createServer((req, res) => {
    const send = (o: unknown) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.url === "/api/models") return send({ current: "m", status: "loaded", progress: null });
    if (req.url === "/api/gpu") return send({ held: false, by: null, reason: null });
    if (req.url === "/voice/voices") return send({ voices: ["breeze: Alex", "Claribel Dervla"] });
    res.writeHead(404); res.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const p = new Parley({ ...loadConfig().parley, enabled: true, url, voiceUrl: "http://127.0.0.1:9" });
    const s = await p.status();
    assert.deepEqual(s.voice, { up: true, breeze: true });
    assert.equal(p.cfg.voiceUrl, `${url}/voice`, "it keeps using them there");
  } finally { server.close(); }
});
