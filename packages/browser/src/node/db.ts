// The store of server/src/db.ts, kept by the browser instead of SQLite. Records
// are JSON here too, so everyone who asks gets a copy of their own.

import type { Kind, Store as Like } from "../../../server/src/db";
import { keep, readAll } from "../disk.ts";
import { randomBytes } from "./crypto.ts";

interface Row { worldId: string | null; json: string; updated: number; /** Which of two from the same moment came last. */ n: number }
type Doc = { id: string; worldId?: string; updated?: number };

export class Store implements Pick<Like, keyof Like> {
  private rows = new Map<string, Map<string, Row>>();
  private n = 0;

  static async open(): Promise<Store> {
    const s = new Store(), all = await readAll<Omit<Row, "n">>("docs");
    for (const [k, r] of all.sort((a, b) => a[1].updated - b[1].updated)) s.of(k[0] as Kind).set(k[1]!, { ...r, n: ++s.n });
    return s;
  }
  private of(kind: Kind): Map<string, Row> { let m = this.rows.get(kind); if (!m) this.rows.set(kind, (m = new Map())); return m; }

  get<T>(kind: Kind, id: string): T | undefined { const r = this.of(kind).get(id); return r && (JSON.parse(r.json) as T); }
  list<T>(kind: Kind, worldId?: string): T[] {
    return [...this.of(kind).values()].filter((r) => worldId === undefined || r.worldId === worldId).sort((a, b) => b.updated - a.updated || b.n - a.n).map((r) => JSON.parse(r.json) as T);
  }
  put<T extends Doc>(kind: Kind, doc: T): T {
    if (!doc.id) doc.id = newId(kind.slice(0, 2));
    doc.updated = Date.now();
    const r = { worldId: doc.worldId ?? null, json: JSON.stringify(doc), updated: doc.updated };
    this.of(kind).set(doc.id, { ...r, n: ++this.n });
    keep("docs", [kind, doc.id], r);
    return doc;
  }
  delete(kind: Kind, id: string): boolean { const had = this.of(kind).delete(id); if (had) keep("docs", [kind, id]); return had; }
  deleteWorld(worldId: string): number {
    let n = 0;
    for (const [kind, m] of this.rows) for (const [id, r] of [...m]) if (r.worldId === worldId) { this.delete(kind as Kind, id); n++; }
    return n;
  }
  meta<T>(key: string, value?: T): T | undefined {
    if (value !== undefined) { this.put("meta", { id: key, value } as { id: string; value: T }); return value; }
    return this.get<{ value: T }>("meta", key)?.value;
  }
  close(): void { /* nothing is open */ }
}

export function newId(prefix = ""): string { return `${prefix}${Date.now().toString(36)}${randomBytes(5).toString("hex")}`; }
