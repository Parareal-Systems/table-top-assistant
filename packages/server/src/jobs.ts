// The forge queue. Jobs wait until the GPU is in forge mode, then run in
// stages, the way the asset engine prefers: every picture first (the image
// model loads once), then every mesh (the 3D model loads once).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Character, Npc, World } from "@tta/engine";
import { terrainByKey } from "@tta/engine";
import type { Forge, ImageKind } from "./adapters/forge.ts";
import type { Assets } from "./assets.ts";
import { newId, type Store } from "./db.ts";
import type { Resources } from "./resources.ts";

export interface Job {
  id: string;
  worldId: string;
  kind: "texture" | "portrait" | "creature" | "prop" | "mesh" | "cover";
  title: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  input: { subject?: string; terrainKey?: string; npcId?: string; charId?: string; /** Key of a creature in the rules. */ monster?: string; imageAssetId?: string; faces?: number };
  result?: { assetId?: string; note?: string };
  error?: string;
  log: string[];
  created: number;
  started?: number;
  finished?: number;
  updated: number;
}

export class Jobs {
  private store: Store;
  private forge: Forge;
  private assets: Assets;
  private resources: Resources;
  private working = false;
  private listeners: ((jobs: Job[]) => void)[] = [];
  /** Called when a job changes a world or an NPC, so rooms can refresh. */
  onApplied: (worldId: string, what: { npcId?: string; charId?: string; terrainKey?: string; monster?: string }) => void = () => {};

  constructor(store: Store, forge: Forge, assets: Assets, resources: Resources) {
    this.store = store;
    this.forge = forge;
    this.assets = assets;
    this.resources = resources;
    // jobs that were running when the server stopped go back in the queue
    for (const j of this.list()) if (j.status === "running") { j.status = "queued"; j.log.push("requeued after a restart"); this.store.put("job", j); }
  }

  onChange(l: (jobs: Job[]) => void): void { this.listeners.push(l); }
  private emit(): void { const all = this.list(); for (const l of this.listeners) l(all); }

  list(): Job[] {
    return this.store.list<Job>("job").sort((a, b) => a.created - b.created);
  }
  pending(): Job[] { return this.list().filter((j) => j.status === "queued"); }

  add(j: Pick<Job, "worldId" | "kind" | "title" | "input">): Job {
    const job: Job = { ...j, id: newId("jb"), status: "queued", log: [], created: Date.now(), updated: 0 };
    this.store.put("job", job);
    this.emit();
    if (this.resources.state.mode === "forge") void this.work();
    return job;
  }

