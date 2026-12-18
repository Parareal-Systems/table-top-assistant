// node:fs, as far as the app uses it: files in memory, and those under /data and
// /bundles are kept by the browser as well. Spoken lines aren't: all that's kept is
// read again at every start, and they'd soon be most of it.

import { Buffer } from "buffer";
import { keep, readAll } from "../disk.ts";
import { dirname, resolve } from "./path.ts";

interface File { data: Uint8Array; at: number }
const files = new Map<string, File>(), folders = new Set<string>(["/"]);
const kept = (p: string) => (p.startsWith("/data/") || p.startsWith("/bundles/")) && !p.startsWith("/data/tmp/") && !p.startsWith("/data/audio/") && !p.endsWith(".part") && !p.endsWith(".tmp");

export async function loadFiles(): Promise<void> {
  for (const [p, f] of await readAll<File>("files")) { files.set(String(p), f); mkdirSync(dirname(String(p))); }
}

const gone = (p: string, what = "no such file or directory") => Object.assign(new Error(`ENOENT: ${what}, '${p}'`), { code: "ENOENT" });
function need(path: string): [string, File] { const p = resolve(path), f = files.get(p); if (!f) throw gone(p); return [p, f]; }
function put(p: string, f: File): void { files.set(p, f); if (kept(p)) keep("files", p, f); }
function drop(p: string): void { files.delete(p); if (kept(p)) keep("files", p); }

export function existsSync(path: string): boolean { const p = resolve(path); return files.has(p) || folders.has(p); }
export function mkdirSync(path: string, _o?: unknown): void { for (let p = resolve(path); !folders.has(p); p = dirname(p)) folders.add(p); }
export function mkdtempSync(prefix: string): string { const p = resolve(prefix + Math.random().toString(36).slice(2, 10)); mkdirSync(p); return p; }

export function readFileSync(path: string, as?: string | { encoding?: string }): Buffer | string {
  const { data } = need(path)[1], b = Buffer.from(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  return as ? b.toString("utf8") : b;
}
export function writeFileSync(path: string, data: Uint8Array | string, _o?: unknown): void {
  const p = resolve(path);
  if (!folders.has(dirname(p))) throw gone(p);
  // a copy of its own: what's written may be a small piece of something big
  put(p, { data: typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data), at: Date.now() });
}
export function copyFileSync(from: string, to: string): void { writeFileSync(to, need(from)[1].data); }
export function renameSync(from: string, to: string): void { const [p, f] = need(from); drop(p); put(resolve(to), f); }
export function unlinkSync(path: string): void { drop(need(path)[0]); }

export function rmSync(path: string, o: { recursive?: boolean; force?: boolean } = {}): void {
  const p = resolve(path), inside = `${p}/`;
  if (files.has(p)) { drop(p); return; }
  if (!folders.has(p)) { if (o.force) return; throw gone(p); }
  if (!o.recursive) throw new Error(`EISDIR: is a directory, '${p}'`);
  for (const f of [...files.keys()]) if (f.startsWith(inside)) drop(f);
  for (const d of [...folders]) if (d === p || d.startsWith(inside)) folders.delete(d);
}

export function readdirSync(path: string): string[] {
  const p = resolve(path), inside = p === "/" ? p : `${p}/`;
  if (!folders.has(p)) throw gone(p);
  const names = [...files.keys(), ...folders].filter((x) => x !== p && x.startsWith(inside)).map((x) => x.slice(inside.length).split("/")[0]!);
  return [...new Set(names)].sort();
}

export function statSync(path: string): { size: number; mtimeMs: number; isDirectory(): boolean; isFile(): boolean } {
  const p = resolve(path), f = files.get(p);
  if (!f && !folders.has(p)) throw gone(p);
  return { size: f?.data.length ?? 0, mtimeMs: f?.at ?? 0, isDirectory: () => !f, isFile: () => !!f };
}

/** Just enough of a stream to answer a request with. */
export function createReadStream(path: string, o: { start?: number; end?: number } = {}): { pipe(to: { end(b: Uint8Array): void }): void } {
  const { data } = need(path)[1];
  return { pipe: (to) => to.end(data.subarray(o.start ?? 0, (o.end ?? data.length - 1) + 1)) };
}
