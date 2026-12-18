// Carries out a world's triggers at a table. The engine's triggers.ts says
// which are due; this file looks whenever something changed, does what they
// say one at a time, and keeps count in the world's `story`, so a saved game
// picks up exactly there.

import { campOf, stockSeen,
  areaKey, cellsApart, closest, due, findArea, findObject, freeNear, freshStory, holds, inArea, namesFrom, placeUnits, sayTrigger, walkable, TERRAIN,
  type Encounter, type Facts, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Room, type Ruleset, type StoryState, type Token, type Trigger, type TriggerDo, type World,
} from "@tta/engine";
import { newId, type Store } from "./db.ts";
import type { Hub, RoomDoc } from "./rooms.ts";

export interface Clock { label: string; left: number }
export interface Retry { id: string; title: string }

export class Triggers {
  private hub: Hub;
  private store: Store;
  /** One thing at a time in each world. */
  private chain = new Map<string, Promise<void>>();
  private queued = new Set<string>();
  /** Locations walked through since the last look, by table. */
  private passed = new Map<string, Set<string>>();
  private sent = new Map<string, string>();

  constructor(hub: Hub, store: Store) {
    this.hub = hub;
    this.store = store;
    setInterval(() => this.tick(), 1000).unref?.(); // in a page a timer is only a number
  }

  // ---------------------------------------------------------------- looking

  /** Something changed at this table: see whether a trigger is due. */
  stir(r: RoomDoc): void {
    if (r.lobby || this.queued.has(r.id)) return;
    this.queued.add(r.id);
    setImmediate(() => this.line(r, async () => { this.queued.delete(r.id); await this.settle(r); }));
  }

  private line(r: RoomDoc, job: () => Promise<void>): Promise<void> {
    const next = (this.chain.get(r.worldId) ?? Promise.resolve()).then(job).catch((e) => {
      this.queued.delete(r.id);
      console.warn("[triggers]", (e as Error).message);
      this.hub.addLog(r, { type: "system", by: "", text: `A trigger stumbled: ${(e as Error).message}`, private: true });
    });
    this.chain.set(r.worldId, next);
    return next;
  }

  private world(r: RoomDoc): World | undefined { return this.store.get<World>("world", r.worldId); }
  /** Reads the world, changes its story, writes it. Never across an await. */
  private edit(worldId: string, change: (s: StoryState, w: World) => void): void {
    const w = this.store.get<World>("world", worldId);
    if (!w) return;
    w.story = { ...freshStory(), ...w.story };
    change(w.story, w);
    this.store.put("world", w);
  }

  /** The story has begun and somebody is there to see it. */
  private awake(r: RoomDoc, w: World): boolean {
    if (r.lobby || !this.hub.play.party(w.id).length) return false;
    if (!w.campaign && !w.testOf) return true;
    const qs = this.store.list<QuestLine>("quest", w.id);
    return !qs.length || qs.some((q) => q.state.status !== "draft");
  }

  private facts(r: RoomDoc, w: World): Facts {
    const map = this.hub.getMap(r.mapId), party = this.hub.play.party(w.id);
    let maps: MapDoc[] | undefined, quests: QuestLine[] | undefined;
    return {
      flags: w.flags, story: { ...freshStory(), ...w.story }, mapId: map?.id, map, party: (map?.tokens ?? []).filter((t) => t.charId), passed: this.passed.get(r.id),
      anyMap: (id) => { const m = this.hub.getMap(id); return m?.worldId === w.id ? m : undefined; },
      standing: (g) => (maps ??= this.hub.mapsOf(w.id)).reduce((a, m) => a + m.tokens.filter((t) => t.group?.toLowerCase() === g.toLowerCase() && (t.hp ?? 1) > 0).length, 0),
      npc: (id) => this.store.get<Npc>("npc", id),
      has: (k) => party.flatMap((c) => c.inventory).filter((i) => i.key === k || i.name.toLowerCase() === k.toLowerCase()).reduce((a, i) => a + i.qty, 0),
      scene: (id) => { for (const q of (quests ??= this.store.list<QuestLine>("quest", w.id))) { if (q.state.current.includes(id)) return "here"; if (q.state.visited.includes(id)) return "been"; } return undefined; },
      round: r.fight ? r.initiative.round : undefined,
      ...this.camp(w),
    };
  }

