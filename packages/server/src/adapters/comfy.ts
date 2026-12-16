// Painting with nothing but the address of a ComfyUI: queue a graph, wait for
// it, and fetch what it saved. The asset engine's own scripts do more (they
// start the container and know every node pack), but need its folder.

import { writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Node { class_type?: string; inputs: Record<string, unknown>; _meta?: { title?: string } }
export type Graph = Record<string, Node>;

/** Krea 2 Turbo, as the asset engine's txt2img_krea2.json has it: eight steps,
 *  and the whole wish in one prompt. Another graph can be given by file. */
export const DEFAULT_GRAPH: Graph = {
  1: { class_type: "UNETLoader", inputs: { unet_name: "krea2_turbo_int8_convrot.safetensors", weight_dtype: "default" } },
  2: { class_type: "CLIPLoader", inputs: { clip_name: "qwen3vl_4b_fp8_scaled.safetensors", type: "krea2", device: "default" } },
  3: { class_type: "CLIPTextEncode", inputs: { clip: ["2", 0], text: "" }, _meta: { title: "Prompt" } },
  4: { class_type: "ConditioningZeroOut", inputs: { conditioning: ["3", 0] } },
  5: { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
  6: { class_type: "KSampler", inputs: { model: ["1", 0], positive: ["3", 0], negative: ["4", 0], latent_image: ["5", 0], seed: 0, steps: 8, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1 } },
  7: { class_type: "VAELoader", inputs: { vae_name: "qwen_image_vae.safetensors" } },
  8: { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["7", 0] } },
  9: { class_type: "SaveImage", inputs: { images: ["8", 0], filename_prefix: "picture" } },
};

interface Saved { filename: string; subfolder: string; type: string }
interface History { outputs?: Record<string, { images?: Saved[] }>; status?: { status_str?: string; completed?: boolean; messages?: [string, Record<string, unknown>][] } }

/** Runs a graph and downloads its pictures into a folder, by the number of the
 *  node that saved them. If it breaks off, whatever was finished still comes
 *  back, with the reason. */
export async function paint(url: string, graph: Graph, dir: string, onLine: (l: string) => void, o: { every?: number; timeoutMs?: number } = {}): Promise<{ files: Map<string, string>; error?: string }> {
  const ask = async (path: string, init?: RequestInit) => {
    try { return await fetch(url + path, { ...init, signal: AbortSignal.timeout(30_000) }); } catch (e) { throw new Error(`ComfyUI isn't answering at ${url} (${((e as Error).cause as { code?: string } | undefined)?.code ?? (e as Error).message})`); }
  };
  const res = await ask("/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: graph, client_id: "table-top-assistant" }) });
  const queued = await res.json().catch(() => ({})) as { prompt_id?: string; number?: number; error?: { message?: string } | string; node_errors?: Record<string, { class_type?: string; errors?: { message?: string; details?: string }[] }> };
  if (!res.ok || !queued.prompt_id) {
    const why = Object.values(queued.node_errors ?? {}).flatMap((n) => (n.errors ?? []).map((e) => `${n.class_type}: ${[e.message, e.details].filter(Boolean).join(", ")}`));
    throw new Error(`ComfyUI turned the workflow down: ${why[0] ?? (typeof queued.error === "string" ? queued.error : queued.error?.message) ?? `HTTP ${res.status}`}. If it has other models, give it a workflow that uses them (TTA_COMFY_WORKFLOW)`);
  }
  const id = queued.prompt_id, until = Date.now() + (o.timeoutMs ?? 30 * 60_000), files = new Map<string, string>();
  let silent = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, o.every ?? 1500));
    let h: History | undefined;
    try { h = (await (await ask(`/history/${id}`)).json() as Record<string, History>)[id]; silent = 0; } catch (e) { if (++silent > 10) throw e; continue; } // busy loading a model, it can miss a call
    if (!h) { if (Date.now() > until) throw new Error("ComfyUI took longer than half an hour"); continue; }
    for (const [node, out] of Object.entries(h.outputs ?? {})) {
      const p = out.images?.find((x) => x.type === "output");
      if (!p) continue;
      const file = await ask(`/view?${new URLSearchParams({ ...p })}`), to = join(dir, `${id}-${node}.png`);
      if (!file.ok) throw new Error(`ComfyUI painted ${p.filename} but won't hand it over (HTTP ${file.status})`);
      writeFileSync(to, Buffer.from(await file.arrayBuffer()));
      files.set(node, to);
    }
    const broke = h.status?.messages?.find(([k]) => k === "execution_error" || k === "execution_interrupted")?.[1] as { node_type?: string; exception_message?: string } | undefined;
    if (h.status?.status_str === "error" || broke) { const error = `${broke?.node_type ?? "ComfyUI"}: ${broke?.exception_message?.trim().split("\n")[0] ?? "stopped"}`; onLine(`stopped after ${files.size}: ${error}`); return { files, error }; }
    return { files };
  }
}
