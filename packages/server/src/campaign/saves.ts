// A campaign's state as one JSON file: the world as it stands now, the party,
// the maps with their fog and opened chests, the story so far, and the table.
// Pictures that come from the campaign's bundle are stored by name, so the save
// stays small and the two files belong together. Pictures from anywhere else go
// into the save itself.

import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { readRulesetFile, type Character, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Ruleset, type World } from "@tta/engine";
import type { AssetDoc, Assets } from "../assets.ts";
import { MIME } from "../http.ts";
import { newId, type Store } from "../db.ts";
import type { RoomDoc } from "../rooms.ts";
import { addPicture } from "./install.ts";
import type { Campaign } from "./library.ts";

export const SAVE_FORMAT = "tta-save";

export interface WorldBundle { world: World; ruleset?: Ruleset; lore?: LoreEntry[]; npcs?: Npc[]; maps?: MapDoc[]; quests?: QuestLine[]; characters?: Character[] }
export interface SaveFile extends WorldBundle {
  format: typeof SAVE_FORMAT;
  formatVersion: 1;
  saved: string;
  label: string;
  campaign: { key: string; version: string; title: string };
  summary: { scene: string; heroes: string[]; mode: string };
  ruleset: Ruleset;
  room: Pick<RoomDoc, "id" | "name" | "mode" | "pin" | "mapId" | "members" | "log" | "initiative" | "npcChats" | "chatsAt" | "scene" | "vision" | "fight" | "losses" | "lobby">;
  /** Painted during play or borrowed, so not in the bundle. */
  pictures: Record<string, { kind: AssetDoc["kind"]; title: string; ext: string; data: string; ref?: string }>;
}

export function worldBundle(store: Store, w: World): WorldBundle {
  return {
    world: w, ruleset: store.get<Ruleset>("ruleset", w.rulesetId),
    lore: store.list<LoreEntry>("lore", w.id), npcs: store.list<Npc>("npc", w.id).map((n) => ({ ...n, parleyId: undefined, parleyScenarioId: undefined })),
    maps: store.list<MapDoc>("map", w.id), quests: store.list<QuestLine>("quest", w.id), characters: store.list<Character>("character", w.id),
  };
}

/** Rewrites every string in a document, keys included. */
function walk<T>(x: T, f: (s: string) => string): T {
  if (typeof x === "string") return f(x) as T;
  if (Array.isArray(x)) return x.map((v) => walk(v, f)) as T;
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [f(k), walk(v, f)])) as T;
  return x;
}

const ASSET = /^as[0-9a-z]{16,20}$/, BIGGEST = 6 << 20;

export function makeSave(store: Store, assets: Assets, r: RoomDoc, label: string): SaveFile {
  const w = store.get<World>("world", r.worldId)!, b = worldBundle(store, w);
  const pictures: SaveFile["pictures"] = {};
  const name = (s: string): string => {
    if (!ASSET.test(s)) return s;
    const a = assets.get(s);
    if (!a) return s;
    if (a.pack && a.from === w.campaign?.key) return `pack:${a.pack}`;
    if (!(s in pictures) && /^(texture|portrait|image|upload)$/.test(a.kind) && existsSync(assets.path(a))) {
      const data = readFileSync(assets.path(a));
      if (data.length <= BIGGEST) pictures[s] = { kind: a.kind, title: a.title, ext: extname(a.file), data: data.toString("base64"), ...(a.ref ? { ref: a.ref } : {}) };
    }
    return s;
  };
  const q = b.quests!.find((x) => x.state.status === "active") ?? b.quests!.find((x) => x.state.status !== "draft");
  const scene = q?.nodes.find((n) => q.state.current.includes(n.id))?.title ?? "";
  const { id, name: rn, mode, pin, mapId, members, log, initiative, npcChats, chatsAt, scene: sc, vision, fight, losses, lobby } = r;
  const doc = walk({
    ...b,
    room: { id, name: rn, mode, pin, mapId, members: members.map((m) => ({ ...m, online: false })), log: log.slice(-250).map((e) => ({ ...e, audio: undefined })), initiative, npcChats, chatsAt, scene: sc, vision, fight, losses, lobby },
  }, name);
  return {
    format: SAVE_FORMAT, formatVersion: 1, saved: new Date().toISOString(), label,
    campaign: w.campaign ?? { key: "", version: "", title: w.name },
    summary: { scene: scene || "Before the story begins", heroes: b.characters!.filter((c) => c.inParty).map((c) => `${c.name}, level ${c.level}`), mode: r.mode },
    ...doc, ruleset: b.ruleset!, pictures,
  };
}

/** Puts a saved or exported world in as a new one, with fresh ids everywhere so
 *  that reading a file twice makes two worlds. */
