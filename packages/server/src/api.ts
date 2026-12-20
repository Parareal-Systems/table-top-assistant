// The REST API used by the workshop (world building) pages. Everything here is
// for the host or a DM: requests from this machine are trusted, others need the
// host key. Players only use the WebSocket table, which filters what they see.

import {
  BUILTIN_RULESETS, MAP_KINDS, TERRAIN, checkQuest, createCharacter, createRng, exportRuleset, generateMap, knowsCalling, randomSeed, readRulesetFile, roll,
  simulate, validateRuleset, type Character, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Ruleset, type Trigger, type World,
} from "@tta/engine";
import { existsSync, readFileSync } from "node:fs";
import { isTextKind, justText, lorePrompt, questPrompt, rewritePrompt, talesPrompt, type Llm } from "./adapters/llm.ts";
import { fitTrigger, triggerPrompt } from "./campaign/draft.ts";
import type { Forge } from "./adapters/forge.ts";
import type { Parley } from "./adapters/parley.ts";
import type { Assets, AssetDoc } from "./assets.ts";
import type { Config } from "./config.ts";
import type { Change, Connecting } from "./connections.ts";
import { newId, type Store } from "./db.ts";
import { HttpError, MIME, Router, readRaw, sendFile, type Ctx } from "./http.ts";
import { setMonsterArt, type Jobs, type Job } from "./jobs.ts";
import { worldBrief, type NpcService } from "./npcs.ts";
import type { Resources } from "./resources.ts";
import type { Hub } from "./rooms.ts";
import { borrowArt, campaignRules, copyCampaign, installCampaign } from "./campaign/install.ts";
import { bare, bring, bundleGoods, plan, shelf, worldGoods, type Goods, type Want } from "./campaign/bring.ts";
import { PARTS_EXT, packParts, readParts } from "./campaign/parts.ts";
import { heroSubject } from "./campaign/folder.ts";
import { exportWorld, freshCopy, type ExportOptions } from "./campaign/export.ts";
import { PACKAGE_EXT, baseRules, openPackage, packCampaign, type Campaign, type Library } from "./campaign/library.ts";
import { importBundle, loadSave, readSave, worldBundle, type WorldBundle } from "./campaign/saves.ts";
import { EFFECTS, shared } from "./voices.ts";

export interface Deps {
  cfg: Config; connections: Connecting; forge: Forge; store: Store; parley: Parley; llm: Llm; npcs: NpcService; resources: Resources; jobs: Jobs; assets: Assets; hub: Hub; library: Library; hostKey: string;
}

const VERSION = "0.1.0";
const BUNDLE_FORMAT = "tta-world";

