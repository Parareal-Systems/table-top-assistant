// The app itself, without the way it's reached: main.ts puts it behind a web
// server, packages/browser runs it inside a page.

import { BUILTIN_RULESETS, type Ruleset, type World } from "@tta/engine";
import { Forge } from "./adapters/forge.ts";
import { Llm, talesPrompt } from "./adapters/llm.ts";
import { Ollama } from "./adapters/ollama.ts";
import { Parley } from "./adapters/parley.ts";
import { buildApi, type Deps } from "./api.ts";
import { Assets } from "./assets.ts";
import { Library } from "./campaign/library.ts";
import type { Config } from "./config.ts";
import { Connecting } from "./connections.ts";
import type { Store } from "./db.ts";
import type { Router } from "./http.ts";
import { Jobs } from "./jobs.ts";
import { NpcService, worldBrief } from "./npcs.ts";
import { Resources } from "./resources.ts";
import { Hub } from "./rooms.ts";

export function assemble(cfg: Config, store: Store, hostKey: string): Deps & { api: Router } {
  // built-in rule sets are copied in once; after that they are the user's to edit.
  // When a new version ships it takes their place, and the old one is kept beside it.
  for (const rs of BUILTIN_RULESETS) {
    const have = store.get<Ruleset>("ruleset", rs.id);
    if (have?.version === rs.version) continue;
    if (have) store.put("ruleset", { ...have, id: `${have.id}-v${have.version.replace(/\W/g, "-")}`, name: `${have.name} (v${have.version})` } as Ruleset & { updated?: number });
    store.put("ruleset", structuredClone(rs) as Ruleset & { updated?: number });
  }

  const connections = new Connecting(cfg, store);
  const parley = new Parley(cfg.parley);
  const ollama = new Ollama(cfg.ollama);
  const forge = new Forge(cfg.forge, cfg.dataDir);
  const resources = new Resources(cfg, parley, forge, store.meta<Record<string, number>>("timings") ?? {}, (t) => store.meta("timings", t), ollama);
  const llm = new Llm(parley, {
    allowed: (whose) => {
      const t = resources.state.transition;
      // the one LLM job during a switch: writing loading-screen tales before the model is unloaded
      const writingTales = t?.steps.some((s) => s.key === "tales" && s.state === "running");
      if (t && !writingTales) return { ok: false, reason: "the table is switching modes" };
      if (whose === "parley" ? resources.state.resting.llm : resources.ollamaRests) return { ok: false, reason: "the storyteller rests while the forge burns" };
      return { ok: true };
    },
  }, ollama);
  const assets = new Assets(store, cfg.dataDir);
  const jobs = new Jobs(store, forge, assets, resources);
  const npcs = new NpcService(store, parley, llm);
  const library = new Library(cfg.bundlesDir);
  const hub = new Hub(store, parley, llm, npcs, resources, jobs, assets, library, cfg.dataDir);
  hub.returnToTable = cfg.swap.returnToTable;
  hub.lobbyForge = cfg.resourceControl !== "host";

  // Before the LLM is unloaded, write a few loading-screen tales for worlds in use.
  resources.beforeForge = async () => {
    const worlds = new Set(hub.listRooms().filter((r) => r.members.some((m) => m.online)).map((r) => r.worldId));
    for (const id of worlds) {
      const w = store.get<World>("world", id);
      if (!w || w.tales.length >= 16) continue;
      try {
        const out = await llm.json<{ tales: string[] }>(talesPrompt(worldBrief(store, w)), { maxTokens: 600 });
        w.tales = [...new Set([...w.tales, ...(out.tales ?? []).map(String).filter((t) => t.length < 300)])].slice(-40);
        store.put("world", w);
        hub.worldChanged(w.id, ["world"]);
      } catch { /* tales are a nicety */ }
    }
  };

  const deps = { cfg, connections, forge, store, parley, llm, npcs, resources, jobs, assets, hub, library, hostKey };
  return { ...deps, api: buildApi(deps) };
}