  private camp(w: World): Pick<Facts, "stock" | "day"> {
    const rs = this.store.get<Ruleset>("ruleset", w.rulesetId), camp = rs && campOf(rs, w);
    return camp ? { stock: (k, is) => stockSeen(camp, k, is), day: camp.day } : {};
  }

  private async settle(r: RoomDoc): Promise<void> {
    for (let n = 0; n < 40; n++) {
      const w = this.world(r);
      if (!w || !this.awake(r, w)) return;
      if (!r.fight) this.hub.play.lookout(r);
      if (!w.triggers?.length) { this.seen(w); return; }
      const f = this.facts(r, w);
      this.passed.delete(r.id);
      const { fire, held } = due(w.triggers, f, !!r.fight);
      // only the first: what it does may change whether the others are due
      const next = fire[0], keep = held.filter((id) => !fire.slice(1).some((t) => t.id === id));
      const here = f.map ? this.areas(w, f.map).filter((a) => f.party.some((p) => inArea(a.room, p)) || f.passed?.has(a.key)).map((a) => a.key) : [];
      const been = [...new Set([...f.story.been, ...here])];
      if (keep.join() !== f.story.held.join() || been.length !== f.story.been.length) this.edit(w.id, (s) => { s.held = keep; s.been = been; });
      // whoever waits for a track to reach its end has seen it now. Those that can't act in a fight see it after
      if (!next && !r.fight && this.seen(w)) continue;
      if (!next) { this.tell(r); return; }
      await this.run(r, next, f.story.later.find((l) => l.trigger === next.id && l.left === undefined)?.step ?? 0);
    }
    this.hub.addLog(r, { type: "system", by: "", text: "Forty triggers went off in a row, so they were stopped. Do two of them keep setting each other off?", private: true });
  }

  /** A track that came to its end and went back is only where it is again. False if there was none. */
  private seen(w: World): boolean {
    if (!w.camp?.reached) return false;
    this.edit(w.id, (_s, x) => { if (x.camp) delete x.camp.reached; });
    return true;
  }

  /** Locations that triggers on this map care about. */
  private areas(w: World, map: MapDoc): { key: string; room: Room }[] {
    const names = new Set<string>();
    for (const t of w.triggers ?? []) for (const c of t.when) if (c.k === "area" && c.map === map.id) names.add(c.area);
    return [...names].flatMap((n) => { const room = findArea(map, n); return room ? [{ key: areaKey(map.id, n), room }] : []; });
  }

  /** For somebody walking: call it for each cell. True when they should stop
   *  there, because a trigger is about to go off. */
  walk(r: RoomDoc, map: MapDoc): (p: { x: number; y: number }) => boolean {
    const w = this.world(r);
    if (!w?.triggers?.length || !this.awake(r, w)) return () => false;
    const all = this.areas(w, map), inside = new Set<string>(), start = map.tokens.filter((t) => t.charId);
    for (const a of all) if (start.some((t) => inArea(a.room, t))) inside.add(a.key);
    return (p) => {
      let stop = false;
      for (const a of all) {
        if (!inArea(a.room, p)) { inside.delete(a.key); continue; }
        if (inside.has(a.key)) continue;
        inside.add(a.key);
        this.passed.set(r.id, (this.passed.get(r.id) ?? new Set()).add(a.key));
        if (due(w.triggers!, this.facts(r, w), !!r.fight).fire.some((t) => t.when.some((c) => c.k === "area" && !c.not && areaKey(c.map, c.area) === a.key))) stop = true;
      }
      return stop;
    };
  }

