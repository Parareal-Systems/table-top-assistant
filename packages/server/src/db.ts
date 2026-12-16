// A small document store on SQLite (node:sqlite, no native build step).
//
// Every record is a JSON document with a kind, an id and an optional world id,
// which keeps export and import simple: a world bundle is just its documents.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";

export type Kind = "world" | "ruleset" | "lore" | "npc" | "character" | "map" | "quest" | "asset" | "job" | "room" | "transcript" | "meta";

export class Store {
  private db: DatabaseSync;
  constructor(file: string) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS docs (
        kind TEXT NOT NULL,
        id TEXT NOT NULL,
        world_id TEXT,
        json TEXT NOT NULL,
        updated INTEGER NOT NULL,
        PRIMARY KEY (kind, id)
      );
      CREATE INDEX IF NOT EXISTS docs_world ON docs (kind, world_id);
    `);
  }

  get<T>(kind: Kind, id: string): T | undefined {
    const row = this.db.prepare("SELECT json FROM docs WHERE kind = ? AND id = ?").get(kind, id) as { json: string } | undefined;
    return row ? (JSON.parse(row.json) as T) : undefined;
  }

  list<T>(kind: Kind, worldId?: string): T[] {
    const rows = (worldId === undefined
      ? this.db.prepare("SELECT json FROM docs WHERE kind = ? ORDER BY updated DESC").all(kind)
      : this.db.prepare("SELECT json FROM docs WHERE kind = ? AND world_id = ? ORDER BY updated DESC").all(kind, worldId)) as { json: string }[];
    return rows.map((r) => JSON.parse(r.json) as T);
  }

  put<T extends { id: string; worldId?: string; updated?: number }>(kind: Kind, doc: T): T {
    if (!doc.id) doc.id = newId(kind.slice(0, 2));
    doc.updated = Date.now();
    this.db.prepare("INSERT INTO docs (kind, id, world_id, json, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET world_id = excluded.world_id, json = excluded.json, updated = excluded.updated")
      .run(kind, doc.id, doc.worldId ?? null, JSON.stringify(doc), doc.updated);
    return doc;
  }

  delete(kind: Kind, id: string): boolean {
    return Number(this.db.prepare("DELETE FROM docs WHERE kind = ? AND id = ?").run(kind, id).changes) > 0;
  }

  deleteWorld(worldId: string): number {
    return Number(this.db.prepare("DELETE FROM docs WHERE world_id = ?").run(worldId).changes);
  }

  meta<T>(key: string, value?: T): T | undefined {
    if (value !== undefined) { this.put("meta", { id: key, value } as { id: string; value: T }); return value; }
    return this.get<{ value: T }>("meta", key)?.value;
  }

  close(): void { this.db.close(); }
}

export function newId(prefix = ""): string {
  return `${prefix}${Date.now().toString(36)}${randomBytes(5).toString("hex")}`;
}