  /** The picture on the start page once the world is packed. */
  private setCover(worldId: string, file: string, prompt?: string): string {
    const id = this.assets.addFile(file, { worldId, kind: "image", title: "Cover", prompt, source: prompt === undefined ? "upload" : this.forge.mock ? "mock" : "forge", tags: ["cover"] }).id;
    const w = this.store.get<World>("world", worldId)!;
    w.art = { monsters: {}, ...w.art, cover: id };
    this.store.put("world", w);
    this.onApplied(worldId, {});
    return id;
  }
  async ownCover(worldId: string, data: Buffer, ext: string): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), "tta-own-")), from = join(dir, `picture.${ext}`), to = join(dir, `${newId("own")}.jpg`);
    try { writeFileSync(from, data); await this.forge.toJpeg(from, to); return this.setCover(worldId, to); } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  /** Somebody's own picture of a person or a creature. The backdrop is cut away
   *  unless it's see-through already; a picture that can't be cut is used whole. */
  async ownPicture(worldId: string, ref: string, title: string, data: Buffer, ext: string, creature: boolean): Promise<{ sprite: string; token: string; cut: boolean }> {
    const dir = mkdtempSync(join(tmpdir(), "tta-own-")), file = join(dir, `picture.${ext}`), about = { worldId, kind: "portrait" as const, source: "upload" as const, ref };
    try {
      writeFileSync(file, data);
      try {
        const fig = await this.forge.cutout(file, newId("own"), () => undefined, dir, creature);
        return { sprite: this.assets.addFile(fig.sprite, { ...about, title, tags: ["sprite"] }).id, token: this.assets.addFile(fig.token, { ...about, title: `${title} (token)`, tags: ["token"] }).id, cut: true };
      } catch {
        const id = this.assets.addBuffer(data, ext, { ...about, title, tags: ["sprite"] }).id;
        return { sprite: id, token: id, cut: false };
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  cancel(id: string): void {
    const j = this.store.get<Job>("job", id);
    if (!j || j.status !== "queued") return;
    j.status = "cancelled";
    this.store.put("job", j);
    this.emit();
  }

  clearFinished(): void {
    for (const j of this.list()) if (j.status === "done" || j.status === "failed" || j.status === "cancelled") this.store.delete("job", j.id);
    this.emit();
  }

  retry(id: string): void {
    const j = this.store.get<Job>("job", id);
    if (!j || (j.status !== "failed" && j.status !== "cancelled")) return;
    j.status = "queued"; j.error = undefined; j.log.push("retry");
    this.store.put("job", j);
    this.emit();
    if (this.resources.state.mode === "forge") void this.work();
  }

  /** Runs the queue while in forge mode. Returns when it is empty. */
  async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      for (;;) {
        if (this.resources.state.mode !== "forge" || this.resources.busy) break;
        const queue = this.pending();
        if (!queue.length) break;
        const next = queue.find((j) => j.kind !== "mesh") ?? queue[0]!;
        await this.runOne(next);
      }
    } finally {
      this.working = false;
    }
  }

  private async runOne(j: Job): Promise<void> {
    j.status = "running";
    j.started = Date.now();
    this.store.put("job", j);
    this.emit();
    let lastEmit = 0;
    const onLine = (l: string) => {
      j.log.push(l);
      if (j.log.length > 80) j.log.splice(0, j.log.length - 80);
      if (Date.now() - lastEmit > 1000) { lastEmit = Date.now(); this.store.put("job", j); this.emit(); }
    };
    try {
      const world = this.store.get<World>("world", j.worldId);
      if (!world) throw new Error("its world was deleted");
      if (j.kind === "mesh") {
        const npc = j.input.npcId ? this.store.get<Npc>("npc", j.input.npcId) : undefined;
        const imgId = j.input.imageAssetId ?? npc?.sprite ?? npc?.portrait;
        const img = imgId ? this.assets.get(imgId) : undefined;
        if (!img) throw new Error("no portrait to build the mesh from: make a portrait first");
        if (!/\.(png|jpe?g|webp)$/i.test(img.file)) throw new Error("the portrait is a placeholder drawing; a mesh needs a generated portrait");
        const out = await this.forge.mesh(this.assets.path(img), `${j.id}`, onLine, this.assets.dir, j.input.faces);
        const asset = this.assets.addFile(out, { worldId: j.worldId, kind: "mesh", title: `${npc?.name ?? j.title} (mesh)`, source: "forge", tags: ["mesh"], ref: npc?.id });
        j.result = { assetId: asset.id };
        if (npc) { npc.mesh = asset.id; this.store.put("npc", npc); this.onApplied(j.worldId, { npcId: npc.id }); }
      } else if (j.kind === "cover") {
        const file = await this.forge.cover(j.input.subject ?? world.name, world.artDirection, j.id, onLine, this.assets.dir);
        j.result = { assetId: this.setCover(world.id, file, j.input.subject) };
      } else {
        const kind: ImageKind = j.kind;
        let subject = j.input.subject ?? j.title;
        let npc: Npc | undefined;
        if (kind === "portrait" && j.input.npcId) {
          npc = this.store.get<Npc>("npc", j.input.npcId);
          if (!npc) throw new Error("the NPC was deleted");
          subject ||= `${npc.name}, ${npc.role}. ${npc.appearance}`;
        }
        const hero = kind === "portrait" && j.input.charId ? this.store.get<Character>("character", j.input.charId) : undefined;
        if (kind === "portrait" && (npc || hero)) {
          // people get a transparent figure for conversations and a round token for the map
          const fig = await this.forge.figure("person", subject, world.artDirection, j.id, onLine, this.assets.dir);
          const add = (file: string, title: string, tag: string) => this.assets.addFile(file, { worldId: j.worldId, kind: "portrait", title, prompt: subject, source: this.forge.mock ? "mock" : "forge", tags: [tag], ref: npc?.id ?? hero?.id });
          const who = npc?.name ?? hero!.name, sprite = add(fig.sprite, who, "sprite").id, token = add(fig.token, `${who} (token)`, "token").id;
          j.result = { assetId: sprite };
          if (npc) { const n = this.store.get<Npc>("npc", npc.id)!; Object.assign(n, { sprite, token, portrait: sprite }); this.store.put("npc", n); this.onApplied(j.worldId, { npcId: n.id }); }
          if (hero) { const h = this.store.get<Character>("character", hero.id)!; Object.assign(h, { sprite, token, looks: [...(h.looks ?? (h.sprite ? [{ sprite: h.sprite, token: h.token }] : [])), { sprite, token }].slice(-12) }); this.store.put("character", h); this.onApplied(j.worldId, { charId: h.id }); }
          j.status = "done";
          return;
        }
        if (kind === "creature" && j.input.monster) {
          const fig = await this.forge.figure("creature", subject, world.artDirection, j.id, onLine, this.assets.dir);
          const add = (file: string, title: string, tag: string) => this.assets.addFile(file, { worldId: j.worldId, kind: "portrait", title, prompt: subject, source: this.forge.mock ? "mock" : "forge", tags: [tag, "creature"], ref: j.input.monster }).id;
          const sprite = add(fig.sprite, j.title, "sprite"), token = add(fig.token, `${j.title} (token)`, "token");
          j.result = { assetId: sprite };
          setMonsterArt(this.store, j.worldId, j.input.monster, { sprite, token });
          this.onApplied(j.worldId, { monster: j.input.monster });
          j.status = "done";
          return;
        }
        if (kind === "texture" && j.input.terrainKey && !j.input.subject) subject = terrainByKey(j.input.terrainKey)?.texturePrompt ?? j.input.terrainKey;
        const out = await this.forge.image(kind, subject, world.artDirection, j.id, onLine, this.assets.dir);
        const asset = this.assets.addFile(out, {
          worldId: j.worldId, kind: kind === "texture" ? "texture" : kind === "portrait" ? "portrait" : "image",
          title: j.title, prompt: subject, source: this.forge.mock ? "mock" : "forge", tags: [kind], ref: j.input.terrainKey ?? j.input.npcId,
        });
        j.result = { assetId: asset.id };
        if (kind === "texture" && j.input.terrainKey) {
          const w = this.store.get<World>("world", j.worldId)!;
          w.textures = { ...w.textures, [j.input.terrainKey]: asset.id };
          this.store.put("world", w);
          this.onApplied(j.worldId, { terrainKey: j.input.terrainKey });
        }
        if (npc) {
          const fresh = this.store.get<Npc>("npc", npc.id)!;
          fresh.portrait = asset.id;
          this.store.put("npc", fresh);
          this.onApplied(j.worldId, { npcId: npc.id });
        }
      }
      j.status = "done";
    } catch (e) {
      j.status = "failed";
      j.error = (e as Error).message;
      j.log.push(`failed: ${j.error}`);
    } finally {
      j.finished = Date.now();
      this.store.put("job", j);
      this.emit();
    }
  }
}

/** Gives a kind of creature a picture in one world, also where it already stands on a map. */
export function setMonsterArt(store: Store, worldId: string, key: string, art: { sprite?: string; token?: string }): void {
  const w = store.get<World>("world", worldId);
  if (!w) return;
  w.art = { ...w.art, monsters: { ...w.art?.monsters, [key]: { ...art } } };
  store.put("world", w);
}
