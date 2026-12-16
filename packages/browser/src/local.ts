// Asks the server's router without a network in between: a request and a
// response that have just the parts its handlers touch.

import { Buffer } from "buffer";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Router } from "../../server/src/http.ts";

class Answer {
  status = 200;
  headers = new Headers();
  headersSent = false;
  writableEnded = false;
  body: Uint8Array<ArrayBuffer> = new Uint8Array();
  setHeader(k: string, v: string | number): void { this.headers.set(k, String(v)); }
  writeHead(status: number, headers: Record<string, string | number> = {}): this { this.status = status; for (const [k, v] of Object.entries(headers)) this.setHeader(k, v); this.headersSent = true; return this; }
  end(b?: Uint8Array | string): void { if (b !== undefined) this.body = typeof b === "string" ? new TextEncoder().encode(b) : b as Uint8Array<ArrayBuffer>; this.headersSent = this.writableEnded = true; }
}

function request(method: string, url: string, headers: Record<string, string>, body: Uint8Array): IncomingMessage {
  return {
    method, url, headers, socket: { remoteAddress: "127.0.0.1" },
    on(what: string, f: (b?: Uint8Array) => void) { if (what === "data" && body.length) queueMicrotask(() => f(body)); if (what === "end") queueMicrotask(() => f()); return this; },
    destroy() {},
  } as unknown as IncomingMessage;
}

export async function ask(api: Router, path: string, init: RequestInit = {}): Promise<Response> {
  const b = init.body, body = typeof b === "string" ? Buffer.from(b) : b instanceof Blob ? Buffer.from(await b.arrayBuffer()) : Buffer.alloc(0);
  const res = new Answer(), headers = Object.fromEntries([...new Headers(init.headers)]);
  if (!(await api.handle(request(init.method ?? "GET", path, headers, body), res as unknown as ServerResponse))) { res.writeHead(404, { "Content-Type": "application/json" }); res.end(`{"error":"no such endpoint"}`); }
  return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: res.headers });
}

/** A file the API serves, as an address for an <img>. What's behind one of these
 *  paths never changes (a new picture is a new one), so each is made once. */
const made = new Map<string, string>();
export function fileOf(api: Router, path: string): string {
  const have = made.get(path);
  if (have) return have;
  const at = new URL(path, "http://x"), m = api.match("GET", at.pathname);
  if (!m) return "";
  const req = request("GET", path, {}, new Uint8Array()), res = new Answer();
  try { void m.handler({ req, res: res as unknown as ServerResponse, params: m.params, query: at.searchParams, body: async () => ({}), local: true }); } catch { return ""; }
  if (!res.writableEnded || res.status !== 200) return "";
  const url = URL.createObjectURL(new Blob([res.body], { type: res.headers.get("content-type") ?? "" }));
  made.set(path, url);
  return url;
}