  /** A creature went down. */
  beat(r: RoomDoc, t: Token): void {
    if (t.side === "friend") return;
    this.edit(r.worldId, (s) => { for (const k of new Set([t.monster, t.group])) if (k) s.beaten[k.toLowerCase()] = (s.beaten[k.toLowerCase()] ?? 0) + 1; });
  }

  /** The fight a trigger started is over: go on after a win, or keep its place. */
  fightOver(r: RoomDoc, then: { trigger: string; step: number } | undefined, won: boolean): void {
    if (then) {
      if (won) {
        void this.line(r, async () => { const t = this.world(r)?.triggers?.find((x) => x.id === then.trigger); if (t) await this.run(r, t, then.step, true); });
      } else this.edit(r.worldId, (s) => { s.later = [...s.later.filter((l) => l.trigger !== then.trigger), { trigger: then.trigger, step: then.step - 1 }]; });
    }
    this.stir(r);
  }

  // ---------------------------------------------------------------- countdowns

  private tick(): void {
    const seen = new Set<string>();
    for (const r of this.hub.openRooms()) {
      if (r.lobby || r.fight || seen.has(r.worldId)) continue;
      const w = this.world(r), s = w?.story;
      if (!s || (!Object.values(s.timers).some((t) => t.left > 0) && !s.later.some((l) => l.left !== undefined))) continue;
      seen.add(r.worldId);
      let ran = false;
      const ready: { trigger: string; step: number }[] = [];
      this.edit(r.worldId, (st) => {
        for (const t of Object.values(st.timers)) if (t.left > 0 && (t.left = Math.max(0, t.left - 1)) === 0) ran = true;
        for (const l of st.later) if (l.left !== undefined && (l.left -= 1) <= 0) ready.push({ trigger: l.trigger, step: l.step });
        st.later = st.later.filter((l) => l.left === undefined || l.left > 0);
      });
      for (const x of ready) void this.line(r, async () => { const t = this.world(r)?.triggers?.find((k) => k.id === x.trigger); if (t) await this.run(r, t, x.step, true); });
      if (ran || ready.length) this.stir(r);
      this.tell(r);
    }
  }

  clocks(w: World | undefined): Clock[] { return Object.values(w?.story?.timers ?? {}).filter((t) => t.label && t.left > 0).map((t) => ({ label: t.label!, left: t.left })); }

  /** Lost fights the party can face again from where they stand. */
  retries(r: RoomDoc, w: World | undefined): Retry[] {
    const open = w?.story?.later.filter((l) => l.left === undefined) ?? [];
    if (!w || r.fight || !open.length) return [];
    const f = this.facts(r, w);
    return open.flatMap((l) => {
      const t = w.triggers?.find((x) => x.id === l.trigger), d = t?.do[l.step];
      if (!t || d?.k !== "fight" || (t.map && t.map !== r.mapId)) return [];
      return !t.when.length || (t.any ? t.when.some((x) => holds(x, f)) : t.when.every((x) => holds(x, f))) ? [{ id: t.id, title: d.title }] : [];
    });
  }

  /** Countdowns and lost fights, for everybody's screen. */
  private tell(r: RoomDoc): void {
    const w = this.world(r), room = { clocks: this.clocks(w), retry: this.retries(r, w) }, key = JSON.stringify(room);
    if ((this.sent.get(r.id) ?? '{"clocks":[],"retry":[]}') === key) return;
    this.sent.set(r.id, key);
    this.hub.broadcastRoom(r, { t: "room", room });
  }

  // ---------------------------------------------------------------- doing

