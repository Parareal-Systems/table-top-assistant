// Who this browser is to the server (host or not), and the GPU mode, for the
// workshop pages. The table gets the same information over its socket.

import { get } from "./api.ts";
import { Signal, useSignal } from "./store.ts";
import type { ResourceState } from "./types.ts";

/** `only`: the server is there to play campaigns, or to make them. `meshes`: its forge can build them. `other`: where the one for the other half is. */
export interface Session { host: boolean; local: boolean; only: "" | "play" | "create"; meshes: boolean; other: string }
const NOBODY: Session = { host: false, local: false, only: "", meshes: false, other: "" };
export const session = new Signal<Session & { checked: boolean }>({ ...NOBODY, checked: false });
export const resources = new Signal<ResourceState | null>(null);

/** `other` as this browser opens it: a port alone is one of the machine this page came from. */
export const otherHalf = (other: string) => (other.startsWith(":") ? `${location.protocol}//${location.hostname}${other}` : other);

/** What can be offered: voices need Parley, drafts its language model as well (which
 *  a page can't reach) or Ollama's, painting needs ComfyUI. Never ask for one to show the other. */
export const gear = (r: ResourceState | null | undefined) => ({ voices: !!r?.services.parley?.ready, drafts: !!r?.services.parley?.drafts || !!r?.services.ollama?.ready, ollama: !!r?.services.ollama?.ready, pictures: !!r?.services.forge?.ready });
/** Whether Parley has a language model to answer with: without one, nobody does. "" when it isn't connected or lent it out. */
export const brain = (r: ResourceState | null | undefined): "" | "ready" | "loading" | "none" => {
  const p = r?.services.parley, m = p?.model;
  return !p?.ready || !m || p.hold?.held || r!.resting.llm ? "" : m.status === "loaded" ? "ready" : m.status === "loading" ? "loading" : "none";
};
/** Whether nobody can answer in their own words because of the forge. */
export const hushed = (r: ResourceState | null | undefined) => !!r?.transition || (r?.mode === "forge" && (r.services.ollama?.ready ? r.services.ollama.shares : r.resting.llm));
/** What painting would quiet, in words, or "" when ComfyUI is on a machine of its own. */
export const quiets = (r: ResourceState | null | undefined, now = false) => {
  const own = now ? r?.resting : r?.shares ?? { llm: true, voice: true }, o = r?.services.ollama;
  const s = own && { ...own, llm: own.llm || (!!o?.ready && o.shares) };
  return s?.llm && s.voice ? "the voices and the storyteller" : s?.voice ? "the voices" : s?.llm ? "the storyteller" : "";
};
/** The same as the start of a sentence: "The voices rest", "The storyteller rests", or "". */
export const rests = (r: ResourceState | null | undefined, now = false) => {
  const q = quiets(r, now);
  return q && `${q[0]!.toUpperCase()}${q.slice(1)} ${q === "the storyteller" ? "rests" : "rest"}`;
};
/** For the workshop pages. A table hears it from its own socket: gear(s.resources). */
export const useGear = () => gear(useSignal(resources));

export async function refreshSession(): Promise<void> {
  try { session.set({ ...(await get<Session>("/api/session")), checked: true }); } catch { session.set({ ...NOBODY, checked: true }); }
}
export async function refreshResources(): Promise<void> {
  if (!session.get().host) return;
  try { resources.set((await get<{ resources: ResourceState }>("/api/status")).resources); } catch { /* offline */ }
}