export function buildApi(d: Deps): Router {
  const { store, hub } = d;
  const r = new Router();

  const host = (ctx: Ctx) => {
    if (ctx.local) return;
    const auth = ctx.req.headers.authorization ?? "";
    const key = auth.startsWith("Bearer ") ? auth.slice(7) : String(ctx.req.headers["x-tta-key"] ?? "");
    if (key && key === d.hostKey) return;
    throw new HttpError(401, "This needs the host key (printed when the server starts, and in data/host-key.txt)");
  };
  const H = (fn: (ctx: Ctx) => unknown) => (ctx: Ctx) => { host(ctx); return fn(ctx); };
  const world = (id: string): World => {
    const w = store.get<World>("world", id);
    if (!w) throw new HttpError(404, "no such world");
    return w;
  };
  const doc = <T>(kind: Parameters<Store["get"]>[0], id: string): T => {
    const x = store.get<T>(kind, id);
    if (!x) throw new HttpError(404, `no such ${kind}`);
    return x;
  };
  /** What went wrong is the caller's to fix, so they get told. */
  const asked = <T>(f: () => T, status = 400): T => { try { return f(); } catch (e) { throw e instanceof HttpError ? e : new HttpError(status, (e as Error).message); } };
  const body = async <T>(ctx: Ctx) => (await ctx.body()) as T;

  /** A picture somebody made themselves, sent as a data: URL. */
  const upload = async (ctx: Ctx): Promise<[Buffer, string]> => {
    const b = await body<{ data: string }>(ctx), m = /^data:image\/(png|webp|jpeg);base64,(.*)$/.exec(b.data ?? "");
    if (!m) throw new HttpError(400, "send a PNG, WebP or JPEG picture");
    return [Buffer.from(m[2]!, "base64"), m[1] === "jpeg" ? "jpg" : m[1]!];
  };
  const picture = async (ctx: Ctx, worldId: string, ref: string, title: string, creature: boolean) => d.jobs.ownPicture(worldId, ref, title, ...(await upload(ctx)), creature);

  // ---------------------------------------------------------------- status

  r.get("/api/health", () => ({ ok: true, version: VERSION }));
  r.get("/api/session", (ctx) => {
    let ok = ctx.local;
    try { host(ctx); ok = true; } catch { /* not host */ }
    return { host: ok, local: ctx.local, only: d.cfg.only, meshes: !d.forge.byUrl, other: d.cfg.only === "play" ? d.cfg.createUrl : d.cfg.only === "create" ? d.cfg.playUrl : "" };
  });
  r.get("/api/status", H(() => ({ resources: d.resources.state, jobs: d.jobs.list(), forgeMode: d.cfg.forge.mode, parleyUrl: d.cfg.parley.url })));
  r.get("/api/connections", H(() => d.connections.view()));
  r.put("/api/connections", H(async (ctx) => {
    if (d.resources.busy) throw new HttpError(409, "The table is switching modes. Wait a moment, then connect");
    const change = await body<Change>(ctx);
    // only another ComfyUI pulls the rug from under a picture being painted
    if (change.comfy !== undefined && d.jobs.list().some((j) => j.status === "running")) throw new HttpError(409, "Something is being painted. Wait until it's done, then connect another ComfyUI");
    const was = d.cfg.parley.enabled ? d.cfg.parley.url : "";
    // the old Parley gets back what it lent, before it's out of reach
    if (change.parley !== undefined) await d.resources.letGo(d.jobs.pending().length > 0);
    await d.connections.change(change);
    if ((d.cfg.parley.enabled ? d.cfg.parley.url : "") !== was) { hub.hangUp(); d.npcs.moved(); }
    d.parley.moved();
    await d.resources.moved();
    return d.connections.view();
  }));
  r.post("/api/parley/model", H(async (ctx) => {
    const { model } = await body<{ model?: unknown }>(ctx);
    if (typeof model !== "string" || !model.trim()) throw new HttpError(400, "Say which model");
    try { await d.resources.loadModel(model.trim()); }
    catch (e) { const s = (e as { status?: number }).status ?? 0; throw new HttpError(s >= 400 && s < 500 && s !== 401 ? s : 502, (e as Error).message); }
    return d.resources.state;
  }));
  r.post("/api/resources/refresh", H(async () => { await d.resources.refresh(); return d.resources.state; }));
  r.post("/api/resources/mode", H(async (ctx) => {
    const b = await body<{ mode: string }>(ctx);
    const target = b.mode === "forge" ? "forge" : "table";
    void d.resources.switchTo(target, "switched from the workshop").then(() => (target === "forge" ? hub.runForge() : undefined));
    return d.resources.state;
  }));
  r.get("/api/llm/status", H(() => d.llm.available()));

  // ---------------------------------------------------------------- rule sets

  r.get("/api/rulesets", H(() => store.list<Ruleset>("ruleset").map((x) => ({ id: x.id, name: x.name, style: x.style, version: x.version, description: x.description, builtin: BUILTIN_RULESETS.some((b) => b.id === x.id), license: x.license }))));
  r.get("/api/rulesets/:id", H((ctx) => doc<Ruleset>("ruleset", ctx.params.id!)));
  r.get("/api/rulesets/:id/export", H((ctx) => {
    const rs = doc<Ruleset>("ruleset", ctx.params.id!);
    ctx.res.setHeader("Content-Disposition", `attachment; filename="${rs.id}.ruleset.json"`);
    return exportRuleset(rs);
  }));
  r.post("/api/rulesets/validate", H(async (ctx) => validateRuleset(await ctx.body())));
  r.post("/api/rulesets", H(async (ctx) => {
    let rs: Ruleset;
    try { rs = readRulesetFile(await ctx.body()); } catch (e) { throw new HttpError(400, (e as Error).message); }
    if (store.get("ruleset", rs.id)) rs = { ...rs, id: `${rs.id}-${Date.now().toString(36)}`, name: `${rs.name} (imported)` };
    return store.put("ruleset", rs as Ruleset & { updated?: number });
  }));
  r.put("/api/rulesets/:id", H(async (ctx) => {
    const old = doc<Ruleset>("ruleset", ctx.params.id!);
    const next = (await ctx.body()) as Ruleset;
    next.id = old.id;
    const v = validateRuleset(next);
    if (!v.ok) throw new HttpError(400, v.errors.join("; "));
    // CC-BY needs changes to licensed material marked
    if (old.license === "CC-BY-4.0" && !/modified/i.test(next.attribution ?? "")) next.attribution = `${next.attribution ?? ""} Modified with Table Top Assistant.`.trim();
    store.put("ruleset", next as Ruleset & { updated?: number });
    for (const w of store.list<World>("world").filter((x) => x.rulesetId === old.id)) hub.worldChanged(w.id, ["ruleset"]);
    return { ruleset: next, warnings: v.warnings };
  }));
  r.post("/api/rulesets/:id/fork", H(async (ctx) => {
    const src = doc<Ruleset>("ruleset", ctx.params.id!);
    const b = await body<{ name?: string }>(ctx);
    const copy: Ruleset = { ...structuredClone(src), id: `${src.id}-${Date.now().toString(36)}`, name: b.name || `${src.name} (house rules)` };
    return store.put("ruleset", copy as Ruleset & { updated?: number });
  }));
  r.post("/api/rulesets/:id/reset", H((ctx) => {
    const b = BUILTIN_RULESETS.find((x) => x.id === ctx.params.id);
    if (!b) throw new HttpError(400, "only built-in rule sets can be reset");
    return store.put("ruleset", structuredClone(b) as Ruleset & { updated?: number });
  }));
  r.del("/api/rulesets/:id", H((ctx) => {
    const used = store.list<World>("world").filter((w) => w.rulesetId === ctx.params.id);
    if (used.length) throw new HttpError(409, `in use by ${used.map((w) => w.name).join(", ")}`);
    store.delete("ruleset", ctx.params.id!);
  }));

  // ---------------------------------------------------------------- dice playground

  r.post("/api/dice/roll", H(async (ctx) => {
    const b = await body<{ notation: string }>(ctx);
    try { return roll(String(b.notation ?? "")); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }));
  r.post("/api/dice/simulate", H(async (ctx) => {
    const b = await body<{ rulesetId: string; key: string; input: Record<string, unknown>; field: string; samples?: number }>(ctx);
    const rs = doc<Ruleset>("ruleset", b.rulesetId);
    const def = rs.resolutions.find((x) => x.key === b.key);
    if (!def) throw new HttpError(404, "no such resolution");
    return simulate(def, b.input ?? {}, b.field || "damage", Math.min(20000, b.samples ?? 3000));
  }));

  // ---------------------------------------------------------------- worlds

  r.get("/api/worlds", H(() => store.list<World>("world").filter((w) => !w.testOf)));
  /** A new world, built on a campaign: with its rules, ground and creatures, or
   *  with everything in it. Without one it gets just the rules, and the pictures
   *  of whichever campaign suits them. */
  r.post("/api/worlds", H(async (ctx) => {
    const b = await body<Partial<World> & { from?: string; copy?: boolean }>(ctx), name = (b.name || "Untitled world").slice(0, 80), from = b.from ? campaign(b.from) : undefined;
    if (from && b.copy) return asked(() => copyCampaign(store, d.assets, from, { ...pick(b, ["tagline", "tone", "artDirection", "seed"]), name }));
    const rs = (b.rulesetId ? store.get<Ruleset>("ruleset", b.rulesetId) : from && asked(() => campaignRules(store, from))) ?? store.list<Ruleset>("ruleset")[0];
    if (!rs) throw new HttpError(400, "no rule set to use");
    const look = from ?? d.library.look(baseRules(rs).id);
    const w = store.put<World>("world", {
      id: newId("wd"), name, tagline: b.tagline ?? "", rulesetId: rs.id,
      artDirection: b.artDirection || (look?.art.artDirection ?? ""), tone: b.tone || (from?.data.tone ?? rs.npcFlavor?.tone ?? ""), seed: b.seed || randomSeed(),
      textures: {}, flags: [], tales: [], created: Date.now(), updated: 0,
    });
    if (look) { borrowArt(d.assets, d.library.alike(look), w, rs); store.put("world", w); }
    return w;
  }));
  r.get("/api/worlds/:id", H((ctx) => world(ctx.params.id!)));
  r.put("/api/worlds/:id", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<Partial<World>>(ctx);
    const next: World = { ...w, ...pick(b, ["name", "tagline", "rulesetId", "artDirection", "tone", "seed", "textures", "flags", "tales"]) };
    if (!store.get("ruleset", next.rulesetId)) throw new HttpError(400, "no such rule set");
    store.put("world", next);
    hub.worldChanged(w.id, ["world", "ruleset"]);
    return next;
  }));
  /** A world with its tables, and its people's voices in Parley. */
  const dropWorld = (id: string) => {
    for (const room of hub.listRooms().filter((x) => x.worldId === id)) hub.deleteRoom(room.id);
    d.npcs.unlink(...store.list<Npc>("npc", id));
    store.deleteWorld(id);
    store.delete("world", id);
  };
  r.del("/api/worlds/:id", H((ctx) => {
    world(ctx.params.id!);
    dropWorld(ctx.params.id!);
  }));
  r.get("/api/worlds/:id/export", H((ctx) => {
    const w = world(ctx.params.id!);
    for (const m of store.list<MapDoc>("map", w.id)) hub.flushMap(m.id);
    ctx.res.setHeader("Content-Disposition", `attachment; filename="${slug(w.name)}.world.json"`);
    return {
      format: BUNDLE_FORMAT, formatVersion: 1, exported: new Date().toISOString(), ...worldBundle(store, w),
      note: "Generated pictures and meshes are not included; their ids are kept so you can regenerate them.",
    };
  }));
  // ---- building a campaign: triggers, checking, trying out, packing
  /** A trigger from a sentence. It isn't stored: the editor shows it, with what's still wrong. */
  r.post("/api/worlds/:id/triggers/draft", H(async (ctx) => {
    const w = world(ctx.params.id!), b = await body<{ request: string }>(ctx), request = String(b.request ?? "").trim().slice(0, 600);
    if (!request) throw new HttpError(400, "say what should happen, and when");
    const stage = { maps: store.list<MapDoc>("map", w.id), npcs: store.list<Npc>("npc", w.id), lore: store.list<LoreEntry>("lore", w.id), quests: store.list<QuestLine>("quest", w.id), rs: doc<Ruleset>("ruleset", w.rulesetId), triggers: w.triggers ?? [] };
    const id = newId("tr"), write = async (tried?: { answer: string; problems: string[] }) => {
      const answer = await d.llm.json<unknown>(triggerPrompt(stage, request, tried), { maxTokens: 900, temperature: 0.3 });
      return { answer: JSON.stringify(answer), ...fitTrigger(answer, stage, id) };
    };
    try {
      let best = await write();
      if (best.problems.length) { // told what's wrong, it often gets it right
        const again = await write(best).catch(() => best);
        if (again.problems.length < best.problems.length) best = again;
      }
      return { trigger: best.trigger, problems: best.problems };
    } catch (e) { throw new HttpError(503, (e as Error).message); }
  }));
  r.put("/api/worlds/:id/triggers", H(async (ctx) => {
    const w = world(ctx.params.id!), b = await body<{ triggers: Trigger[] }>(ctx);
    if (!Array.isArray(b.triggers) || b.triggers.length > 500 || b.triggers.some((t) => !t || typeof t.id !== "string" || !Array.isArray(t.when) || !Array.isArray(t.do))) throw new HttpError(400, "that isn't a list of triggers");
    w.triggers = b.triggers.map((t) => ({ id: t.id, name: String(t.name || "Trigger").slice(0, 120), on: t.on !== false, ...(t.map ? { map: t.map } : {}), ...(t.repeat ? { repeat: true } : {}), ...(t.any ? { any: true } : {}), when: t.when, do: t.do, ...(t.notes ? { notes: String(t.notes) } : {}) }));
    if (w.story) { // what has been taken out or rewritten leaves nothing half done behind
      const ids = new Set(w.triggers.map((t) => t.id)), steps = new Map(w.triggers.map((t) => [t.id, t.do.length]));
      w.story.later = w.story.later.filter((l) => ids.has(l.trigger) && l.step <= (steps.get(l.trigger) ?? 0));
      for (const k of Object.keys(w.story.on)) if (!ids.has(k)) delete w.story.on[k];
      for (const k of Object.keys(w.story.fired)) if (!ids.has(k)) delete w.story.fired[k];
    }
    store.put("world", w);
    hub.worldChanged(w.id, ["world"]);
    return w;
  }));
  const exported = (id: string, o: ExportOptions = {}) => { const w = world(id); for (const m of store.list<MapDoc>("map", w.id)) hub.flushMap(m.id); return asked(() => exportWorld(store, d.assets, w, o)); };
  r.get("/api/worlds/:id/check", H((ctx) => { const x = exported(ctx.params.id!); return { key: x.data.key, errors: x.errors, warnings: x.warnings }; }));
  r.post("/api/worlds/:id/cover", H(async (ctx) => {
    const w = world(ctx.params.id!);
    await d.jobs.ownCover(w.id, ...(await upload(ctx))).catch((e) => { throw new HttpError(400, `That picture can't be used: ${(e as Error).message}`); });
    return world(w.id);
  }));
  r.post("/api/worlds/:id/cover/forge", H(async (ctx) => {
    const w = world(ctx.params.id!), subject = String((await body<{ subject?: string }>(ctx)).subject ?? "").trim().slice(0, 600);
    if (!subject) throw new HttpError(400, "describe what the cover shows");
    return d.jobs.add({ worldId: w.id, kind: "cover", title: `Cover: ${w.name}`, input: { subject } });
  }));
  /** Makes the world a bundle, which can be played from the start page and sent to friends. */
  r.post("/api/worlds/:id/pack", H(async (ctx) => {
    const o = await body<ExportOptions & { replace?: boolean }>(ctx), x = exported(ctx.params.id!, pick(o ?? {}, ["key", "title", "tagline", "blurb", "genre", "length", "questId"]) as ExportOptions);
    if (x.errors.length) throw new HttpError(400, `It needs fixing first: ${x.errors.slice(0, 5).join("; ")}`);
    const file = d.library.file(x.data.key);
    if (existsSync(file) && !o?.replace) throw new HttpError(409, `There is already a campaign called "${x.data.key}"`);
    const zip = asked(() => packCampaign({ data: x.data, art: x.art, ruleset: x.ruleset }, x.pictures));
    const c = asked(() => d.library.add(zip, (id) => store.get<Ruleset>("ruleset", id)));
    store.put("world", { ...world(ctx.params.id!), bundle: { key: c.key, version: c.version } });
    return { key: c.key, file: `${c.key}${PACKAGE_EXT}`, bytes: zip.length, warnings: x.warnings };
  }));
  /** The world as a bundle to send elsewhere. It isn't added to the ones here. */
  r.get("/api/worlds/:id/bundle", H((ctx) => {
    const w = world(ctx.params.id!), b = w.bundle && d.library.list().find((c) => c.key === w.bundle!.key && !c.problem); // what its front page said when it was packed
    const x = exported(w.id, b ? { key: b.key, title: b.title, tagline: b.tagline, blurb: b.blurb, genre: b.genre, length: b.length } : {});
    if (x.errors.length) throw new HttpError(400, `It needs fixing first: ${x.errors.slice(0, 5).join("; ")}`);
    const zip = asked(() => packCampaign({ data: x.data, art: x.art, ruleset: x.ruleset }, x.pictures));
    ctx.res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": zip.length, "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="${x.data.key}${PACKAGE_EXT}"` });
    ctx.res.end(zip);
  }));
  r.get("/api/campaigns/:key/file", H((ctx) => {
    const f = d.library.file(campaign(ctx.params.key!).key);
    ctx.res.setHeader("Content-Disposition", `attachment; filename="${ctx.params.key}${PACKAGE_EXT}"`);
    sendFile(ctx.req, ctx.res, f, "no-store");
  }));
  /** A table on a throwaway copy, so trying things out leaves the world alone. */
  r.post("/api/worlds/:id/try", H(async (ctx) => {
    const w = world(ctx.params.id!), b = await body<{ as?: "dm" | "player"; scene?: string }>(ctx);
    for (const m of store.list<MapDoc>("map", w.id)) hub.flushMap(m.id);
    for (const old of store.list<World>("world").filter((x) => x.testOf === w.id)) dropWorld(old.id);
    const { world: copy, rename } = asked(() => importBundle(store, freshCopy(worldBundle(store, w)) as WorldBundle));
    Object.assign(copy, { name: `Trying out ${w.name}`, testOf: w.id, campaign: undefined, bundle: undefined });
    store.put("world", copy);
    const q = store.list<QuestLine>("quest", copy.id).find((x) => x.nodes.length), start = q?.nodes.find((n) => n.type === "start") ?? q?.nodes[0];
    const room = hub.createRoom({ worldId: copy.id, name: copy.name, mode: b?.as === "player" ? "solo-player" : "solo-dm", mapId: start?.mapId });
    if (b?.as !== "player") await hub.beginTest(room, b?.scene ? rename(b.scene) : undefined);
    return { worldId: copy.id, room: room.id, mode: room.mode, dmKey: room.dmKey };
  }));

  // ---- taking single things from another world, a bundle or a file, and writing them to one
  const goods = (id: string): Goods => { const w = world(id); for (const m of store.list<MapDoc>("map", w.id)) hub.flushMap(m.id); return asked(() => worldGoods(store, d.assets, w)); };
  /** Files that somebody is choosing from. They're sent once, and forgotten after a while. */
  const opened = new Map<string, { goods: Goods; at: number }>();
  const source = (to: string, from: { world?: string | null; campaign?: string | null; file?: string | null } | undefined): Goods => {
    if (from?.file) {
      const f = opened.get(from.file);
      if (!f) throw new HttpError(410, "That file has been put away again. Choose it once more");
      f.at = Date.now();
      return f.goods;
    }
    if (from?.campaign) return asked(() => bundleGoods(store, campaign(from.campaign!)));
    if (!from?.world || from.world === to) throw new HttpError(400, "choose where to take it from");
    return goods(from.world);
  };
  r.get("/api/worlds/:id/bring", H((ctx) => shelf(source(ctx.params.id!, { world: ctx.query.get("world"), campaign: ctx.query.get("campaign"), file: ctx.query.get("file") }), goods(ctx.params.id!))));
  /** The raw bytes of a file with parts, a bundle, or one of the older exports. Nothing is brought in yet. */
  r.post("/api/worlds/:id/bring/file", H(async (ctx) => {
    const to = goods(ctx.params.id!), bytes = await readRaw(ctx.req, 300 << 20), from = asked(() => readParts(store, d.assets, bytes, ctx.query.get("name") ?? "", to));
    for (const [k, f] of [...opened].sort((a, b) => a[1].at - b[1].at)) if (Date.now() - f.at > 60 * 60_000 || opened.size >= 4) opened.delete(k);
    const file = newId("fl");
    opened.set(file, { goods: from, at: Date.now() });
    return { file, shelf: shelf(from, to) };
  }));
  /** What there is here to write to a file. */
  r.get("/api/worlds/:id/parts", H((ctx) => { const g = goods(ctx.params.id!); return shelf(g, bare(g)); }));
  /** A file with what was picked, and whatever it needs. With `dry` it only says what that is. */
  r.post("/api/worlds/:id/parts", H(async (ctx) => {
    const b = await body<Want & { dry?: boolean }>(ctx), g = goods(ctx.params.id!), want: Want = { pick: b.pick ?? {}, without: b.without };
    if (b.dry) return asked(() => plan(g, bare(g), want));
    const zip = asked(() => packParts(g, want)), p = plan(g, bare(g), want), name = slug(p.picked.length === 1 ? p.picked[0]!.name : `${g.name} parts`) || "parts";
    ctx.res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": zip.length, "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="${name}${PARTS_EXT}"` });
    ctx.res.end(zip);
  }));
  /** With `dry` it only says what would come along. */
  r.post("/api/worlds/:id/bring", H(async (ctx) => {
    const b = await body<Want & { from?: { world?: string; campaign?: string; file?: string }; dry?: boolean }>(ctx), id = ctx.params.id!, from = source(id, b?.from), to = goods(id), want: Want = { pick: b.pick ?? {}, without: b.without, questId: b.questId };
    if (b.dry) return asked(() => plan(from, to, want));
    const rules = to.world.rulesetId, shared = BUILTIN_RULESETS.some((x) => x.id === rules) || store.list<World>("world").some((w) => w.id !== id && w.testOf !== id && w.rulesetId === rules);
    const out = asked(() => bring(store, d.assets, from, to, want, shared));
    hub.worldChanged(id, ["world", "ruleset", "lore", "npcs", "quests"]);
    for (const room of hub.openRooms()) if (room.worldId === id && out.made.heroes) hub.play.sendParty(room);
    return out;
  }));

  r.post("/api/worlds/import", H(async (ctx) => {
    const b = await body<WorldBundle & { format?: string }>(ctx);
    if (b.format !== BUNDLE_FORMAT || !b.world) throw new HttpError(400, "that is not a world export");
    return asked(() => importBundle(store, b).world);
  }));

  // ---------------------------------------------------------------- campaigns and their saves

  const campaign = (key: string): Campaign => {
    const c = asked(() => d.library.get(key));
    if (!c) throw new HttpError(404, "no such campaign");
    return c;
  };
  r.get("/api/campaigns", (ctx) => {
    let mine = ctx.local;
    try { host(ctx); mine = true; } catch { /* a guest: no saves */ }
    return d.library.list().map((x) => (mine ? x : { ...x, saves: [] }));
  });
  r.get("/api/saves", H(() => d.library.strays()));
  r.get("/api/campaigns/:key/cover", (ctx) => {
    const p = campaign(ctx.params.key!).picture("cover");
    if (!p) throw new HttpError(404, "no cover");
    ctx.res.writeHead(200, { "Content-Type": MIME[p.ext]!, "Content-Length": p.data.length, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
    ctx.res.end(p.data);
  });
  /** Adds a bundle: the raw bytes of a .campaign file. One that's here already is only replaced when asked. */
  r.post("/api/campaigns", H(async (ctx) => {
    const zip = await readRaw(ctx.req, 300 << 20), { key, data, version } = asked(() => openPackage(zip));
    let old: Campaign | undefined;
    try { old = d.library.get(key); } catch { /* a broken one may go */ }
    if (old && old.version !== version && !ctx.query.has("replace")) throw new HttpError(409, `There is already a campaign called "${old.data.title}" (${key}). Replace it with this "${data.title}"?`);
    const c = asked(() => d.library.add(zip, (id) => store.get<Ruleset>("ruleset", id)));
    return d.library.list().find((x) => x.key === c.key);
  }));
  /** A bundle as a world to work on. It's the same world each time, until it's asked for `again`: then it starts over from the bundle. */
  r.post("/api/campaigns/:key/open", H(async (ctx) => {
    const c = campaign(ctx.params.key!), b = await body<{ again?: boolean }>(ctx), old = store.list<World>("world").filter((w) => !w.testOf && w.bundle?.key === c.key);
    if (old[0] && !b?.again) return old[0];
    const w = store.put<World>("world", { ...asked(() => copyCampaign(store, d.assets, c, { name: c.data.title })), bundle: { key: c.key, version: c.version } });
    for (const x of old) dropWorld(x.id);
    return w;
  }));
  /** A fresh copy of a campaign, and a table to play it at. */
  r.post("/api/campaigns/:key/play", H(async (ctx) => {
    const c = campaign(ctx.params.key!);
    const b = await body<{ mode?: "solo-player" | "party" | "solo-dm"; pin?: string }>(ctx);
    const { world: w, startMap } = asked(() => installCampaign(store, d.assets, c));
    const room = hub.createRoom({ worldId: w.id, name: w.name, mode: b?.mode ?? "solo-player", pin: b?.pin, mapId: startMap });
    return { worldId: w.id, room: room.id, mode: room.mode, dmKey: room.dmKey };
  }));
  r.get("/api/campaigns/:key/saves/:file", H((ctx) => {
    const f = asked(() => d.library.savePath(ctx.params.key!, ctx.params.file!), 404);
    if (!existsSync(f)) throw new HttpError(404, "no such save");
    ctx.res.setHeader("Content-Disposition", `attachment; filename="${ctx.params.file}"`);
    sendFile(ctx.req, ctx.res, f, "no-store");
  }));
  r.del("/api/campaigns/:key/saves/:file", H((ctx) => asked(() => d.library.removeSave(ctx.params.key!, ctx.params.file!), 404)));
  const resume = (data: unknown) => asked(() => {
    const s = readSave(data);
    let c: Campaign | undefined;
    try { c = d.library.get(String(s.campaign?.key ?? "")); } catch { /* a broken bundle costs the pictures, not the game */ }
    const { world: w, room, missing } = loadSave(store, d.assets, s, c);
    const made = hub.restoreRoom(w, room);
    return { worldId: w.id, room: made.id, mode: made.mode, dmKey: made.dmKey, missing };
  });
  /** Picks a saved game up where it was left. */
  r.post("/api/campaigns/:key/saves/:file/resume", H((ctx) => {
    const f = asked(() => d.library.savePath(ctx.params.key!, ctx.params.file!), 404);
    if (!existsSync(f)) throw new HttpError(404, "no such save");
    return resume(JSON.parse(readFileSync(f, "utf8")));
  }));
  /** The same, from a save file that lives somewhere else. */
  r.post("/api/campaigns/resume", H(async (ctx) => resume(JSON.parse((await readRaw(ctx.req, 120 << 20)).toString("utf8")))));

  // ---------------------------------------------------------------- the party file

  r.get("/api/worlds/:id/characters", H((ctx) => store.list<Character>("character", world(ctx.params.id!).id)));
  // ready-made heroes: player cards a DM puts in a world for people to pick from
  const WORDS = ["name", "ancestry", "background", "appearance", "story", "color"] as const;
  const words = (b: Partial<Character>) => Object.fromEntries(Object.entries(pick(b, [...WORDS])).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v).slice(0, k === "name" ? 60 : 2000)]));
  r.post("/api/worlds/:id/characters", H(async (ctx) => {
    const w = world(ctx.params.id!), rs = doc<Ruleset>("ruleset", w.rulesetId), b = await body<Partial<Character>>(ctx), cls = rs.classes?.find((c) => c.key === b.classKey);
    if (!cls) throw new HttpError(400, rs.classes?.length ? "choose a calling" : "these rules have no callings, so heroes can't be made with them");
    const ch = asked(() => createCharacter(rs, { ...words(b), name: b.name?.trim().slice(0, 60) || "Nameless", worldId: w.id, kind: "pc", classKey: cls.key, level: Math.max(1, Math.min(20, Math.round(Number(b.level) || 1))) }, newId("ch")));
    store.put("character", ch);
    hub.partyChanged(w.id);
    return ch;
  }));
  r.put("/api/characters/:id", H(async (ctx) => {
    const old = doc<Character>("character", ctx.params.id!), b = await body<Partial<Character>>(ctx);
    let ch: Character = { ...old, ...words(b) };
    if (!ch.name.trim()) throw new HttpError(400, "a hero needs a name");
    // their calling went with the old rules. With another one they start over in the new ones, as the same person
    const rs = doc<Ruleset>("ruleset", world(old.worldId).rulesetId);
    if (b.classKey && b.classKey !== old.classKey && !knowsCalling(rs, old)) {
      const { name, ancestry, background, appearance, story } = ch;
      ch = { ...asked(() => createCharacter(rs, { worldId: old.worldId, kind: old.kind, name, ancestry, background, appearance, story, classKey: b.classKey!, level: old.level }, old.id)), color: ch.color, sprite: old.sprite, token: old.token, looks: old.looks, playedBy: old.playedBy, inParty: old.inParty, draft: old.draft, created: old.created };
    }
    store.put("character", ch);
    hub.partyChanged(ch.worldId);
    return ch;
  }));
  r.del("/api/characters/:id", H((ctx) => {
    const ch = doc<Character>("character", ctx.params.id!);
    if (ch.inParty && hub.listRooms().some((x) => x.worldId === ch.worldId && x.members.some((m) => m.online))) throw new HttpError(409, `${ch.name} is at a table right now`);
    store.delete("character", ch.id);
    hub.partyChanged(ch.worldId);
  }));
  r.post("/api/characters/:id/picture", H(async (ctx) => {
    const ch = doc<Character>("character", ctx.params.id!), p = await picture(ctx, ch.worldId, ch.id, ch.name, false);
    const next = { ...doc<Character>("character", ch.id), sprite: p.sprite, token: p.token };
    store.put("character", next);
    hub.partyChanged(ch.worldId);
    return next;
  }));
  r.post("/api/characters/:id/forge", H((ctx) => {
    const ch = doc<Character>("character", ctx.params.id!), rs = doc<Ruleset>("ruleset", world(ch.worldId).rulesetId);
    return d.jobs.add({ worldId: ch.worldId, kind: "portrait", title: `Portrait: ${ch.name}`, input: { charId: ch.id, subject: heroSubject(ch, rs) } });
  }));
  r.get("/api/worlds/:id/party", H((ctx) => {
    const w = world(ctx.params.id!);
    ctx.res.setHeader("Content-Disposition", `attachment; filename="${slug(w.name)}.party.json"`);
    return hub.play.exportFile(w.id);
  }));
  r.post("/api/worlds/:id/party", H(async (ctx) => {
    const w = world(ctx.params.id!);
    try { hub.play.importFile(w.id, await ctx.body()); } catch (e) { throw new HttpError(400, (e as Error).message); }
    hub.partyChanged(w.id);
    return hub.play.exportFile(w.id);
  }));

  r.post("/api/worlds/:id/tales", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const out = await d.llm.json<{ tales: string[] }>(talesPrompt(worldBrief(store, w)), { maxTokens: 700 }).catch((e) => { throw new HttpError(503, (e as Error).message); });
    w.tales = [...new Set([...(out.tales ?? []).map(String).filter((t) => t.length < 300), ...w.tales])].slice(0, 40);
    store.put("world", w);
    return w;
  }));

  /** Says a piece of text another way, or writes it. Nothing is stored: whoever asked decides. */
  r.post("/api/worlds/:id/rewrite", H(async (ctx) => {
    const w = world(ctx.params.id!), b = await body<{ kind: string; text?: string; about?: string; how?: string }>(ctx);
    if (!isTextKind(b.kind)) throw new HttpError(400, "no such kind of text");
    const text = String(b.text ?? "").slice(0, 8000);
    try {
      const out = justText(await d.llm.complete(rewritePrompt(worldBrief(store, w), { kind: b.kind, text, about: String(b.about ?? "").slice(0, 2500), how: String(b.how ?? "").slice(0, 400) }), { maxTokens: Math.min(2000, 250 + Math.round(text.length / 2)) }));
      if (!out) throw new Error("the storyteller had nothing to say. Try again");
      return { text: out };
    } catch (e) { throw new HttpError(503, (e as Error).message); }
  }));

  // ---------------------------------------------------------------- lore

  r.get("/api/worlds/:id/lore", H((ctx) => store.list<LoreEntry>("lore", ctx.params.id!)));
  r.post("/api/worlds/:id/lore", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<Partial<LoreEntry>>(ctx);
    const l = store.put<LoreEntry>("lore", {
      id: newId("lo"), worldId: w.id, title: b.title || "New entry", category: b.category ?? "custom", keys: b.keys ?? [], tags: b.tags ?? [],
      body: b.body ?? "", visibility: b.visibility ?? "dm", knownBy: b.knownBy ?? [], links: b.links ?? [], updated: 0,
    });
    hub.worldChanged(w.id, ["lore"]);
    return l;
  }));
  r.post("/api/worlds/:id/lore/import", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<{ entries?: Partial<LoreEntry>[] } | Partial<LoreEntry>[]>(ctx);
    const list = Array.isArray(b) ? b : b.entries ?? [];
    const out = list.slice(0, 2000).map((x) => store.put<LoreEntry>("lore", {
      id: newId("lo"), worldId: w.id, title: String(x.title ?? "Untitled"), category: x.category ?? "custom", keys: x.keys ?? [], tags: x.tags ?? [],
      body: String(x.body ?? ""), visibility: x.visibility === "public" ? "public" : "dm", knownBy: [], links: [], updated: 0,
    }));
    hub.worldChanged(w.id, ["lore"]);
    return { imported: out.length };
  }));
  r.post("/api/worlds/:id/lore/draft", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<{ request: string }>(ctx);
    const existing = store.list<LoreEntry>("lore", w.id).map((l) => l.title);
    try {
      const j = await d.llm.json<{ title?: string; category?: string; keys?: string[]; tags?: string[]; body?: string; secret?: string }>(lorePrompt(worldBrief(store, w), b.request || "something the players might stumble upon", existing));
      const cats = ["place", "faction", "person", "history", "item", "creature", "religion", "custom"];
      return {
        title: String(j.title ?? "Untitled"), category: cats.includes(String(j.category)) ? j.category : "custom",
        keys: Array.isArray(j.keys) ? j.keys.map(String).slice(0, 10) : [], tags: Array.isArray(j.tags) ? j.tags.map(String).slice(0, 6) : [],
        body: `${String(j.body ?? "")}${j.secret ? `\n\nDM secret: ${j.secret}` : ""}`, visibility: "dm",
      };
    } catch (e) { throw new HttpError(503, (e as Error).message); }
  }));
  r.put("/api/lore/:id", H(async (ctx) => {
    const l = doc<LoreEntry>("lore", ctx.params.id!);
    const next = { ...l, ...pick(await body<Partial<LoreEntry>>(ctx), ["title", "category", "keys", "tags", "body", "visibility", "knownBy", "links"]) };
    store.put("lore", next);
    hub.worldChanged(l.worldId, ["lore"]);
    return next;
  }));
  r.del("/api/lore/:id", H((ctx) => {
    const l = doc<LoreEntry>("lore", ctx.params.id!);
    store.delete("lore", l.id);
    hub.worldChanged(l.worldId, ["lore"]);
  }));

  // ---------------------------------------------------------------- NPCs

  r.get("/api/worlds/:id/npcs", H((ctx) => store.list<Npc>("npc", ctx.params.id!)));
  r.post("/api/worlds/:id/npcs/draft", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<{ hints?: string; useLlm?: boolean }>(ctx);
    return d.npcs.draft(w, b.hints ?? "", b.useLlm !== false);
  }));
  r.post("/api/worlds/:id/npcs", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<Partial<Npc>>(ctx);
    const n = store.put<Npc>("npc", {
      id: newId("np"), worldId: w.id, name: b.name || "Unnamed", role: b.role ?? "", ancestry: b.ancestry ?? "", appearance: b.appearance ?? "",
      personality: b.personality ?? "", voiceStyle: b.voiceStyle ?? "", motivation: b.motivation ?? "", secrets: b.secrets ?? "", greeting: b.greeting ?? "",
      faction: b.faction, location: b.location, knows: b.knows ?? [], stats: b.stats ?? {}, voice: b.voice, fx: b.fx, disposition: b.disposition ?? "neutral",
      tags: b.tags ?? [], known: b.known ?? false, ...pick(b, ["recruit", "topics", "shop", "casting"]), updated: 0,
    });
    hub.worldChanged(w.id, ["npcs"]);
    return n;
  }));
  r.put("/api/npcs/:id", H(async (ctx) => {
    const n = doc<Npc>("npc", ctx.params.id!);
    const next = { ...n, ...pick(await body<Partial<Npc>>(ctx), ["name", "role", "ancestry", "appearance", "personality", "voiceStyle", "motivation", "secrets", "greeting", "faction", "location", "knows", "stats", "voice", "fx", "disposition", "tags", "known", "portrait", "mesh", "recruit", "topics", "shop", "casting"]) };
    store.put("npc", next);
    if (n.parleyId && (next.voice !== n.voice || next.fx !== n.fx)) void d.npcs.sync(next).then(() => hub.worldChanged(n.worldId, ["npcs"]), () => undefined);
    hub.worldChanged(n.worldId, ["npcs"]);
    return next;
  }));
  r.post("/api/npcs/:id/sync", H(async (ctx) => {
    const n = doc<Npc>("npc", ctx.params.id!);
    try { return await d.npcs.sync(n); } catch (e) { throw new HttpError(503, `Parley: ${(e as Error).message}`); }
  }));
  r.del("/api/npcs/:id", H(async (ctx) => {
    const n = doc<Npc>("npc", ctx.params.id!);
    d.npcs.unlink(n);
    store.delete("npc", n.id);
    hub.worldChanged(n.worldId, ["npcs"]);
  }));
  r.post("/api/npcs/:id/forge", H(async (ctx) => {
    const n = doc<Npc>("npc", ctx.params.id!);
    const b = await body<{ portrait?: boolean; mesh?: boolean; subject?: string }>(ctx);
    const jobs: Job[] = [];
    if (b.portrait !== false) jobs.push(d.jobs.add({ worldId: n.worldId, kind: "portrait", title: `Portrait: ${n.name}`, input: { npcId: n.id, subject: b.subject ?? `${n.name}, ${n.role}${n.ancestry ? `, ${n.ancestry}` : ""}. ${n.appearance}` } }));
    if (b.mesh) jobs.push(d.jobs.add({ worldId: n.worldId, kind: "mesh", title: `Mesh: ${n.name}`, input: { npcId: n.id } }));
    return jobs;
  }));
  r.post("/api/npcs/:id/picture", H(async (ctx) => {
    const n = doc<Npc>("npc", ctx.params.id!), p = await picture(ctx, n.worldId, n.id, n.name, false);
    const next = { ...doc<Npc>("npc", n.id), sprite: p.sprite, token: p.token, portrait: p.sprite };
    store.put("npc", next);
    hub.repaint(n.worldId);
    hub.worldChanged(n.worldId, ["npcs"]);
    return next;
  }));
  const creature = (ctx: Ctx) => {
    const w = world(ctx.params.id!), m = doc<Ruleset>("ruleset", w.rulesetId).bestiary?.find((x) => x.key === ctx.params.key);
    if (!m) throw new HttpError(404, "there is no such creature in these rules");
    return { w, m };
  };
  r.post("/api/worlds/:id/creatures/:key/picture", H(async (ctx) => {
    const { w, m } = creature(ctx), p = await picture(ctx, w.id, m.key, m.name, true);
    setMonsterArt(store, w.id, m.key, { sprite: p.sprite, token: p.token });
    hub.repaint(w.id);
    hub.worldChanged(w.id, ["world"]);
    return world(w.id);
  }));
  r.post("/api/worlds/:id/creatures/:key/forge", H(async (ctx) => {
    const { w, m } = creature(ctx), b = await body<{ looks?: string }>(ctx);
    return d.jobs.add({ worldId: w.id, kind: "creature", title: m.name, input: { monster: m.key, subject: b?.looks?.trim() || `${m.name}. ${m.summary}` } });
  }));
  r.get("/api/parley/voices", H(async () => ({ voices: await d.npcs.voices(), shared: shared(), effects: EFFECTS, narrator: d.cfg.parley.narratorVoice })));
  r.post("/api/parley/preview", H(async (ctx) => {
    const b = await body<{ text: string; npcId?: string }>(ctx);
    const n = b.npcId ? doc<Npc>("npc", b.npcId) : undefined;
    if (d.resources.state.resting.voice) throw new HttpError(409, "The voices rest while the forge burns");
    try {
      const synced = n ? await d.npcs.sync(n) : undefined;
      if (synced && !synced.voice) throw new Error("Parley's Breeze voices are switched off, so people here only write");
      const s = synced ? await d.parley.speak(b.text || synced.greeting || "Hello there.", synced.parleyId) : await d.npcs.tell(b.text || "Once upon a time.");
      const buf = await d.parley.fetchAudio(s.audio);
      ctx.res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": buf.length });
      ctx.res.end(buf);
    } catch (e) { throw new HttpError(503, (e as Error).message); }
  }));

  // ---------------------------------------------------------------- maps

  r.get("/api/map-kinds", () => ({ kinds: MAP_KINDS, terrain: TERRAIN }));
  r.get("/api/worlds/:id/maps", H((ctx) => store.list<MapDoc>("map", ctx.params.id!).map(mapSummary)));
  r.post("/api/worlds/:id/maps/generate", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<{ kind: MapDoc["kind"]; seed?: string; name?: string; width?: number; height?: number; options?: Record<string, unknown>; replaceId?: string }>(ctx);
    if (!MAP_KINDS.some((k) => k.kind === b.kind)) throw new HttpError(400, "unknown map kind");
    const was = b.replaceId ? doc<MapDoc>("map", b.replaceId) : undefined;
    const m = generateMap(b.kind, { grid: was?.grid ?? store.get<Ruleset>("ruleset", w.rulesetId)?.grid.type, ...(b.options ?? {}), seed: b.seed || randomSeed(createRng(`${w.seed}/${Date.now()}`)), name: b.name, worldId: w.id, width: b.width, height: b.height });
    if (was) {
      m.id = was.id;
      m.tokens = was.tokens.filter((t) => t.x < m.width && t.y < m.height);
      m.rooms.push(...was.rooms.filter((r) => r.drawn && r.x + r.w <= m.width && r.y + r.h <= m.height)); // locations are the DM's, not the generator's
    } else m.id = newId("mp");
    store.put("map", m);
    hub.mapChanged(m.id);
    return m;
  }));
  r.get("/api/maps/:id", H((ctx) => { hub.flushMap(ctx.params.id!); return doc<MapDoc>("map", ctx.params.id!); }));
  r.put("/api/maps/:id", H(async (ctx) => {
    const m = doc<MapDoc>("map", ctx.params.id!);
    const b = await body<MapDoc>(ctx);
    if (!Array.isArray(b.cells) || b.cells.length !== b.width * b.height) throw new HttpError(400, "cells must be width × height long");
    const next: MapDoc = { ...b, id: m.id, worldId: m.worldId };
    if (!next.fog || next.fog.revealed?.length !== next.cells.length) next.fog = { enabled: next.fog?.enabled ?? false, revealed: new Array(next.cells.length).fill(0) };
    store.put("map", next);
    hub.mapChanged(m.id);
    return next;
  }));
  r.post("/api/worlds/:id/maps/import", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const m = await body<MapDoc>(ctx);
    if (!Array.isArray(m.cells) || m.cells.length !== m.width * m.height) throw new HttpError(400, "that is not a map export");
    return store.put("map", { ...m, id: newId("mp"), worldId: w.id });
  }));
  r.del("/api/maps/:id", H((ctx) => { store.delete("map", ctx.params.id!); hub.mapChanged(ctx.params.id!, true); }));

  // textures for terrain types, made in the forge
  r.post("/api/worlds/:id/textures", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<{ terrainKeys?: string[]; subject?: string; all?: boolean }>(ctx);
    let keys = b.terrainKeys ?? [];
    if (b.all) {
      const used = new Set<number>();
      for (const m of store.list<MapDoc>("map", w.id)) for (const c of m.cells) used.add(c);
      keys = TERRAIN.filter((t) => t.code !== 0 && used.has(t.code) && !w.textures[t.key]).map((t) => t.key);
    }
    return keys.filter((k) => TERRAIN.some((t) => t.key === k)).map((k) => d.jobs.add({
      worldId: w.id, kind: "texture", title: `Texture: ${TERRAIN.find((t) => t.key === k)!.name}`, input: { terrainKey: k, subject: keys.length === 1 ? b.subject : undefined },
    }));
  }));
  r.del("/api/worlds/:id/textures/:key", H((ctx) => {
    const w = world(ctx.params.id!);
    const { [ctx.params.key!]: _gone, ...rest } = w.textures;
    w.textures = rest;
    store.put("world", w);
    hub.worldChanged(w.id, ["world"]);
    return w;
  }));

  // ---------------------------------------------------------------- quests

  r.get("/api/worlds/:id/quests", H((ctx) => store.list<QuestLine>("quest", ctx.params.id!)));
  r.post("/api/worlds/:id/quests", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<Partial<QuestLine>>(ctx);
    const q = b.nodes?.length
      ? { ...(b as QuestLine), id: newId("qs"), worldId: w.id, state: { current: [], visited: [], status: "draft" as const } }
      : makeQuest(w.id, b.title || "New quest line", b.summary ?? "", [["start", "Hook", "How the players get involved.", "", {}], ["ending", "Resolution", "How it ends.", "", {}]], [[0, 1, "Resolve it"]]);
    store.put("quest", q);
    hub.worldChanged(w.id, ["quests"]);
    return q;
  }));
  r.post("/api/worlds/:id/quests/draft", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<{ request: string }>(ctx);
    type Draft = { title?: string; summary?: string; nodes?: { key: string; type: string; title: string; text: string; dmNotes?: string; setFlags?: string[]; narrate?: string }[]; edges?: { from: string; to: string; label?: string; condition?: string }[] };
    let j: Draft;
    try {
      j = await d.llm.json<Draft>(questPrompt(worldBrief(store, w), b.request || "a short adventure", store.list<Npc>("npc", w.id).map((n) => `${n.name} (${n.role})`), store.list<MapDoc>("map", w.id).map((m) => m.name)), { maxTokens: 2200 });
    } catch (e) { throw new HttpError(503, (e as Error).message); }
    const types = ["start", "scene", "choice", "combat", "social", "explore", "reward", "ending"];
    const nodes = (j.nodes ?? []).slice(0, 20);
    const idx = new Map(nodes.map((n, i) => [n.key, i]));
    const q = makeQuest(w.id, String(j.title ?? "Drafted quest"), String(j.summary ?? ""),
      nodes.map((n) => [(types.includes(n.type) ? n.type : "scene") as QuestLine["nodes"][number]["type"], String(n.title ?? ""), String(n.text ?? ""), String(n.dmNotes ?? ""), { setFlags: (n.setFlags ?? []).map(String), narrate: n.narrate ? String(n.narrate) : undefined }]),
      (j.edges ?? []).filter((e) => idx.has(e.from) && idx.has(e.to)).map((e) => [idx.get(e.from)!, idx.get(e.to)!, String(e.label ?? ""), String(e.condition ?? "")]));
    return { quest: q, problems: checkQuest(q) };
  }));
  r.put("/api/quests/:id", H(async (ctx) => {
    const q = doc<QuestLine>("quest", ctx.params.id!);
    const b = await body<QuestLine>(ctx);
    const next: QuestLine = { ...q, ...pick(b, ["title", "summary", "nodes", "edges", "state"]) };
    store.put("quest", next);
    hub.worldChanged(q.worldId, ["quests"]);
    return { quest: next, problems: checkQuest(next) };
  }));
  r.del("/api/quests/:id", H((ctx) => {
    const q = doc<QuestLine>("quest", ctx.params.id!);
    store.delete("quest", q.id);
    hub.worldChanged(q.worldId, ["quests"]);
  }));

  // ---------------------------------------------------------------- assets and jobs

  r.get("/api/assets/:id/file", (ctx) => {
    const a = store.get<AssetDoc>("asset", ctx.params.id!);
    if (!a) throw new HttpError(404, "no such asset");
    const p = d.assets.path(a);
    if (!existsSync(p)) throw new HttpError(404, "the file is missing");
    // an SVG from somebody's package or save is a picture, never a page with scripts
    if (a.mime.startsWith("image/svg")) ctx.res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    ctx.res.setHeader("X-Content-Type-Options", "nosniff");
    sendFile(ctx.req, ctx.res, p, "public, max-age=86400");
  });
  r.get("/api/worlds/:id/assets", H((ctx) => store.list<AssetDoc>("asset", ctx.params.id!)));
  r.post("/api/worlds/:id/assets", H(async (ctx) => {
    const w = world(ctx.params.id!);
    const b = await body<{ name: string; data: string; kind?: AssetDoc["kind"]; ref?: string }>(ctx);
    const m = /^data:([\w/+.-]+);base64,(.*)$/.exec(b.data ?? "");
    if (!m) throw new HttpError(400, "send the file as a data: URL");
    const ext = (b.name.split(".").pop() ?? "bin").toLowerCase();
    if (!["png", "jpg", "jpeg", "webp", "svg", "glb", "gltf", "wav", "ogg", "mp3"].includes(ext)) throw new HttpError(400, `.${ext} files are not accepted`);
    const a = d.assets.addBuffer(Buffer.from(m[2]!, "base64"), ext, { worldId: w.id, kind: b.kind ?? "upload", title: b.name, source: "upload", tags: [], ref: b.ref });
    if (b.kind === "texture" && b.ref) { w.textures = { ...w.textures, [b.ref]: a.id }; store.put("world", w); hub.worldChanged(w.id, ["world"]); }
    return a;
  }));
  r.del("/api/assets/:id", H((ctx) => { d.assets.remove(ctx.params.id!); }));
  r.get("/api/jobs", H(() => d.jobs.list()));
  r.post("/api/jobs", H(async (ctx) => {
    const b = await body<Pick<Job, "worldId" | "kind" | "title" | "input">>(ctx);
    world(b.worldId);
    if (!["texture", "portrait", "creature", "prop", "mesh"].includes(b.kind)) throw new HttpError(400, "unknown job kind");
    return d.jobs.add({ worldId: b.worldId, kind: b.kind, title: String(b.title || b.kind).slice(0, 120), input: b.input ?? {} });
  }));
  r.post("/api/jobs/:id/cancel", H((ctx) => { d.jobs.cancel(ctx.params.id!); }));
  r.post("/api/jobs/:id/retry", H((ctx) => { d.jobs.retry(ctx.params.id!); }));
  r.post("/api/jobs/clear", H(() => { d.jobs.clearFinished(); }));
  r.post("/api/forge/run", H(() => {
    void d.resources.switchTo("forge", "running the forge queue").then(() => hub.runForge());
    return d.resources.state;
  }));

  // ---------------------------------------------------------------- rooms

  r.get("/api/rooms", H(() => hub.listRooms().map((x) => ({ id: x.id, name: x.name, worldId: x.worldId, mode: x.mode, dmKey: x.dmKey, pin: x.pin, members: x.members, updated: x.updated }))));
  r.post("/api/rooms", H(async (ctx) => {
    const b = await body<{ worldId: string; name?: string; mode?: "party" | "solo-dm" | "solo-player"; pin?: string }>(ctx);
    try { return hub.createRoom(b); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }));
  r.get("/api/rooms/:code", (ctx) => {
    const room = hub.room(ctx.params.code!);
    if (!room) throw new HttpError(404, "There is no room with that code");
    const w = store.get<World>("world", room.worldId);
    return { id: room.id, name: room.name, mode: room.mode, world: w ? { name: w.name, tagline: w.tagline } : null, needsPin: !!room.pin, players: room.members.filter((m) => m.online).map((m) => m.name) };
  });
  r.del("/api/rooms/:code", H((ctx) => { hub.deleteRoom(ctx.params.code!.toUpperCase()); }));

  return r;
}