  /** The DM sets one off, whatever its conditions say. */
  fire(r: RoomDoc, id: string): Promise<void> {
    const t = this.world(r)?.triggers?.find((x) => x.id === id);
    if (!t) throw new Error("no such trigger");
    return this.line(r, async () => { await this.run(r, t, 0); this.stir(r); });
  }
  /** The players face a lost fight again. */
  retry(r: RoomDoc, id: string): Promise<void> {
    const w = this.world(r), t = w?.triggers?.find((x) => x.id === id), l = w?.story?.later.find((x) => x.trigger === id && x.left === undefined);
    if (!t || !l || r.fight || !this.retries(r, w).some((x) => x.id === id)) throw new Error("There's nothing to face again here");
    return this.line(r, () => this.run(r, t, l.step));
  }
  set(r: RoomDoc, id: string, on: boolean): void { this.edit(r.worldId, (s) => this.flip(s, id, on)); this.hub.worldChanged(r.worldId, ["world"]); this.stir(r); }
  /** Turning one on again also readies it, even if it has gone off before. */
  private flip(s: StoryState, id: string, on: boolean): void {
    s.on[id] = on;
    if (on) { delete s.fired[id]; s.held = s.held.filter((x) => x !== id); } else s.later = s.later.filter((l) => l.trigger !== id);
  }
  /** Everything back to how it was before the story began. */
  reset(r: RoomDoc): void { this.edit(r.worldId, (_s, w) => { w.story = freshStory(); }); this.hub.worldChanged(r.worldId, ["world"]); this.stir(r); }

  private async run(r: RoomDoc, t: Trigger, from: number, going = false): Promise<void> {
    const w = this.world(r);
    if (!w) return;
    if (!going) {
      this.edit(w.id, (s) => { s.fired[t.id] = (s.fired[t.id] ?? 0) + 1; s.later = s.later.filter((l) => l.trigger !== t.id || l.left !== undefined); if (!s.held.includes(t.id)) s.held.push(t.id); });
      this.hub.addLog(r, { type: "system", by: "", text: `⚡ ${t.name}: ${this.sentence(w, t)}`, data: { trigger: t.id }, private: true });
    }
    for (let i = from; i < t.do.length; i++) if (await this.act(r, t, t.do[i]!, i) === "stop") break;
    this.hub.worldChanged(w.id, ["world", "quests", "npcs"]);
  }

  private sentence(w: World, t: Trigger): string {
    const s = sayTrigger(t, namesFrom({ maps: this.hub.mapsOf(w.id), npcs: this.store.list<Npc>("npc", w.id), lore: this.store.list<LoreEntry>("lore", w.id), quests: this.store.list<QuestLine>("quest", w.id), triggers: w.triggers ?? [], rs: this.store.get<Ruleset>("ruleset", w.rulesetId), terrain: TERRAIN }));
    return s.when;
  }

