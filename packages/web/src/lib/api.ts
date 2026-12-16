// REST helpers for the workshop. Requests from the server's own machine are
// trusted; from anywhere else the host key (kept in this browser) is sent.

import { backend } from "./backend.ts";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const KEY = "tta.hostKey";
export const hostKey = {
  get: () => localStorage.getItem(KEY) ?? "",
  set: (k: string) => (k ? localStorage.setItem(KEY, k.trim()) : localStorage.removeItem(KEY)),
};

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; raw?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const k = hostKey.get();
  if (k) headers["X-TTA-Key"] = k;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await backend().fetch(path, { method: init.method ?? (init.body !== undefined ? "POST" : "GET"), headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json() as { error?: string }; if (j.error) msg = j.error; } catch { /* not json */ }
    throw new ApiError(res.status, msg);
  }
  if (init.raw) return res as unknown as T;
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const get = <T>(p: string) => api<T>(p);
export const post = <T>(p: string, body: unknown = {}) => api<T>(p, { method: "POST", body });
export const put = <T>(p: string, body: unknown) => api<T>(p, { method: "PUT", body });
export const del = <T = void>(p: string) => api<T>(p, { method: "DELETE" });

export const assetUrl = (id?: string | null) => (id ? backend().file(`/api/assets/${id}/file`) : "");

export function downloadJson(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Downloads a campaign as the one file it is. */
export async function saveBundle(key: string): Promise<void> {
  saveBlob(`${key}.campaign`, await (await api<Response>(`/api/campaigns/${key}/file`, { raw: true })).blob());
}
export function saveBlob(name: string, data: Blob): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Opens a file picker and resolves with the chosen file's text (or a data: URL). */
export function pickFile(accept: string, as: "text" | "dataUrl" = "text"): Promise<{ name: string; data: string } | null> {
  return new Promise((ok) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return ok(null);
      const r = new FileReader();
      r.onload = () => ok({ name: f.name, data: String(r.result) });
      r.onerror = () => ok(null);
      if (as === "text") r.readAsText(f); else r.readAsDataURL(f);
    };
    input.click();
  });
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Opens a file picker and resolves with the file itself. */
export function pickBinary(accept: string): Promise<File | null> {
  return new Promise((ok) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = () => ok(input.files?.[0] ?? null);
    input.oncancel = () => ok(null);
    input.click();
  });
}

/** Sends a file's bytes as they are. */
export async function upload<T>(path: string, file: Blob): Promise<T> {
  const k = hostKey.get();
  const res = await backend().fetch(path, { method: "POST", headers: { "Content-Type": "application/octet-stream", ...(k ? { "X-TTA-Key": k } : {}) }, body: file });
  const j = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, j.error ?? res.statusText);
  return j;
}
