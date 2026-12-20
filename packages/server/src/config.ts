// Settings: built-in defaults, then tta.config.json, then tta.config.local.json
// (git-ignored, for this machine), then TTA_* environment variables.

import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export interface Config {
  host: string;
  port: number;
  /** Where the worlds, pictures and tables of this machine are kept. Made when first needed. */
  dataDir: string;
  /** The key that opens the workshop from other machines. Left empty, one is made up. */
  hostKey: string;
  /** Campaign bundles and their saves. */
  bundlesDir: string;
  /** Who may switch GPU modes and run forge jobs: "dm" (any DM in a room, or
   *  the host page) or "host" (only requests from this machine). */
  resourceControl: "dm" | "host";
  /** Which half of the app the start page shows: playing campaigns, making them, or both. */
  only: "" | "play" | "create";
  /** Where the other half is, for the link to it: an address, or ":8801" for a port of whatever machine the page was opened from. */
  playUrl: string;
  createUrl: string;
  /** The app runs in a browser page, without a server: it's the browser that calls Parley and ComfyUI. */
  page?: boolean;
  parley: {
    enabled: boolean;
    url: string;
    voiceUrl: string;
    /** The OpenAI-compatible LLM endpoint Parley manages (llama.cpp router). Empty: out of reach, so nothing is drafted. */
    llmUrl: string;
    token: string;
    /** Who reads the story out loud. Only Breeze voices are used. */
    narratorVoice: string;
    /** Name the platform gives itself in Parley holds and character notes. */
    clientName: string;
  };
  /** A language model in Ollama, for people's answers and drafts when Parley has none. Without an address there's none. */
  ollama: { url: string; model: string };
  forge: {
    /** "comfy" runs the game asset engine from its folder; "url" paints with
     *  whatever ComfyUI answers at comfyUrl, which somebody else starts; "mock"
     *  draws placeholder art so everything works without a GPU. */
    mode: "comfy" | "url" | "mock";
    repo: string;
    comfyUrl: string;
    python: string;
    /** Commands that start and stop ComfyUI, run in the asset engine repo. */
    start: string[];
    stop: string[];
    startTimeoutSec: number;
    /** Image-to-mesh graph used for NPC character meshes. */
    meshWorkflow: string;
    /** Text-to-image graph for transparent dialogue sprites. */
    spriteWorkflow: string;
    /** The one for "url" mode: a file in ComfyUI's API format. Empty for Krea 2. */
    urlWorkflow: string;
    /** rembg model that cuts them out. */
    cutoutModel: string;
    /** Art direction used when the world has none. */
    defaultArtDirection: string;
  };
  swap: {
    /** Commands that stop and start Parley's voice service, for when it refuses
     *  a hold. It takes holds only from loopback, so one running in Kubernetes
     *  turns this platform away and would keep its models on the GPU. */
    voiceStop: string[];
    voiceStart: string[];
    /** Unload Parley's LLM through its GPU hold while the forge runs. */
    holdLlm: boolean;
    /** Unload Parley's speech models through the voice service's GPU hold. */
    holdVoice: boolean;
    holdTtlSec: number;
    /** How often to look whether Parley and the forge are there. */
    pollSec: number;
    /** Go back to table mode by itself once the forge queue is empty. */
    returnToTable: boolean;
  };
}

const DEFAULTS: Config = {
  host: "0.0.0.0",
  port: 8800,
  dataDir: resolve(ROOT, "data"),
  hostKey: "",
  bundlesDir: resolve(ROOT, "content/bundles"),
  resourceControl: "dm",
  only: "",
  playUrl: "",
  createUrl: "",
  parley: {
    enabled: true,
    url: "http://127.0.0.1:8770",
    voiceUrl: "http://127.0.0.1:8765",
    llmUrl: "http://127.0.0.1:8771/v1",
    token: "",
    narratorVoice: "breeze: Low_Storyteller",
    clientName: "table-top-assistant",
  },
  ollama: { url: "", model: "" },
  forge: {
    mode: "comfy",
    repo: resolve(ROOT, "../game-asset-engine"),
    comfyUrl: "http://127.0.0.1:8188",
    python: "python3",
    start: ["docker", "compose", "--profile", "packaged", "up", "-d", "comfyui-packaged"],
    stop: ["docker", "stop", "comfyui-packaged"],
    startTimeoutSec: 900,
    meshWorkflow: "workflows/api/img2mesh_trellis.json",
    spriteWorkflow: "workflows/api/txt2img_krea2.json",
    urlWorkflow: "",
    cutoutModel: "isnet-general-use",
    defaultArtDirection: "painterly high-fantasy illustration, muted earthy palette, readable shapes",
  },
  swap: { holdLlm: true, holdVoice: true, voiceStop: [], voiceStart: [], holdTtlSec: 300, pollSec: 15, returnToTable: true },
};

