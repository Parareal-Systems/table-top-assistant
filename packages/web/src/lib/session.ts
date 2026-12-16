// Who this browser is to the server (host or not), and the GPU mode, for the
// workshop pages. The table gets the same information over its socket.

import { get } from "./api.ts";
import { Signal } from "./store.ts";
import type { ResourceState } from "./types.ts";

/** `only`: the server is there to play campaigns, or to make them. `quiet`: it has neither voices nor a forge. `meshes`: its forge can build them. */
export interface Session { host: boolean; local: boolean; only: "" | "play" | "create"; quiet: boolean; meshes: boolean }
const NOBODY: Session = { host: false, local: false, only: "", quiet: false, meshes: false };
export const session = new Signal<Session & { checked: boolean }>({ ...NOBODY, checked: false });
export const resources = new Signal<ResourceState | null>(null);

export async function refreshSession(): Promise<void> {
  try { session.set({ ...(await get<Session>("/api/session")), checked: true }); } catch { session.set({ ...NOBODY, checked: true }); }
}
export async function refreshResources(): Promise<void> {
  if (!session.get().host) return;
  try { resources.set((await get<{ resources: ResourceState }>("/api/status")).resources); } catch { /* offline */ }
}
