// Small shared state: toasts, the hash route, and a hook for async loads.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { errorText } from "./api.ts";

// ---------------------------------------------------------------- tiny store

export class Signal<T> {
  private v: T;
  private subs = new Set<() => void>();
  constructor(v: T) { this.v = v; }
  get = () => this.v;
  set = (v: T) => { this.v = v; for (const s of this.subs) s(); };
  update = (fn: (v: T) => T) => this.set(fn(this.v));
  subscribe = (fn: () => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
}
export function useSignal<T>(s: Signal<T>): T {
  return useSyncExternalStore(s.subscribe, s.get, s.get);
}

// ---------------------------------------------------------------- toasts

export interface Toast { id: number; text: string; level: "info" | "error" | "good" }
export const toasts = new Signal<Toast[]>([]);
let toastId = 0;
export function toast(text: string, level: Toast["level"] = "info", ms = 4500): void {
  const id = ++toastId;
  toasts.update((l) => [...l.slice(-4), { id, text, level }]);
  setTimeout(() => toasts.update((l) => l.filter((t) => t.id !== id)), ms);
}
export function toastError(e: unknown): void { toast(errorText(e), "error", 7000); }

// ---------------------------------------------------------------- routing

const route = new Signal<string>(location.hash.slice(1) || "/");
window.addEventListener("hashchange", () => route.set(location.hash.slice(1) || "/"));
export function useRoute(): string[] {
  const r = useSignal(route);
  return r.split("?")[0].split("/").filter(Boolean).map(decodeURIComponent);
}
export function go(path: string): void { location.hash = path; }
export function routeQuery(): URLSearchParams { return new URLSearchParams(location.hash.split("?")[1] ?? ""); }

// ---------------------------------------------------------------- async loading

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null; loading: boolean; reload: () => Promise<void>; setData: (v: T | ((old: T | undefined) => T)) => void } {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const v = await fn();
      if (n === seq.current) { setData(v); setError(null); }
    } catch (e) {
      if (n === seq.current) setError(errorText(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload, setData: setData as never };
}

/** Wraps an async action: tracks busy state and shows errors as toasts. */
export function useAction<A extends unknown[]>(fn: (...a: A) => Promise<unknown>): [(...a: A) => Promise<void>, boolean] {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (...a: A) => {
    setBusy(true);
    try { await fn(...a); } catch (e) { toastError(e); } finally { setBusy(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn]);
  return [run, busy];
}

export function useInterval(fn: () => void, ms: number | null): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms === null) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function timeAgo(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}
