// Generated and uploaded files: textures, portraits, meshes, cached NPC audio.

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { MIME } from "./http.ts";
import { newId, type Store } from "./db.ts";

export interface AssetDoc {
  id: string;
  worldId?: string;
  kind: "texture" | "portrait" | "mesh" | "image" | "audio" | "upload";
  file: string;
  mime: string;
  title: string;
  prompt?: string;
  source: "forge" | "mock" | "upload" | "parley";
  tags: string[];
  /** What it was made for: a terrain key, an NPC id. */
  ref?: string;
  /** Where it sits in the campaign bundle it came from ("sprites/tamsin"), and which one that is. */
  pack?: string;
  from?: string;
  updated: number;
}

export class Assets {
  dir: string;
  private store: Store;
  constructor(store: Store, dataDir: string) {
    this.store = store;
    this.dir = join(dataDir, "assets");
    mkdirSync(this.dir, { recursive: true });
  }

  path(a: AssetDoc): string { return join(this.dir, a.file); }
  get(id: string): AssetDoc | undefined { return this.store.get<AssetDoc>("asset", id); }

  /** A picture as bytes, with what it was painted from. Nothing when its file is gone. */
  read(a: AssetDoc): { data: Buffer; ext: string; prompt?: string } | undefined { return existsSync(this.path(a)) ? { data: readFileSync(this.path(a)), ext: extname(a.file), prompt: a.prompt } : undefined; }

  addFile(src: string, meta: Omit<AssetDoc, "id" | "file" | "mime" | "updated">): AssetDoc {
    const id = newId("as");
    const ext = extname(src).toLowerCase() || ".bin";
    const file = `${id}${ext}`;
    copyFileSync(src, join(this.dir, file));
    return this.store.put("asset", { ...meta, id, file, mime: MIME[ext] ?? "application/octet-stream", updated: 0 });
  }

  addBuffer(buf: Buffer, ext: string, meta: Omit<AssetDoc, "id" | "file" | "mime" | "updated">): AssetDoc {
    const id = newId("as");
    const e = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
    const file = `${id}${e}`;
    writeFileSync(join(this.dir, file), buf);
    return this.store.put("asset", { ...meta, id, file, mime: MIME[e] ?? "application/octet-stream", updated: 0 });
  }

  remove(id: string): void {
    const a = this.get(id);
    if (!a) return;
    const p = this.path(a);
    if (existsSync(p)) rmSync(p);
    this.store.delete("asset", id);
  }
}
