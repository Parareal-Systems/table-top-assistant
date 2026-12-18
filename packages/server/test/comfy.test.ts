// Painting with only an address: a stand-in for ComfyUI takes the graphs and
// hands out a picture of a figure in front of a plain backdrop.

import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { paint, type Graph } from "../src/adapters/comfy.ts";
import { buildFolder } from "../src/campaign/build.ts";
import { openPackage } from "../src/campaign/library.ts";
import { clearBackdrop, makeSeamless } from "../src/pictures.ts";
import { CONTENT, buildSamples, configFor } from "./bundles.ts";

const work = mkdtempSync(join(tmpdir(), "tta-comfy-")), bundles = join(work, "bundles");
const asked: Graph[] = [];
let picture: Buffer, polls = 0, breaks = false, url = "";
/** While set, nothing finishes and this is what the queue holds; what was sent to stop it is kept. */
let stuck: { running: unknown[][]; pending: unknown[][] } | null = null;
const stopped: { path: string; body: unknown }[] = [];

/** A figure with an arm on its hip, on light grey. */
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024"><rect width="768" height="1024" fill="#d4d4d2"/><circle cx="384" cy="250" r="120" fill="#a0663c"/><path d="M220 1024 L260 400 H508 L548 1024 Z" fill="#2f5a7a"/><path d="M500 420 L660 600 L520 780" stroke="#a0663c" stroke-width="44" fill="none"/></svg>`;
const server = createServer((req, res) => {
  const u = new URL(req.url!, "http://x"), send = (o: unknown, status = 200) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  if (u.pathname === "/system_stats") return send({ devices: [{ vram_free: 2 ** 34 }] });
  if (u.pathname === "/queue" && req.method === "GET") return send({ queue_running: stuck?.running ?? [], queue_pending: stuck?.pending ?? [] });
  if (stuck && u.pathname.startsWith("/history/")) return send({});
  if (u.pathname === "/interrupt" || u.pathname === "/queue") { let b = ""; req.on("data", (d) => { b += d; }); req.on("end", () => { stopped.push({ path: u.pathname, body: JSON.parse(b) }); send({}); }); return; }
  if (u.pathname === "/free") return send({});
  if (u.pathname === "/view") { assert.equal(u.searchParams.get("subfolder"), "tta/picture"); res.writeHead(200, { "Content-Type": "image/png" }); return res.end(picture); }
  if (u.pathname.startsWith("/history/")) {
    if (polls++ % 2 === 0) return send({});
    const graph = asked[Number(u.pathname.split("/").at(-1))]!, saves = Object.keys(graph).filter((k) => graph[k]!.class_type === "SaveImage"), done = breaks ? saves.slice(0, 1) : saves;
    return send({ [u.pathname.split("/").at(-1)!]: { outputs: Object.fromEntries(done.map((k) => [k, { images: [{ filename: `${k}.png`, subfolder: "tta/picture", type: "output" }] }])), status: breaks ? { status_str: "error", messages: [["execution_error", { node_type: "KSampler", exception_message: "Allocation on device\nmore" }]] } : { status_str: "success", completed: true } } });
  }
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const { prompt } = JSON.parse(body) as { prompt: Graph };
    if (!Object.values(prompt).some((n) => n.class_type === "SaveImage")) return send({ error: { message: "Prompt has no outputs" }, node_errors: { 1: { class_type: "UNETLoader", errors: [{ message: "Value not in list", details: "unet_name: 'krea2'" }] } } }, 400);
    asked.push(prompt); send({ prompt_id: String(asked.length - 1) });
  });
});

before(async () => {
  picture = await sharp(Buffer.from(drawing)).png().toBuffer();
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await buildSamples(bundles);
});
after(() => { server.close(); rmSync(work, { recursive: true, force: true }); });

test("a campaign is painted by address alone, and what's unchanged isn't painted again", { timeout: 60_000 }, async () => {
  const dir = join(work, "candle-ferry"), cfg = configFor(bundles), out = join(work, "c.campaign"), said: string[] = [];
  cpSync(join(CONTENT, "template"), dir, { recursive: true, filter: (f) => !f.includes(".build") });
  Object.assign(cfg, { parley: { ...cfg.parley, enabled: false }, forge: { ...cfg.forge, mode: "url", comfyUrl: url, repo: "/nowhere", python: "no-python" } });
  const build = () => buildFolder(cfg, dir, { say: (l) => said.push(l), art: "paint", out });
  const r = await build();
  assert.deepEqual(r.failed, [], said.join("\n"));
  assert.deepEqual(r.pictures.filter((p) => p.source === "painted").map((p) => p.key).sort(), ["bog-candle", "bryn-sedge", "cover", "oda", "pell"]);
  const words = asked.flatMap((g) => Object.values(g)).filter((n) => n.class_type === "CLIPTextEncode").map((n) => String(n.inputs.text));
  assert.ok(words.some((w) => /Oda Marsh/.test(w) && /Plain flat light grey/.test(w)));
  assert.equal(asked.flatMap((g) => Object.values(g)).filter((n) => n.class_type === "UNETLoader").length, asked.length, "the model is loaded once a batch");
  const c = openPackage(readFileSync(out)), sprite = await sharp(c.picture("sprites/oda")!.data).metadata();
  assert.ok(sprite.hasAlpha && sprite.width! < 500 && c.picture("cover")!.ext === ".jpg", "cut out and trimmed");
  const before = asked.length;
  await build();
  assert.equal(asked.length, before);
});