  private async act(r: RoomDoc, t: Trigger, d: TriggerDo, i: number): Promise<"stop" | void> {
    const w = this.world(r)!, rs = this.store.get<Ruleset>("ruleset", w.rulesetId), play = this.hub.play;
    const mapOf = (id: string | undefined): MapDoc | undefined => { const m = this.hub.getMap(id); return m?.worldId === w.id ? m : undefined; };
    const changed = (m: MapDoc) => { this.hub.saveMap(m); if (m.id === r.mapId) this.hub.sendMapToRoom(r); };
    switch (d.k) {
      case "narrate": await this.hub.speakNarration(r, d.text); return;
      case "say": {
        const npc = this.store.get<Npc>("npc", d.npc);
        if (!npc) return;
        if (!npc.known) { npc.known = true; this.store.put("npc", npc); this.hub.worldChanged(w.id, ["npcs"]); }
        await this.hub.npcSays(r, npc, d.text, !r.fight);
        return;
      }
      case "flags": this.edit(w.id, (_s, x) => { const set = new Set([...x.flags, ...(d.set ?? [])]); for (const f of d.clear ?? []) set.delete(f); x.flags = [...set]; }); return;
      case "lore": {
        const l = this.store.get<LoreEntry>("lore", d.lore);
        if (l && l.visibility !== "public") { l.visibility = "public"; this.store.put("lore", l); this.hub.worldChanged(w.id, ["lore"]); this.hub.addLog(r, { type: "system", by: "", text: `New lore: ${l.title}` }); }
        return;
      }
      case "spawn": {
        const m = mapOf(d.map), def = rs?.bestiary?.find((b) => b.key === d.creature);
        if (!m || !def) return;
        const n = Math.min(20, Math.max(1, d.count + (d.perCompanion ?? 0) * Math.max(0, play.party(w.id).length - 1)));
        const made = placeUnits(m, def, spawnCells(m, d.area, n), { id: () => newId("mo"), group: d.group, side: d.side, watch: d.watch, image: w.art?.monsters[def.key]?.token });
        if (r.fight && m.id === r.mapId) play.reinforce(r, made);
        changed(m);
        return;
      }
      case "remove": {
        for (const m of this.hub.mapsOf(w.id)) { const n = m.tokens.length; m.tokens = m.tokens.filter((k) => k.group?.toLowerCase() !== d.group.toLowerCase()); if (m.tokens.length !== n) changed(m); }
        return;
      }
      case "fight": {
        const enc: Encounter = { title: d.title, intro: d.intro ?? "", victory: d.victory ?? "", monsters: d.monsters ?? [], at: d.area, xp: d.xp, items: d.items };
        if (r.fight || !play.triggerFight(r, enc, { group: d.group, then: { trigger: t.id, step: i + 1 } })) {
          this.edit(w.id, (s) => { s.later = [...s.later.filter((l) => l.trigger !== t.id), { trigger: t.id, step: i }]; });
        }
        return "stop";
      }
      case "give": {
        if (!rs) return;
        if (d.items?.length) play.reward(r, rs, w, d.items);
        if (Object.values(d.coins ?? {}).some((v) => v > 0)) play.loot(r, rs, w, { lines: [], coins: d.coins! }, undefined, true);
        if (d.xp) play.award(r, rs, w, d.xp);
        return;
      }
      case "harm": {
        const m = this.hub.getMap(r.mapId);
        if (!rs || (d.map && d.map !== r.mapId)) return;
        const area = d.area && m ? findArea(m, d.area) : undefined;
        if (d.text) this.hub.addLog(r, { type: "narration", by: "Narrator", text: d.text });
        for (const ch of play.party(w.id).filter((c) => !c.dead)) {
          const tk = m?.tokens.find((k) => k.charId === ch.id);
          if (d.area && !(area && tk && inArea(area, tk))) continue;
          this.hub.addLog(r, { type: "system", by: "", text: play.harm(r, rs, ch, d.dice), data: { tone: "bad" } });
        }
        return;
      }
      case "reveal": {
        const m = mapOf(d.map), a = m && findArea(m, d.area);
        if (!m || !a) return;
        for (let y = Math.max(0, a.y - 1); y <= Math.min(m.height - 1, a.y + a.h); y++) for (let x = Math.max(0, a.x - 1); x <= Math.min(m.width - 1, a.x + a.w); x++) m.fog.revealed[y * m.width + x] = 1;
        changed(m);
        return;
      }
      case "door": {
        const m = mapOf(d.map), o = m && findObject(m, d.object);
        if (!m || !o) return;
        if (d.to === "open") Object.assign(o.props, { open: true, locked: false });
        else if (d.to === "unlocked") o.props.locked = false;
        else Object.assign(o.props, { open: false, locked: d.to === "locked" });
        if (o.type === "chest") delete o.props.open; // a chest is opened by whoever wants what's in it
        if (m.id === r.mapId) for (const k of m.tokens) if (k.charId) this.hub.revealAround(m, k);
        changed(m);
        return;
      }
      case "object": {
        const m = mapOf(d.map), o = m && findObject(m, d.object);
        if (!m || !o) return;
        o.hidden = d.to === "hidden";
        changed(m);
        return;
      }
      case "terrain": {
        const m = mapOf(d.map), a = m && findArea(m, d.area), code = m?.terrain.find((k) => k.key === d.terrain)?.code;
        if (!m || !a || code === undefined) return;
        for (let y = Math.max(0, a.y); y < Math.min(m.height, a.y + a.h); y++) for (let x = Math.max(0, a.x); x < Math.min(m.width, a.x + a.w); x++) m.cells[y * m.width + x] = code;
        // nobody is left standing inside a new wall
        const ok = walkable(m), taken = new Set(m.tokens.map((k) => k.y * m.width + k.x));
        for (const k of m.tokens) if (!ok(k.x, k.y)) { const p = nearest(m, k, taken); if (p) { k.x = p.x; k.y = p.y; taken.add(p.y * m.width + p.x); } }
        if (m.id === r.mapId) for (const k of m.tokens) if (k.charId) this.hub.revealAround(m, k);
        changed(m);
        return;
      }
      case "move": { const m = mapOf(d.map); if (m && rs) this.hub.goToMap(r, m, d.area); return; }
      case "scene": await this.hub.goToScene(r, d.scene, true); return;
      case "timer": this.edit(w.id, (s) => { if (d.seconds > 0) s.timers[d.timer] = { left: Math.round(d.seconds), ...(d.label ? { label: d.label } : {}) }; else delete s.timers[d.timer]; }); this.tell(r); return;
      case "wait": this.edit(w.id, (s) => { s.later.push({ trigger: t.id, step: i + 1, left: Math.max(1, Math.round(d.seconds)) }); }); return "stop";
      case "switch": this.edit(w.id, (s) => this.flip(s, d.trigger, d.on)); return;
      case "stock": if (rs) play.stock(r, rs, w.id, { [d.what]: d.n }); return;
      case "condition": {
        const m = this.hub.getMap(r.mapId);
        if (!rs || (d.map && d.map !== r.mapId)) return;
        const area = d.area && m ? findArea(m, d.area) : undefined;
        if (d.text) this.hub.addLog(r, { type: "narration", by: "Narrator", text: d.text });
        for (const ch of play.party(w.id).filter((c) => !c.dead)) {
          const tk = m?.tokens.find((k) => k.charId === ch.id);
          if (!d.area || (area && tk && inArea(area, tk))) play.ail(r, rs, ch, [d.condition]);
        }
        play.refresh(r);
        return;
      }
    }
  }
}

