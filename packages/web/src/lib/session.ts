// Who this browser is to the server (host or not), and the GPU mode, for the
// workshop pages. The table gets the same information over its socket.

import { get } from "./api.ts";
import { Signal, useSignal } from "./store.ts";
import type { ResourceState } from "./types.ts";

/** `only`: the server is there to play campaigns, or to make them. `meshes`: its forge can build them. */
export interface Session { host: boolean; local: boolean; only: "" | "play" | "create"; meshes: boolean }
const NOBODY: Session = { host: false, local: false, only: "", meshes: false };
export const session = new Signal<Session & { checked: boolean }>({ ...NOBODY, checked: false });
export const resources = new Signal<ResourceState | null>(null);

/** What can be offered: voices and the storyteller need Parley, painting needs
 *  ComfyUI. Neither needs the other, so never ask for one to show the other. */
export const gear = (r: ResourceState | null | undefined) => ({ voices: !!r?.services.parley?.ready, pictures: !!r?.services.forge?.ready });
/** What painting would quiet, in words, or "" when ComfyUI is on a machine of its own. */
export const quiets = (r: ResourceState | null | undefined, now = false) => {
  const s = now ? r?.resting : r?.shares ?? { llm: true, voice: true };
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