test("what's wrong at the other end is said in words", async () => {
  await assert.rejects(paint(url, { 1: { class_type: "UNETLoader", inputs: {} } }, work, () => undefined), /UNETLoader: Value not in list, unet_name: 'krea2'.*TTA_COMFY_WORKFLOW/);
  await assert.rejects(paint("http://127.0.0.1:9", {}, work, () => undefined), /isn't answering at http:\/\/127.0.0.1:9/);
  breaks = true;
  try {
    const r = await paint(url, { a: { class_type: "SaveImage", inputs: {} }, b: { class_type: "SaveImage", inputs: {} } }, work, () => undefined, { every: 5 });
    assert.equal(r.files.size, 1, "what was finished is kept"); assert.equal(r.error, "KSampler: Allocation on device");
  } finally { breaks = false; }
});

test("a job that doesn't finish is taken off ComfyUI, and its company is named", async () => {
  const lines: string[] = [], graph = { a: { class_type: "SaveImage", inputs: {} } };
  try {
    // ours paints for too long next to someone else's
    stuck = { running: [[1, String(asked.length)], [0, "theirs"]], pending: [] };
    await assert.rejects(paint(url, graph, work, (l) => lines.push(l), { every: 5, timeoutMs: 60 }), /painted for over .* minutes without finishing, so it was stopped\. Other work there/);
    assert.deepEqual(stopped.at(-1), { path: "/interrupt", body: { prompt_id: String(asked.length - 1) } }, "only ours is interrupted");
    assert.ok(lines.some((l) => /1 job\(s\) that aren't ours: they share the GPU/.test(l)), lines.join("\n"));
    // ours never gets its turn
    stuck = { running: [[0, "theirs"]], pending: [[1, String(asked.length)]] };
    await assert.rejects(paint(url, graph, work, () => undefined, { every: 5, timeoutMs: 20 }), /busy with other work .* taken off its queue/);
    assert.deepEqual(stopped.at(-1), { path: "/queue", body: { delete: [String(asked.length - 1)] } });
  } finally { stuck = null; }
});

test("a figure is cut out, also between arm and hip, and pale cloth stays whole", async () => {
  const cut = async (svg: string) => { const { data, info } = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); await clearBackdrop({ data, width: info.width, height: info.height }); return (x: number, y: number) => data[(y * info.width + x) * 4 + 3]!; };
  const a = await cut(drawing);
  assert.deepEqual([a(10, 10), a(384, 250), a(384, 900), a(570, 600), a(660, 600)], [0, 255, 255, 0, 255]);
  // an apron a little off the backdrop's grey, closed in on all sides
  const b = await cut(drawing.replace("</svg>", `<rect x="320" y="600" width="120" height="260" fill="#dcd9cf"/></svg>`));
  assert.equal(b(380, 700), 255);
  // a pale robe on a backdrop that darkens towards the corners, as painted ones do
  const c = await cut(`<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024"><defs><radialGradient id="g"><stop offset="0" stop-color="#d6d6d4"/><stop offset="1" stop-color="#c2c2c0"/></radialGradient></defs><rect width="768" height="1024" fill="url(#g)"/><circle cx="384" cy="250" r="110" fill="#a0663c"/><path d="M230 1024 L270 380 H498 L538 1024 Z" fill="#e6e4da"/></svg>`);
  assert.deepEqual([c(5, 5), c(380, 80), c(700, 900), c(384, 500), c(300, 900), c(480, 420)], [0, 0, 0, 255, 255, 255]);
});

test("ground tiles", async () => {
  // brightness that climbs from one side to the other: the worst there is
  const from = join(work, "g.png"), to = join(work, "g.jpg"), raw = Buffer.alloc(256 * 256 * 3);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) raw.fill(40 + ((x + y) >> 2) + ((x * 7 + y * 13) % 9), (y * 256 + x) * 3, (y * 256 + x) * 3 + 3);
  await sharp(raw, { raw: { width: 256, height: 256, channels: 3 } }).png().toFile(from);
  await makeSeamless(from, to, 256);
  const { data } = await sharp(to).raw().toBuffer({ resolveWithObject: true }), at = (x: number, y: number) => data[(y * 256 + x) * 3]!;
  let gap = 0, was = 0;
  for (let i = 0; i < 256; i++) { gap += Math.abs(at(0, i) - at(255, i)) + Math.abs(at(i, 0) - at(i, 255)); was += Math.abs(raw[i * 256 * 3]! - raw[(i * 256 + 255) * 3]!) * 2; }
  assert.ok(gap < was / 4, `${gap} against ${was}`);
});