function merge<T>(base: T, over: unknown): T {
  if (!over || typeof over !== "object" || Array.isArray(over)) return (over ?? base) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over)) {
    const b = (base as Record<string, unknown>)[k];
    out[k] = b && typeof b === "object" && !Array.isArray(b) ? merge(b, v) : v;
  }
  return out as T;
}

export function address(given: string, whose: string, like: string): string {
  const full = /^\w+:\/\//.test(given) ? given : `http://${given}`;
  if (!URL.canParse(full) || !/^https?:/.test(full)) throw new Error(`"${given}" is no address for ${whose}. It looks like ${like}`);
  return full.replace(/\/+$/, "");
}

/** One address is enough: Parley's voices and its language model are on the same
 *  machine, each on its usual port. Opened to the local network (PARLEY_LAN=on),
 *  Parley has another set of ports: 8780 or 8781, 8782 and 8783. */
export function parleyAt(given: string): Pick<Config["parley"], "url" | "voiceUrl" | "llmUrl"> {
  const full = address(given, "Parley", "http://192.168.1.20:8781");
  const at = (port: string, path = "") => { const u = new URL(full); u.port = port; return `${u.origin}${path}`; };
  const lan = ["8780", "8781"].includes(new URL(full).port);
  return { url: full, voiceUrl: at(lan ? "8782" : "8765"), llmUrl: at(lan ? "8783" : "8771", "/v1") };
}

export function loadConfig(): Config {
  let cfg = structuredClone(DEFAULTS);
  for (const f of ["tta.config.json", "tta.config.local.json"]) {
    const p = resolve(ROOT, f);
    if (existsSync(p)) cfg = merge(cfg, JSON.parse(readFileSync(p, "utf8")));
  }
  const env = process.env;
  if (env.TTA_PORT) cfg.port = Number(env.TTA_PORT);
  if (env.TTA_HOST) cfg.host = env.TTA_HOST;
  if (env.TTA_DATA_DIR) cfg.dataDir = resolve(env.TTA_DATA_DIR);
  if (env.TTA_HOST_KEY) cfg.hostKey = env.TTA_HOST_KEY;
  if (env.TTA_BUNDLES_DIR) cfg.bundlesDir = resolve(env.TTA_BUNDLES_DIR);
  if (env.TTA_ONLY === "play" || env.TTA_ONLY === "create") cfg.only = env.TTA_ONLY;
  const half = (v: string, like: string) => (/^:\d+$/.test(v) ? v : address(v, "the other half", like));
  if (env.TTA_PLAY_URL) cfg.playUrl = half(env.TTA_PLAY_URL, "http://192.168.1.20:8800");
  if (env.TTA_CREATE_URL) cfg.createUrl = half(env.TTA_CREATE_URL, "http://192.168.1.20:8801");
  if (env.TTA_PARLEY_URL) Object.assign(cfg.parley, parleyAt(env.TTA_PARLEY_URL));
  if (env.TTA_PARLEY_VOICE_URL) cfg.parley.voiceUrl = env.TTA_PARLEY_VOICE_URL;
  if (env.TTA_PARLEY_LLM_URL) cfg.parley.llmUrl = env.TTA_PARLEY_LLM_URL;
  if (env.TTA_PARLEY_TOKEN) cfg.parley.token = env.TTA_PARLEY_TOKEN;
  // "auto": only if somebody named an address, as in the create image
  if (env.TTA_PARLEY_ENABLED) cfg.parley.enabled = env.TTA_PARLEY_ENABLED === "auto" ? !!env.TTA_PARLEY_URL : env.TTA_PARLEY_ENABLED !== "0" && env.TTA_PARLEY_ENABLED !== "false";
  if (env.TTA_OLLAMA_URL) cfg.ollama.url = address(env.TTA_OLLAMA_URL, "Ollama", "http://192.168.1.20:11434");
  if (env.TTA_OLLAMA_MODEL) cfg.ollama.model = env.TTA_OLLAMA_MODEL;
  if (env.TTA_COMFY_URL) Object.assign(cfg.forge, { mode: "url", comfyUrl: address(env.TTA_COMFY_URL, "ComfyUI", "http://192.168.1.20:8188") });
  if (env.TTA_COMFY_WORKFLOW) cfg.forge.urlWorkflow = env.TTA_COMFY_WORKFLOW;
  if (env.TTA_FORGE_MODE === "mock" || env.TTA_FORGE_MODE === "comfy" || env.TTA_FORGE_MODE === "url") cfg.forge.mode = env.TTA_FORGE_MODE;
  if (env.TTA_FORGE_REPO) cfg.forge.repo = resolve(env.TTA_FORGE_REPO);
  return cfg;
}
