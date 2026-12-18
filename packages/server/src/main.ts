// Table Top Assistant server.

import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";
import { assemble } from "./app.ts";
import { ROOT, loadConfig } from "./config.ts";
import { Store } from "./db.ts";
import { isLocal, sendFile, serveStatic, sendJson } from "./http.ts";

const cfg = loadConfig();
const store = new Store(join(cfg.dataDir, "tta.sqlite"));

const keyFile = join(cfg.dataDir, "host-key.txt");
const hostKey = cfg.hostKey || (existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : randomBytes(12).toString("hex"));
if (!cfg.hostKey && !existsSync(keyFile)) writeFileSync(keyFile, `${hostKey}\n`, { mode: 0o600 });

const { api, hub, library, parley, forge, resources } = assemble(cfg, store, hostKey);
const webDist = resolve(ROOT, "packages/web/dist");

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://x");
    // Browsers on other sites must not drive this server with the user's LAN access.
    if (req.method !== "GET" && req.headers.origin) {
      const host = req.headers.host ?? "";
      if (new URL(req.headers.origin).host !== host) { sendJson(res, 403, { error: "cross-site request refused" }); return; }
    }
    if (url.pathname.startsWith("/media/audio/")) {
      const p = hub.audioPath(url.pathname.slice("/media/audio/".length));
      if (!p) { sendJson(res, 404, { error: "no such audio" }); return; }
      sendFile(req, res, p, "public, max-age=604800, immutable");
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      if (!(await api.handle(req, res))) sendJson(res, 404, { error: "no such endpoint" });
      return;
    }
    if (serveStatic(req, res, webDist)) return;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>Table Top Assistant</title><body style="font-family:sans-serif;background:#16131a;color:#eee;padding:3rem">
<h1>Table Top Assistant</h1><p>The server is running, but the web app is not built yet.</p>
<p>Run <code>npm run build</code>, or <code>npm run dev</code> and open the Vite address it prints.</p></body>`);
  } catch (e) {
    console.error("[http]", e);
    if (!res.headersSent) sendJson(res, 500, { error: "internal error" });
  }
});

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname !== "/ws") { socket.destroy(); return; }
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host && !isLocal(req)) {
    // Vite's dev server proxies with its own origin; anything else cross-site is refused.
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) { socket.destroy(); return; }
  }
  hub.upgrade(req, socket, head);
});

await resources.init().catch((e) => console.warn("[resources]", (e as Error).message));
server.listen(cfg.port, cfg.host, () => {
  // in a container with a network of its own, these are addresses nobody outside can use
  const addrs = process.env.TTA_CONTAINER ? [] : Object.values(networkInterfaces()).flat().filter((a) => a && a.family === "IPv4" && !a.internal).map((a) => a!.address);
  console.log(`Table Top Assistant on http://localhost:${cfg.port}${addrs.length ? `  (LAN: ${addrs.map((a) => `http://${a}:${cfg.port}`).join(", ")})` : ""}`);
  console.log(`Host key (for the workshop from other machines): ${cfg.hostKey ? "the one you set" : hostKey}`);
  console.log(`Campaigns: ${library.keys().join(", ") || "none yet"} (in ${cfg.bundlesDir})`);
  const p = resources.state.services.parley;
  console.log(`Parley: ${!cfg.parley.enabled ? "not connected" : p?.up ? p.model?.status === "loaded" || p.model?.status === "loading" ? `up, model ${p.model.current} (${p.model.status})` : "up, but no language model is loaded. Pick one in the app, under Voices" : `not reachable at ${cfg.parley.url}`}`);
  console.log(`Forge: ${cfg.only === "play" && cfg.forge.mode !== "url" ? "not connected, pictures come with the bundles" : cfg.forge.mode === "mock" ? "mock (placeholder art)" : cfg.forge.mode === "url" ? `ComfyUI at ${cfg.forge.comfyUrl}, ${resources.state.services.forge?.up ? "up" : "not answering yet"}` : forge.problem() ?? `asset engine at ${cfg.forge.repo}`}`);
});

const shutdown = () => {
  hub.flushAll();
  resources.stop();
  parley.close();
  store.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