/** Free cells in a location, from its middle outwards; more around it if it is small. */
export function spawnCells(m: MapDoc, area: string | undefined, n: number): { x: number; y: number }[] {
  const a = area ? findArea(m, area) : undefined, ok = walkable(m), taken = new Set(m.tokens.map((t) => t.y * m.width + t.x));
  const party = m.tokens.filter((t) => t.charId);
  const from = a ? { x: Math.floor(a.x + a.w / 2), y: Math.floor(a.y + a.h / 2) } : party[0] ?? { x: Math.floor(m.width / 2), y: Math.floor(m.height / 2) };
  const start = ok(from.x, from.y) ? from : nearest(m, from, new Set()) ?? from;
  let near = freeNear(m, start, 400, taken, 14);
  if (a) near = [...near.filter((p) => inArea(a, p)), ...near.filter((p) => !inArea(a, p))];
  else if (party.length) near = [...near.filter((p) => party.every((t) => cellsApart(m.grid, t, p) >= 5)), ...near];
  return near.slice(0, n);
}

/** The closest cell that can be stood on, walls or not in between. */
export function nearest(m: MapDoc, at: { x: number; y: number }, taken: Set<number>): { x: number; y: number } | undefined {
  const ok = walkable(m);
  return closest(m, at, (x, y) => ok(x, y) && !taken.has(y * m.width + x));
}