function pick<T extends object>(src: Partial<T>, keys: (keyof T)[]): Partial<T> {
  const out: Partial<T> = {};
  for (const k of keys) if (src[k] !== undefined) out[k] = src[k];
  return out;
}

function slug(s: string): string { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "world"; }

const mapSummary = (m: MapDoc) => ({ id: m.id, name: m.name, kind: m.kind, width: m.width, height: m.height, seed: m.seed, updated: m.updated });

type NodeSpec = [QuestLine["nodes"][number]["type"], string, string, string, QuestLine["nodes"][number]["onEnter"]];
function makeQuest(worldId: string, title: string, summary: string, nodes: NodeSpec[], edges: ([number, number, string] | [number, number, string, string])[]): QuestLine {
  const ids = nodes.map(() => newId("qn"));
  return {
    id: newId("qs"), worldId, title, summary,
    nodes: nodes.map(([type, t, text, dmNotes, onEnter], i) => ({ id: ids[i]!, type, title: t, text, dmNotes, npcIds: [], onEnter, x: 80 + (i % 4) * 260, y: 80 + Math.floor(i / 4) * 200 + (i % 2) * 60 })),
    edges: edges.map(([a, b, label, cond]) => ({ id: newId("qe"), from: ids[a]!, to: ids[b]!, label, condition: cond ?? "" })),
    state: { current: [], visited: [], status: "draft" }, updated: 0,
  };
}
