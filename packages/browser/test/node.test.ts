// What stands in for Node in a page has to do what Node does, or a bundle
// packed there wouldn't open anywhere else. (The canvas only exists in a browser.)

import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as path from "node:path";
import { test } from "node:test";
import * as zlib from "node:zlib";
import { createHash } from "../src/node/crypto.ts";
import { Store } from "../src/node/db.ts";
import * as fs from "../src/node/fs.ts";
import * as mine from "../src/node/path.ts";
import { line } from "../src/node/ws.ts";
import { crc32, deflateRawSync, inflateRawSync } from "../src/node/zlib.ts";

test("hashes and zips come out as Node makes them", () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 1000, 70_000]) {
    const b = crypto.randomBytes(n), hex = (c: { createHash: typeof createHash }) => c.createHash("sha256").update(b).digest("hex");
    assert.equal(hex({ createHash }), crypto.createHash("sha256").update(b).digest("hex"), `${n} bytes`);
    assert.equal(crc32(b), zlib.crc32(b));
    assert.deepEqual(zlib.inflateRawSync(deflateRawSync(b, { level: 9 })), b);
    assert.deepEqual(Buffer.from(inflateRawSync(zlib.deflateRawSync(b), { maxOutputLength: Math.max(1, n) })).subarray(0, n), b);
  }
  assert.equal(createHash("sha256").update("Käse").digest("hex"), crypto.createHash("sha256").update("Käse").digest("hex"));
  // something that claims to be small doesn't get more room than it asked for
  assert.equal(inflateRawSync(zlib.deflateRawSync(Buffer.alloc(1 << 20)), { maxOutputLength: 100 }).length, 100);
});

test("paths are put together as on a machine", () => {
  for (const p of ["/a/b.c", "a/../b", "/a/./b//c/", "/..", "a", "/", "x/.hidden", "/a/b.tar.gz"]) {
    assert.equal(mine.basename(p), path.posix.basename(p), p);
    assert.equal(mine.extname(p), path.posix.extname(p), p);
    assert.equal(mine.resolve("/data", p), path.posix.resolve("/data", p), p);
    assert.equal(mine.resolve(mine.dirname(p)), path.posix.resolve("/", path.posix.dirname(p)), p);
    assert.equal(mine.join(p, "x"), path.posix.join(p, "x"), p);
  }
  assert.equal(mine.relative("/a/b/c", "/a/d"), path.posix.relative("/a/b/c", "/a/d"));
});

test("files can be written, moved, listed and removed", () => {
  assert.throws(() => fs.writeFileSync("/data/a.txt", "x"), /ENOENT/);
  fs.mkdirSync("/data/deep/er", { recursive: true });
  fs.writeFileSync("/data/deep/a.txt", "Käse");
  fs.writeFileSync("/data/deep/er/b.bin", Buffer.from([1, 2, 3]));
  assert.equal(fs.readFileSync("/data/deep/a.txt", "utf8"), "Käse");
  assert.deepEqual(fs.readdirSync("/data/deep"), ["a.txt", "er"]);
  fs.renameSync("/data/deep/a.txt", "/data/c.txt");
  assert.ok(!fs.existsSync("/data/deep/a.txt") && fs.statSync("/data/c.txt").size === 5 && fs.statSync("/data/deep").isDirectory());
  let sent: Uint8Array | null = null;
  fs.createReadStream("/data/deep/er/b.bin", { start: 1, end: 2 }).pipe({ end: (b) => { sent = b; } });
  assert.deepEqual([...sent!], [2, 3]);
  fs.rmSync("/data/deep", { recursive: true });
  assert.ok(!fs.existsSync("/data/deep/er/b.bin") && fs.existsSync("/data/c.txt"));
  assert.throws(() => fs.readFileSync("/data/nope"), /ENOENT/);
});

test("the store hands out copies, the newest first, and forgets a world whole", async () => {
  const s = await Store.open(), doc = { id: "a", worldId: "w", n: 1 };
  s.put("lore", doc); s.put("lore", { id: "b", worldId: "w", n: 2 }); s.put("lore", { id: "c", worldId: "other", n: 3 });
  s.get<typeof doc>("lore", "a")!.n = 99;
  assert.equal(s.get<typeof doc>("lore", "a")!.n, 1);
  assert.deepEqual(s.list<typeof doc>("lore", "w").map((d) => d.id), ["b", "a"]);
  assert.equal(s.deleteWorld("w"), 2);
  assert.deepEqual(s.list<typeof doc>("lore").map((d) => d.id), ["c"]);
  s.meta("painter", { url: "x" });
  assert.deepEqual(s.meta("painter"), { url: "x" });
});

test("a line in the page carries things in order, and both ends hear it close", async () => {
  const heard: string[] = [], page = line((ws) => {
    ws.on("message", (m: string) => { heard.push(m); ws.send(`re: ${m}`); if (m === "bye") ws.close(4000, "closed"); });
    ws.on("close", () => heard.push("gone"));
  });
  const code = await new Promise<number>((ok) => {
    page.onopen = () => { page.send("hello"); page.send("bye"); };
    page.onmessage = (e) => heard.push(String(e.data));
    page.onclose = (e) => ok(e.code);
  });
  assert.equal(code, 4000);
  assert.deepEqual(heard.filter((x) => x !== "gone"), ["hello", "bye", "re: hello", "re: bye"].sort((a, b) => heard.indexOf(a) - heard.indexOf(b)));
  assert.ok(heard.includes("gone") && heard.indexOf("re: hello") < heard.indexOf("re: bye"));
});
