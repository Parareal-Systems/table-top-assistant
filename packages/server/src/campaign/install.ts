// Turns a campaign into a world of its own: rules, maps, lore, people, heroes,
// the quest, and the pictures. Playing it again makes a fresh copy.

import { addItem, createCharacter, renameRefs, type LoreEntry, type MapDoc, type Npc, type QuestLine, type QuestNode, type Ruleset, type World } from "@tta/engine";
import type { Assets } from "../assets.ts";
import { newId, type Store } from "../db.ts";
import { buildMap, fullTriggers } from "./check.ts";
import { painted, type Campaign } from "./library.ts";
import type { CampaignData, CampaignScene } from "./types.ts";

/** Its own rules if it has any, or the base ones it names. */
export function campaignRules(store: Store, c: Campaign): Ruleset {
  if (!c.ruleset) {
    const rs = store.get<Ruleset>("ruleset", c.data.rulesetId);
    if (!rs) throw new Error(`the rule set "${c.data.rulesetId}" is missing`);
    return rs;
  }
  const id = `${c.key}-rules-${c.version}`;
  const have = store.get<Ruleset>("ruleset", id); // may have been edited here since
  if (have) return have;
  // rules of older builds go once no world plays by them
  const used = new Set(store.list<World>("world").map((w) => w.rulesetId));
  for (const old of store.list<Ruleset>("ruleset")) if (old.id.startsWith(`${c.key}-rules-`) && !used.has(old.id)) store.delete("ruleset", old.id);
  return store.put("ruleset", { ...structuredClone(c.ruleset), id } as Ruleset & { updated?: number });
}

/** Copies one of the campaign's pictures in as an asset of the world. */
export function addPicture(assets: Assets, c: Campaign, worldId: string, name: string): string | undefined {
  const p = c.picture(name);
  if (!p) return undefined;
  const [dir, key = "cover"] = name.split("/") as [string, string?];
  const fig = c.art.figures.find((f) => f.key === key);
  const kind = dir === "textures" ? "texture" as const : dir === "cover" ? "image" as const : "portrait" as const;
  return assets.addBuffer(p.data, p.ext, {
    worldId, kind, title: dir === "cover" ? "Cover" : dir === "tokens" ? `${key} (token)` : key, prompt: dir === "textures" ? c.art.textures[key] : dir === "cover" ? c.art.cover : fig?.subject,
    source: "forge", tags: [dir.replace(/s$/, ""), "campaign"], ref: dir === "textures" ? key : undefined, pack: name, from: c.key,
  }).id;
}

/** A world made from nothing starts with the ground and the creatures of the
 *  first of these campaigns, and what that one lacks from the next. */
export function borrowArt(assets: Assets, from: Campaign[], w: World, rs: Ruleset): void {
  const textures: Record<string, string> = {}, monsters: NonNullable<World["art"]>["monsters"] = {};
  for (const c of from) {
    for (const t of Object.keys(c.art.textures)) if (!textures[t] && painted(c, `textures/${t}`)) textures[t] = addPicture(assets, c, w.id, `textures/${t}`)!;
    for (const m of rs.bestiary ?? []) { const k = m.art ?? m.key; if (!monsters[m.key] && painted(c, `sprites/${k}`) && painted(c, `tokens/${k}`)) monsters[m.key] = { sprite: addPicture(assets, c, w.id, `sprites/${k}`), token: addPicture(assets, c, w.id, `tokens/${k}`) }; }
  }
  w.textures = { ...textures, ...w.textures };
  w.art = { ...w.art, monsters: { ...monsters, ...w.art?.monsters } };
}

/** The whole campaign as a world to change: nobody is playing it, and it isn't that campaign any more. */
export function copyCampaign(store: Store, assets: Assets, c: Campaign, about: Pick<World, "name"> & Partial<Pick<World, "tagline" | "tone" | "artDirection" | "seed">>): World {
  const { world } = installCampaign(store, assets, c);
  return store.put("world", { ...world, ...Object.fromEntries(Object.entries(about).filter(([, v]) => v)), campaign: undefined });
}