export function importBundle(store: Store, b: WorldBundle): { world: World; rename: <T>(x: T) => T } {
  if (!b.world || typeof b.world !== "object") throw new Error("there is no world in that file");
  const lists = { lore: b.lore ?? [], npcs: b.npcs ?? [], maps: b.maps ?? [], quests: b.quests ?? [], characters: b.characters ?? [] };
  for (const [k, l] of Object.entries(lists)) if (!Array.isArray(l) || l.some((x) => !x || typeof x !== "object" || typeof x.id !== "string")) throw new Error(`its ${k} can't be read`);
  let rsId = String(b.world.rulesetId);
  if (b.ruleset) {
    const have = store.get<Ruleset>("ruleset", b.ruleset.id);
    if (have && same(have, b.ruleset)) rsId = have.id;
    else {
      const rs = structuredClone(readRulesetFile(b.ruleset));
      if (have) rs.id = `${rs.id}-${Date.now().toString(36)}`;
      store.put("ruleset", rs as Ruleset & { updated?: number });
      rsId = rs.id;
    }
  }
  if (!store.get("ruleset", rsId)) throw new Error("the world's rule set is not included and not installed");

  const ids = new Map<string, string>([[String(b.world.id), newId("wd")]]);
  for (const [l, p] of [[lists.lore, "lo"], [lists.npcs, "np"], [lists.maps, "mp"], [lists.quests, "qs"], [lists.characters, "ch"]] as const) for (const x of l) ids.set(x.id, newId(p));
  // ids also turn up inside others ("scene-np1a2b..."), and as keys
  const rename = <T>(x: T): T => walk(x, (s) => ids.get(s) ?? (s.length < 80 ? s.replace(/[a-z]{2}[0-9a-z]{18}/g, (m) => ids.get(m) ?? m) : s));
  const names = new Set(store.list<World>("world").map((x) => x.name));
  let name = String(b.world.name || "Imported world").replace(/ \(\d+\)$/, "");
  if (names.has(name)) { let i = 2; while (names.has(`${name} (${i})`)) i++; name = `${name} (${i})`; }
  const pic = (id?: string) => (id && store.get("asset", id) ? id : undefined); // pictures stay on the machine that painted them
  const w = rename(b.world);
  const world: World = { ...w, name, rulesetId: rsId, textures: keep(w.textures, pic), ...(w.art ? { art: { cover: pic(w.art.cover), monsters: Object.fromEntries(Object.entries(w.art.monsters ?? {}).map(([k, v]) => [k, { sprite: pic(v?.sprite), token: pic(v?.token) }])) } } : {}) };
  for (const l of lists.lore) store.put("lore", { ...rename(l), worldId: world.id });
  for (const n of lists.npcs) { const x = rename(n); store.put("npc", { ...x, worldId: world.id, parleyId: undefined, parleyScenarioId: undefined, portrait: pic(x.portrait), sprite: pic(x.sprite), token: pic(x.token), mesh: pic(x.mesh) }); }
  for (const c of lists.characters) { const x = rename(c); store.put("character", { ...x, worldId: world.id, rulesetId: rsId, sprite: pic(x.sprite), token: pic(x.token), looks: x.looks?.filter((l) => pic(l.sprite)), draft: x.draft && { was: x.draft.was && { ...x.draft.was, worldId: world.id, rulesetId: rsId, sprite: pic(x.draft.was.sprite), token: pic(x.draft.was.token) } } }); }
  for (const m of lists.maps) { const x = rename(m); store.put("map", { ...x, worldId: world.id, tokens: (x.tokens ?? []).map((t) => ({ ...t, image: pic(t.image) })) }); }
  for (const q of lists.quests) store.put("quest", { ...rename(q), worldId: world.id });
  return { world: store.put("world", world), rename };
}

const keep = (t: Record<string, string> | undefined, pic: (id?: string) => string | undefined) => Object.fromEntries(Object.entries(t ?? {}).filter(([, id]) => pic(id)));
const same = (a: Ruleset, b: Ruleset) => JSON.stringify({ ...a, updated: 0 }) === JSON.stringify({ ...b, updated: 0 });

export function readSave(data: unknown): SaveFile {
  const s = data as SaveFile;
  if (!s || s.format !== SAVE_FORMAT) throw new Error("That isn't a saved campaign");
  if (s.formatVersion !== 1) throw new Error("That save was made by a newer version of this app");
  if (!s.world || !s.ruleset || !s.room || !Array.isArray(s.room.members) || !Array.isArray(s.room.log)) throw new Error("That save is damaged");
  return s;
}

/** The world and the table of a save, ready to play on. The bundle supplies
 *  the pictures; without it the game still works, with plain tokens. */
export function loadSave(store: Store, assets: Assets, file: SaveFile, c: Campaign | undefined): { world: World; room: SaveFile["room"]; missing: number } {
  const put = new Map<string, string | undefined>();
  let missing = 0;
  const made: string[] = [];
  const picture = (s: string): string => {
    const packed = s.startsWith("pack:");
    if (!packed && !(ASSET.test(s) && file.pictures && Object.hasOwn(file.pictures, s))) return s;
    if (!put.has(s)) {
      let id: string | undefined;
      if (packed) id = c && addPicture(assets, c, "", s.slice(5));
      else {
        const p = file.pictures[s]!, ext = String(p.ext).toLowerCase();
        if (/^\.(webp|png|jpe?g|svg)$/.test(ext) && MIME[ext]) id = assets.addBuffer(Buffer.from(String(p.data), "base64"), ext, { worldId: "", kind: /^(texture|portrait|image|upload)$/.test(p.kind) ? p.kind : "image", title: String(p.title).slice(0, 120), source: "upload", tags: ["save"], ref: p.ref }).id;
      }
      if (id) made.push(id); else missing++;
      put.set(s, id);
    }
    return put.get(s) ?? "";
  };
  const { room, world, ruleset, lore, npcs, maps, quests, characters } = file;
  try {
    const b = walk({ room, world, lore, npcs, maps, quests, characters }, picture);
    const { world: w, rename } = importBundle(store, { ...b, ruleset });
    for (const id of made) store.put("asset", { ...assets.get(id)!, worldId: w.id });
    return { world: w, room: rename(b.room), missing };
  } catch (e) {
    for (const id of made) assets.remove(id);
    throw e;
  }
}
