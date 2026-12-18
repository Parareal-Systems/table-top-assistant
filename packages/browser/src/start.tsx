// The app in a page: the same API and tables as the server has, answered here.

import { createRoot } from "react-dom/client";
import { App } from "../../web/src/App.tsx";
import { setBackend } from "../../web/src/lib/backend.ts";
import { toast } from "../../web/src/lib/store.ts";
import "../../web/src/styles.css";
import { assemble } from "../../server/src/app.ts";
import { loadConfig, type Config } from "../../server/src/config.ts";
import type { Store as ServerStore } from "../../server/src/db";
import { HttpError, sendFile } from "../../server/src/http.ts";
import { flush, openDisk, trouble } from "./disk.ts";
import { ask, fileOf } from "./local.ts";
import { Store } from "./node/db.ts";
import { loadFiles, rmSync } from "./node/fs.ts";
import { line } from "./node/ws.ts";

/** The workshop only. Its Parley and its ComfyUI are whichever this browser is told
 *  about (see connections.ts); until then it mustn't call any. It has a name of its
 *  own, so it never takes a GPU that a server lent for one it lent itself. */
function settings(): Config {
  const c = loadConfig();
  return { ...c, page: true, only: "create", dataDir: "/data", bundlesDir: "/bundles", parley: { ...c.parley, enabled: false, clientName: "table-top-assistant-page" }, forge: { ...c.forge, mode: "url", comfyUrl: "" } };
}

export async function start(): Promise<void> {
  trouble.tell = (why) => toast(why, "error", 15_000);
  await openDisk();
  await loadFiles();
  const store = await Store.open(), cfg = settings();
  // the name it had before there was anything else to connect
  const painter = store.meta<{ url: string; workflow: string | null }>("painter");
  if (painter && !store.meta("connections")) store.meta("connections", { comfy: painter });
  const app = assemble(cfg, store as unknown as ServerStore, "");

  // with a server, taking a bundle away is deleting its file
  app.api.del("/api/campaigns/:key", (ctx) => {
    if (!app.library.keys().includes(ctx.params.key!)) throw new HttpError(404, "no such campaign");
    rmSync(app.library.file(ctx.params.key!));
  });

  // with a server, main.ts hands these out
  app.api.get("/media/audio/:file", (ctx) => {
    const p = app.hub.audioPath(ctx.params.file!);
    if (!p) throw new HttpError(404, "no such audio");
    sendFile(ctx.req, ctx.res, p);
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