export function installCampaign(store: Store, assets: Assets, c: Campaign): { world: World; startMap: string } {
  const s = c.data, rs = campaignRules(store, c), worldId = newId("wd");
  const textures: Record<string, string> = {};
  for (const t of Object.keys(c.art.textures)) { const id = addPicture(assets, c, worldId, `textures/${t}`); if (id) textures[t] = id; }
  const pics = new Map<string, { sprite?: string; token?: string }>();
  for (const f of c.art.figures) pics.set(f.key, { sprite: addPicture(assets, c, worldId, `sprites/${f.key}`), token: addPicture(assets, c, worldId, `tokens/${f.key}`) });

  const n = store.list<World>("world").filter((w) => w.campaign?.key === c.key).length;
  const world: World = {
    id: worldId, name: n ? `${s.title} (${n + 1})` : s.title, tagline: s.tagline, rulesetId: rs.id, artDirection: c.art.artDirection, tone: s.tone, seed: s.seed,
    textures, flags: [], tales: s.tales, campaign: { key: c.key, version: c.version, title: s.title },
    art: { cover: addPicture(assets, c, worldId, "cover"), monsters: Object.fromEntries((rs.bestiary ?? []).map((b) => [b.key, pics.get(b.art ?? b.key) ?? {}])) },
    created: Date.now(), updated: 0,
  };

  const mapId = new Map(s.maps.map((m) => [m.key, newId("mp")])), npcId = new Map(s.npcs.map((x) => [x.key, newId("np")])), loreId = new Map(s.lore.map((l) => [l.key, newId("lo")]));
  const ref = (m: Map<string, string>) => (k: string) => m.get(k) ?? k;
  world.triggers = renameRefs(fullTriggers(s), { map: ref(mapId), npc: ref(npcId), lore: ref(loreId) });
  store.put("world", world);
  for (const m of s.maps) {
    const map = buildMap(m, worldId, rs);
    map.id = mapId.get(m.key)!;
    for (const t of map.tokens) { if (t.monster) t.image = world.art?.monsters[t.monster]?.token; if (t.npcId) { const k = t.npcId; t.npcId = npcId.get(k); t.image = pics.get(k)?.token; t.name = s.npcs.find((n) => n.key === k)?.name ?? t.name; } }
    store.put<MapDoc>("map", map);
  }
  for (const l of s.lore) store.put<LoreEntry>("lore", { id: loreId.get(l.key)!, worldId, title: l.title, category: l.category ?? "custom", keys: l.keys ?? [], tags: [l.category ?? "custom"], body: l.body, visibility: l.secret ? "dm" : "public", knownBy: (l.knownBy ?? []).map((k) => npcId.get(k)!), updated: 0 });
  for (const x of s.npcs) {
    const { key, knows, known, topics, shop, recruit, ...card } = x;
    const p = pics.get(key) ?? {};
    store.put<Npc>("npc", { ...card, id: npcId.get(key)!, worldId, knows: (knows ?? []).map((k) => loreId.get(k)!), stats: {}, tags: ["campaign"], known: !!known, topics, shop, recruit, sprite: p.sprite, portrait: p.sprite, token: p.token, updated: 0 });
  }
  for (const { key, color, items, coins, document, ...h } of s.heroes) {
    const p = pics.get(key) ?? {};
    const ch = document
      ? { ...structuredClone(document), id: newId("ch"), worldId, rulesetId: rs.id, kind: "pc" as const, npcId: undefined, playedBy: undefined, effects: undefined, created: Date.now() }
      : createCharacter(rs, { ...h, worldId, kind: "pc" }, newId("ch"));
    for (const it of items ?? []) addItem(rs, ch, typeof it === "string" ? it : it.item, typeof it === "string" ? 1 : it.qty ?? 1);
    for (const [k, v] of Object.entries(coins ?? {})) ch.coins[k] = (ch.coins[k] ?? 0) + v;
    store.put("character", { ...ch, sprite: p.sprite, token: p.token, color, inParty: false });
  }

  const depth = layers(s), row = new Map<number, number>();
  const node = (x: CampaignScene): QuestNode => {
    const d = depth.get(x.id) ?? 0, y = row.get(d) ?? 0;
    row.set(d, y + 1);
    return {
      id: x.id, type: x.type, title: x.title, text: x.text, dmNotes: x.dmNotes ?? "", npcIds: (x.npcs ?? []).map((k) => npcId.get(k)!), mapId: x.map ? mapId.get(x.map) : undefined, arriveAt: x.arriveAt, safe: x.safe,
      onEnter: { ...x.enter, revealLore: (x.enter?.revealLore ?? []).map((k) => loreId.get(k)!) }, checks: x.checks, encounter: x.encounter, x: x.x ?? 80 + d * 270, y: x.y ?? 80 + y * 190,
    };
  };
  store.put<QuestLine>("quest", {
    id: newId("qs"), worldId, title: s.quest.title, summary: s.quest.summary, nodes: s.quest.nodes.map(node),
    edges: s.quest.edges.map(([from, to, label, condition]) => ({ id: newId("qe"), from, to, label, condition: condition ?? "" })),
    state: { current: [], visited: [], status: "draft" }, updated: 0,
  });
  const start = s.quest.nodes.find((x) => x.type === "start")!;
  return { world, startMap: mapId.get(start.map ?? s.maps[0]?.key ?? "")! };
}

/** How many steps each scene is from the start, for laying out the graph. */
function layers(s: CampaignData): Map<string, number> {
  const start = s.quest.nodes.find((x) => x.type === "start")!.id;
  const d = new Map([[start, 0]]), queue = [start];
  while (queue.length) { const c = queue.shift()!; for (const [a, b] of s.quest.edges) if (a === c && !d.has(b)) { d.set(b, d.get(c)! + 1); queue.push(b); } }
  return d;
}
