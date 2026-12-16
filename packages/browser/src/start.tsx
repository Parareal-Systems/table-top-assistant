// The app in a page: the same API and tables as the server has, answered here.

import { createRoot } from "react-dom/client";
import { App } from "../../web/src/App.tsx";
import { setBackend } from "../../web/src/lib/backend.ts";
import { toast } from "../../web/src/lib/store.ts";
import "../../web/src/styles.css";
import { assemble } from "../../server/src/app.ts";
import { loadConfig, type Config } from "../../server/src/config.ts";
import type { Store as ServerStore } from "../../server/src/db";
import { HttpError } from "../../server/src/http.ts";
import { flush, openDisk, trouble } from "./disk.ts";
import { ask, fileOf } from "./local.ts";
import { Store } from "./node/db.ts";
import { existsSync, loadFiles, rmSync, writeFileSync } from "./node/fs.ts";
import { line } from "./node/ws.ts";

/** Which ComfyUI to paint with. Only this browser knows. */
interface Painter { url: string; workflow: string | null }
const FLOW = "/data/workflow.json";

/** The workshop only, with no voices: a page may not call a Parley, and mustn't try. */
function settings(): Config {
  const c = loadConfig();
  return { ...c, only: "create", dataDir: "/data", bundlesDir: "/bundles", parley: { ...c.parley, enabled: false }, forge: { ...c.forge, mode: "url", comfyUrl: "" } };
}

export async function start(): Promise<void> {
  trouble.tell = (why) => toast(why, "error", 15_000);
  await openDisk();
  await loadFiles();
  const store = await Store.open(), cfg = settings(), painter = store.meta<Painter>("painter") ?? { url: "", workflow: null };
  const use = (p: Painter) => { cfg.forge.comfyUrl = p.url; cfg.forge.urlWorkflow = p.workflow && existsSync(FLOW) ? FLOW : ""; };
  use(painter);
  const app = assemble(cfg, store as unknown as ServerStore, "");

  app.api.get("/api/painter", () => store.meta<Painter>("painter") ?? { url: "", workflow: null });
  app.api.put("/api/painter", async (ctx) => {
    const b = await ctx.body() as { url: string; workflow?: { name: string; text: string } | null }, was = store.meta<Painter>("painter");
    if (b.url && !/^https?:\/\//.test(b.url)) throw new HttpError(400, "that isn't an address");
    if (b.workflow) writeFileSync(FLOW, b.workflow.text);
    const now: Painter = { url: b.url, workflow: b.workflow === undefined ? was?.workflow ?? null : b.workflow?.name ?? null };
    store.meta("painter", now);
    use(now);
    app.resources.state.error = null;
    await app.resources.refresh();
    return now;
  });
  // with a server, taking a bundle away is deleting its file
  app.api.del("/api/campaigns/:key", (ctx) => {
    if (!app.library.keys().includes(ctx.params.key!)) throw new HttpError(404, "no such campaign");
    rmSync(app.library.file(ctx.params.key!));
  });

  // what was still being written when the page goes away
  const last = () => { app.hub.flushAll(); void flush(); };
  addEventListener("pagehide", last);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") last(); });
  // browsers throw away what nobody asked them to keep when space runs out
  void navigator.storage?.persist?.().catch(() => undefined);

  setBackend({ here: true, fetch: (path, init) => ask(app.api, path, init), file: (path) => fileOf(app.api, path), socket: () => line((ws) => app.hub.upgrade(null as never, ws as never, null as never)) });
  await app.resources.init();
  createRoot(document.getElementById("root")!).render(<App />);
}
