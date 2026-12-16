// Undo and redo for an editor that replaces its whole document on every change.
// Unchanged parts are shared between the steps, so keeping many costs little.

import { useCallback, useRef, useState } from "react";

export interface Steps<T> { past: T[]; now: T; future: T[]; /** What the last change was about, and when: typing on joins it. */ last?: { what: string; at: number } }

const KEEP = 200, TYPING = 1000;

/** The one field in which two documents differ ("objects.3.name"), if it's text
 *  or a number. Everything else counts as a change of its own. */
export function oneField(a: unknown, b: unknown, path = ""): string | null {
  const plain = (x: unknown) => x === undefined || typeof x === "string" || typeof x === "number";
  if (plain(a) && plain(b)) return path;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return null;
  if (Array.isArray(a) && a.length !== (b as unknown[]).length) return null;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const differ = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => x[k] !== y[k]);
  return differ.length === 1 ? oneField(x[differ[0]!], y[differ[0]!], `${path}.${differ[0]}`) : null;
}

/** The next state. A name typed in one go is one step, not one for each letter;
 *  `apart` is for strokes and moves, which never join the one before. */
export function step<T>(s: Steps<T>, next: T, at: number, apart = false): Steps<T> {
  if (next === s.now) return s;
  const what = apart ? null : oneField(s.now, next), last = what === null ? undefined : { what, at };
  if (last && s.last?.what === last.what && at - s.last.at < TYPING && s.past.length) return { past: s.past, now: next, future: [], last };
  return { past: [...s.past, s.now].slice(-KEEP), now: next, future: [], last };
}
export const back = <T>(s: Steps<T>): Steps<T> => (s.past.length ? { past: s.past.slice(0, -1), now: s.past.at(-1)!, future: [s.now, ...s.future] } : s);
export const forth = <T>(s: Steps<T>): Steps<T> => (s.future.length ? { past: [...s.past, s.now], now: s.future[0]!, future: s.future.slice(1) } : s);

export interface History<T> { now: T | null; set: (next: T, apart?: boolean) => void; /** Starts over with this, or makes it a step if there's something already. */ load: (doc: T) => void; undo: () => T | null; redo: () => T | null; canUndo: boolean; canRedo: boolean }

export function useHistory<T>(): History<T> {
  const ref = useRef<Steps<T> | null>(null), [, draw] = useState(0);
  const to = useCallback((s: Steps<T> | null) => { if (s !== ref.current) { ref.current = s; draw((n) => n + 1); } return s?.now ?? null; }, []);
  const set = useCallback((next: T, apart?: boolean) => { to(ref.current ? step(ref.current, next, Date.now(), apart) : { past: [], now: next, future: [] }); }, [to]);
  const load = useCallback((doc: T) => set(doc, true), [set]);
  const undo = useCallback(() => to(ref.current && back(ref.current)), [to]);
  const redo = useCallback(() => to(ref.current && forth(ref.current)), [to]);
  return { now: ref.current?.now ?? null, set, load, undo, redo, canUndo: !!ref.current?.past.length, canRedo: !!ref.current?.future.length };
}

/** Somebody is writing: the browser's own undo is the right one there. */
export const writing = (t: EventTarget | null): boolean => t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && !["checkbox", "radio", "range", "color", "button"].includes(t.type)) || (t instanceof HTMLElement && t.isContentEditable);
