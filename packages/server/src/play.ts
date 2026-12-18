// Playing a character: heroes and companions, fights run by the server, rests,
// levelling up, inventories, shops, scene checks and recruiting.
//
// The rules live in the engine (character.ts, combat.ts). This module decides
// whose turn it is, checks that the sender may act for that character, saves
// the result and tells the table. Monsters and scenes run themselves here, so a
// single player needs no game master.

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  afflict, build, campOf, changeStock, craft, daysLeft, leaveMap, passDay, travel, type CampLine, type CampState, type CampTurn,
  addItem, addLoot, attune, sellPrice, availableEdges, buildSheet, cellsApart, checkAction, checkTarget, clearLine, closest, pushed, createCharacter, editCharacter, cryptoRng, deathSave, endFight, equip, exportParty, freeNear, hurt, inFront, isDown, isStable,
  hpRule, itemDef, landAttack, levelUp, longRest, monsterRider, monsterSpec, moveField, newTurn, pathIn, payFor, performAction, pickAttack, reactionsTo, readPartyFile, roll, rollAttack, rollCheck, shortRest, slotFor, speedOf, takeItem, testFlags, tickTurn, useReaction, visibleCells, walkable,
  type Character, type Encounter, type Fighter, type HeroEdit, type FightLog, type MapDoc, type NewCharacter, type NodeCheck, type Npc, type PendingAttack, type QuestLine, type QuestNode, type Ruleset, type SheetAction, type Token, type TurnState, type World,
} from "@tta/engine";
import { newId, type Store } from "./db.ts";
import type { Hub, LogEntry, Member, RoomDoc } from "./rooms.ts";

export interface FightState {
  /** Tokens of characters who have had a turn in this fight. */
  acted?: string[]; title: string; enc: Encounter; questId?: string; nodeId?: string; turn: TurnState | null; /** Where everyone stood, for another try. */ retries: number;
  /** Lost fights are counted under this. */
  key?: string;
  /** The trigger that started it, and where it goes on once it's won. */
  then?: { trigger: string; step: number } }

interface Prompt { id: string; charId: string; text: string; options: { key: string; name: string; summary: string }[]; until: number; done: (key: string | null) => void }
type Msg = { t: string; [k: string]: unknown };
export interface PlayCtx { r: RoomDoc; me: Member; dm: boolean; world: World; rs: Ruleset }

const PACE = Number(process.env.TTA_PACE ?? 1);
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms * PACE));
const REACT_MS = 25_000;

export class Play {
  private hub: Hub;
  private store: Store;
  private partyDir: string;
  private prompts = new Map<string, Prompt>();
  private running = new Set<string>();
  private mirror = new Map<string, NodeJS.Timeout>();

  constructor(hub: Hub, store: Store, dataDir: string) {
    this.hub = hub;
    this.store = store;
    this.partyDir = join(dataDir, "parties");
    mkdirSync(this.partyDir, { recursive: true });
  }

  // ---------------------------------------------------------------- characters

  characters(worldId: string): Character[] { return this.store.list<Character>("character", worldId).sort((a, b) => a.created - b.created); }
  party(worldId: string): Character[] { return this.characters(worldId).filter((c) => c.inParty); }
  private rules(world: World): Ruleset {
    const rs = this.store.get<Ruleset>("ruleset", world.rulesetId);
    if (!rs) throw new Error("the world has no rule set");
    return rs;
  }

  private save(ch: Character): void {
    this.store.put("character", ch);
    this.mirrorParty(ch.worldId);
  }

  /** Keeps data/parties/<world>.json in step: every player with levels, skills
   *  and inventory, readable without the app. */
  private mirrorParty(worldId: string): void {
    clearTimeout(this.mirror.get(worldId));
    this.mirror.set(worldId, setTimeout(() => {
      this.mirror.delete(worldId);
      try {
        const file = join(this.partyDir, `${worldId}.json`);
        writeFileSync(`${file}.tmp`, JSON.stringify(this.exportFile(worldId), null, 2));
        renameSync(`${file}.tmp`, file);
      } catch (e) { console.warn("[party file]", (e as Error).message); }
    }, 400));
  }

  exportFile(worldId: string) {
    const world = this.store.get<World>("world", worldId);
    if (!world) throw new Error("no such world");
    return exportParty(this.rules(world), world, this.party(worldId));
  }

  /** Characters in the file replace those with the same id here; others are added. */
  importFile(worldId: string, data: unknown, playedBy?: string): Character[] {
    const world = this.store.get<World>("world", worldId);
    if (!world) throw new Error("no such world");
    const rs = this.rules(world);
    const list = readPartyFile(rs, data);
    const here = new Map(this.characters(worldId).map((c) => [c.id, c]));
    return list.map((ch) => {
      const old = here.get(ch.id);
      ch.worldId = worldId;
      ch.rulesetId = rs.id;
      if (!old) ch.id = newId("ch");
      // pictures are files on one machine: keep ours when the file's are unknown here
      ch.sprite = ch.sprite && this.store.get("asset", ch.sprite) ? ch.sprite : old?.sprite;
      ch.token = ch.token && this.store.get("asset", ch.token) ? ch.token : old?.token;
      ch.playedBy = old?.playedBy ?? playedBy;
      ch.inParty = true;
      this.save(ch);
      return ch;
    });
  }

  flush(): void {
    for (const [id, t] of this.mirror) { clearTimeout(t); try { writeFileSync(join(this.partyDir, `${id}.json`), JSON.stringify(this.exportFile(id), null, 2)); } catch { /* world gone */ } }
    this.mirror.clear();
  }

  /** Who may act for a character: its player, the DM, or anyone in a solo game. */
  private controls(c: PlayCtx, ch: Character): boolean {
    if (c.dm || c.r.mode === "solo-player") return true;
    if (ch.playedBy === c.me.id) return true;
    const owner = c.r.members.find((m) => m.id === ch.playedBy);
    return ch.kind === "companion" && (!owner || !owner.online); // companions follow whoever is here
  }
  private mine(c: PlayCtx, id: unknown, draft = false): Character {
    const ch = this.store.get<Character>("character", String(id ?? ""));
    if (!ch || ch.worldId !== c.world.id) throw new Error("no such character");
    if (!this.controls(c, ch)) throw new Error(`${ch.name} is someone else's character`);
    if (ch.draft && !draft) throw new Error(`${ch.name} hasn't joined the party yet`);
    return ch;
  }

  sendParty(r: RoomDoc): void { this.hub.broadcastRoom(r, { t: "party", characters: this.characters(r.worldId) }); this.hub.triggers.stir(r); }
  private sendFight(r: RoomDoc): void { this.hub.broadcastRoom(r, { t: "room", room: { initiative: r.initiative, fight: r.fight ? { title: r.fight.title, turn: r.fight.turn } : null } }); this.hub.saveRoom(r); this.hub.triggers.stir(r); }

  // ---------------------------------------------------------------- tokens

  /** Puts the party's tokens on the map, near a room or where they already are. */
  placeParty(r: RoomDoc, map: MapDoc, world: World, rs: Ruleset, at?: string, force = false): void {
    const party = this.party(world.id).filter((c) => !c.dead);
    // somebody joining later walks in beside the others
    const there = force ? undefined : map.tokens.find((t) => t.charId && party.some((c) => c.id === t.charId));
    const spot = there ?? this.spot(map, at);
    const taken = new Set(map.tokens.filter((t) => !t.charId).map((t) => t.y * map.width + t.x));
    if (there) for (const t of map.tokens) taken.add(t.y * map.width + t.x);
    const free = freeNear(map, spot, party.length + 2, taken, 20);
    for (const ch of party) {
      let t = map.tokens.find((x) => x.charId === ch.id);
      if (t && !force) { this.syncToken(t, ch, rs); continue; }
      const p = free.shift() ?? spot;
      if (!t) { t = { id: `pc-${ch.id}`, name: ch.name, x: p.x, y: p.y, size: 1, color: ch.color ?? "#4f8fe8", kind: "pc", charId: ch.id }; map.tokens.push(t); } else { t.x = p.x; t.y = p.y; }
      this.syncToken(t, ch, rs);
    }
    map.tokens = map.tokens.filter((t) => !t.charId || party.some((c) => c.id === t.charId));
    for (const t of map.tokens) if (t.charId) this.hub.revealAround(map, t);
    this.dressScene(r, map, world, force);
    this.hub.saveMap(map);
    this.hub.sendMapToRoom(r);
  }

  /** The people in the scene stand on the map near the party, so players can
   *  walk up to them. Tokens a DM placed are left alone. */
  private dressScene(r: RoomDoc, map: MapDoc, world: World, again = false): void {
    const scene = (t: { id: string }) => t.id.startsWith("scene-");
    const here = this.party(world.id).length ? this.hub.hereNow(world).map((id) => this.store.get<Npc>("npc", id)).filter((n): n is Npc => !!n && !n.bond?.recruited) : [];
    map.tokens = map.tokens.filter((t) => !scene(t) || (!again && here.some((n) => n.id === t.npcId)));
    const lead = map.tokens.find((t) => t.charId);
    const missing = here.filter((n) => !map.tokens.some((t) => t.npcId === n.id));
    if (!lead || !missing.length || r.fight) return;
    const at = (t: { x: number; y: number }) => t.y * map.width + t.x;
    const taken = new Set(map.tokens.map(at)), clear = new Set(taken);
    // not shoulder to shoulder: a step or two away
    for (let y = lead.y - 1; y <= lead.y + 1; y++) for (let x = lead.x - 1; x <= lead.x + 1; x++) clear.add(y * map.width + x);
    const spots = freeNear(map, lead, missing.length * 2, clear, 6).filter((_, i) => i % 2 === 0);
    const spare = freeNear(map, lead, missing.length, taken, 8);
    missing.forEach((n, i) => {
      const p = spots[i] ?? spare[i];
      if (p) map.tokens.push({ id: `scene-${n.id}`, name: n.name, x: p.x, y: p.y, size: 1, color: n.disposition === "hostile" ? "#b0413e" : "#5fb3a3", kind: "npc", npcId: n.id, image: n.token });
    });
  }

  private syncToken(t: Token, ch: Character, rs: Ruleset): void {
    const s = buildSheet(rs, ch);
    Object.assign(t, { name: ch.name, owner: ch.playedBy, image: ch.token, hp: s.hp, maxHp: s.maxHp, conditions: ch.conditions, effects: ch.effects ?? [], color: ch.color ?? t.color });
  }

  /** The middle of a room by name or kind; the entrance (or any floor) without one. */
  private spot(map: MapDoc, at?: string): { x: number; y: number } {
    const ok = walkable(map);
    const want = at?.toLowerCase();
    const thing = want ? map.objects.find((x) => x.name?.toLowerCase().includes(want)) : undefined;
    const rm = (want && (map.rooms.find((x) => x.drawn && x.name?.toLowerCase() === want) ?? map.rooms.find((x) => x.name?.toLowerCase().includes(want) || x.kind === want))) || (!want && map.rooms.find((x) => x.kind === "entrance" || x.kind === "deployment")) || undefined;
    const c = !rm && thing ? { x: thing.x, y: thing.y } : rm ? { x: Math.floor(rm.x + rm.w / 2), y: Math.floor(rm.y + rm.h / 2) } : { x: Math.floor(map.width / 2), y: Math.floor(map.height / 2) };
    return closest(map, c, ok) ?? c;
  }

  // ---------------------------------------------------------------- fighters

  private fighters(r: RoomDoc, rs: Ruleset): Fighter[] {
    const map = this.hub.getMap(r.mapId);
    const out: Fighter[] = [];
    for (const ch of this.party(r.worldId)) {
      const t = map?.tokens.find((x) => x.charId === ch.id);
      const s = buildSheet(rs, ch);
      out.push({ id: t?.id ?? `pc-${ch.id}`, name: ch.name, side: "party", x: t?.x ?? 0, y: t?.y ?? 0, size: 1, grid: map?.grid ?? "hex", hp: Math.min(ch.hp, s.maxHp), maxHp: s.maxHp, tempHp: ch.tempHp, effects: ch.effects ?? [], conditions: ch.conditions, reacted: !!t?.reacted, ch, inCover: this.inCover(map, t) });
    }
    if (r.fight) for (const t of map?.tokens ?? []) {
      if (!t.monster || t.idle) continue;
      const m = rs.bestiary?.find((b) => b.key === t.monster);
      if (m) out.push({ id: t.id, name: t.name, side: t.side === "friend" ? "party" : "foe", x: t.x, y: t.y, size: t.size, grid: map!.grid, hp: t.hp ?? m.maxHp, maxHp: t.maxHp ?? m.maxHp, tempHp: 0, effects: t.effects ?? [], conditions: t.conditions ?? [], reacted: !!t.reacted, monster: m, inCover: this.inCover(map, t) });
    }
    return out;
  }

  private inCover(map: MapDoc | undefined, t: Token | undefined): boolean {
    if (!map || !t) return false;
    const cover = new Set(map.terrain.filter((x) => x.key === "rubble" || x.key === "crater" || x.key === "forest" || x.key === "building").map((x) => x.code));
    return cover.has(map.cells[t.y * map.width + t.x]!);
  }

  /** Writes fighters back to their tokens and sheets, with floating numbers. */
  private commit(r: RoomDoc, rs: Ruleset, all: Fighter[]): void {
    const map = this.hub.getMap(r.mapId);
    for (const f of all) {
      const t = map?.tokens.find((x) => x.id === f.id);
      if (t) {
        const diff = f.hp - (t.hp ?? f.hp);
        if (diff) this.hub.broadcastRoom(r, { t: "fx", tokenId: t.id, amount: diff });
        if (t.monster && f.hp <= 0 && (t.hp ?? f.maxHp) > 0) this.hub.triggers.beat(r, t);
        Object.assign(t, { x: f.x, y: f.y, hp: f.hp, maxHp: f.maxHp, effects: f.effects, conditions: f.conditions, reacted: f.reacted });
        if (t.kind === "pc" && map) this.hub.revealAround(map, t);
      }
      if (f.ch) {
        Object.assign(f.ch, { hp: f.hp, tempHp: f.tempHp, effects: f.effects, conditions: f.conditions });
        const max = buildSheet(rs, f.ch).maxHp;
        f.ch.hp = Math.min(f.ch.hp, max);
        this.save(f.ch);
      }
    }
    if (map) { this.hub.saveMap(map); this.hub.sendMapToRoom(r); }
    this.sendParty(r);
  }

  private log(r: RoomDoc, logs: FightLog[], by = ""): void {
    for (const l of logs) this.hub.addLog(r, { type: l.steps?.length ? "resolution" : "system", by, text: l.text, data: { steps: l.steps, outcome: l.outcome, kind: l.kind, tone: l.tone } });
  }

  // ---------------------------------------------------------------- messages

  /** Returns false when the message isn't one of ours. */
  async handle(c: PlayCtx, m: Msg): Promise<boolean> {
    const { r, world, rs, me } = c;
    const str = (k: string, max = 2000) => String(m[k] ?? "").slice(0, max).trim();
    const peace = () => { if (r.fight) throw new Error("Not in the middle of a fight"); };
    if (me.role === "spectator" && /^(pc|fight|turn|party|shop|node|recruit|camp)\./.test(m.t)) throw new Error("Spectators can only watch");

    switch (m.t) {
      case "pc.create": {
        const o = m.character as Partial<NewCharacter> | undefined;
        if (!o?.classKey) throw new Error("A hero needs a calling");
        const ch = createCharacter(rs, { worldId: world.id, name: o.name ?? "", classKey: String(o.classKey), ancestry: String(o.ancestry ?? "").slice(0, 80), background: String(o.background ?? "").slice(0, 200), appearance: String(o.appearance ?? "").slice(0, 1000), story: String(o.story ?? "").slice(0, 2000), abilities: o.abilities, skills: o.skills, choices: o.choices, kind: "pc" }, newId("ch"));
        // borrow the look of a ready-made hero of the same calling, until they have their own picture
        const looks = this.characters(world.id).filter((x) => x.classKey === ch.classKey && x.sprite && x.kind === "pc"), look = looks.find((x) => !x.playedBy) ?? looks[0];
        const asked = this.characters(world.id).find((x) => x.id === str("lookOf"));
        ch.sprite = (asked ?? look)?.sprite;
        ch.token = (asked ?? look)?.token;
        this.hold(c, ch);
        return true;
      }
      case "pc.claim": {
        const ch = this.store.get<Character>("character", str("charId"));
        if (!ch || ch.worldId !== world.id) throw new Error("no such character");
        const owner = r.members.find((x) => x.id === ch.playedBy);
        if (ch.playedBy && ch.playedBy !== me.id && owner?.online && !c.dm) throw new Error(`${owner.name} is playing ${ch.name}`);
        // somebody already on the road can be taken over as they are
        if (ch.inParty) this.join(c, ch); else this.hold(c, ch);
        return true;
      }
      case "pc.edit": {
        const ch = this.mine(c, m.charId, true);
        if (!ch.draft) throw new Error(`${ch.name} has set out already`);
        const e = m.character as HeroEdit | undefined;
        if (!e || typeof e !== "object") throw new Error("There's nothing to change");
        this.save(editCharacter(rs, ch, e));
        this.sendParty(r);
        return true;
      }
      case "pc.look": {
        const ch = this.mine(c, m.charId, true), look = ch.looks?.find((l) => l.sprite === m.sprite);
        if (!look) throw new Error("That picture isn't theirs");
        Object.assign(ch, look);
        this.save(ch);
        if (ch.inParty) this.refresh(r); else this.sendParty(r);
        return true;
      }
      case "pc.release": {
        const ch = this.mine(c, m.charId, true);
        if (!ch.draft) throw new Error(`${ch.name} has set out already`);
        this.putBack(ch);
        this.sendParty(r);
        return true;
      }
      case "pc.ready": {
        const ch = this.mine(c, m.charId, true);
        if (!ch.draft) return true;
        peace();
        if (!ch.name.trim() || ch.name === "Nameless") throw new Error("Give your hero a name first");
        ch.draft = undefined;
        this.join(c, ch);
        return true;
      }
      case "pc.unready": { // second thoughts, before the story begins
        const ch = this.mine(c, m.charId);
        if (!r.lobby) throw new Error("The story has begun");
        ch.draft = {};
        ch.inParty = false;
        this.save(ch);
        this.resync(r, rs, world);
        return true;
      }
      case "pc.leave": {
        peace();
        const ch = this.mine(c, m.charId);
        ch.inParty = false;
        ch.playedBy = undefined;
        this.save(ch);
        const map = this.hub.getMap(r.mapId);
        if (map) { map.tokens = map.tokens.filter((t) => t.charId !== ch.id); this.hub.saveMap(map); this.hub.sendMapToRoom(r); }
        this.hub.addLog(r, { type: "system", by: "", text: `${ch.name} stays behind.` });
        this.sendParty(r);
        return true;
      }
      case "pc.act": await this.act(c, this.mine(c, m.charId), m); return true;
      case "pc.move": await this.move(c, this.mine(c, m.charId), Math.round(Number(m.x)), Math.round(Number(m.y))); return true;
      case "pc.deathsave": {
        const ch = this.mine(c, m.charId), turn = r.fight?.turn;
        if (!turn || turn.charId !== ch.id || turn.deathSave !== "pending") throw new Error("There's no death save to make now");
        const all = this.fighters(r, rs), f = all.find((x) => x.ch?.id === ch.id)!;
        const l = deathSave(f);
        turn.deathSave = "done";
        this.log(r, [l], ch.name);
        if (f.hp > 0) { f.conditions = f.conditions.filter((x) => x !== "unconscious"); r.fight!.turn = { ...newTurn(rs, f, r.initiative.round), deathSave: undefined }; }
        this.commit(r, rs, all);
        this.sendFight(r);
        if (f.hp <= 0) { await pause(900); await this.endTurn(c); }
        return true;
      }
      case "pc.react": {
        const p = this.prompts.get(r.id);
        if (p && p.id === m.id && this.controls(c, this.store.get<Character>("character", p.charId)!)) p.done(typeof m.key === "string" ? m.key : null);
        return true;
      }
      case "pc.level": {
        peace();
        const ch = this.mine(c, m.charId);
        const { character, gained, hpRoll } = levelUp(rs, ch, { picks: (m.picks ?? {}) as Record<string, string[]>, hp: m.hp === "roll" ? "roll" : "average" });
        this.save(character);
        const s = buildSheet(rs, character);
        this.hub.addLog(r, { type: "system", by: "", text: `${ch.name} reaches ${s.levelName.toLowerCase()} ${s.level}! ${hpRoll && m.hp === "roll" ? `Rolled ${hpRoll} for hit points. ` : ""}Gained: ${gained.join(", ")}.`, data: { tone: "good" } });
        this.resync(r, rs, world);
        return true;
      }
      case "pc.equip": {
        const ch = this.mine(c, m.charId);
        const it = ch.inventory.find((x) => x.id === m.itemId);
        if (it && r.fight) {
          if (r.fight.turn?.charId !== ch.id) throw new Error("Wait for your turn to change gear");
          const slot = itemDef(rs, it)?.slot;
          if (slot === "armour" || slot === "shield") throw new Error("There's no time to change armour in a fight");
        }
        equip(rs, ch, String(m.itemId), m.on !== false);
        this.keepHp(rs, ch);
        this.resync(r, rs, world);
        return true;
      }
      case "pc.attune": {
        peace();
        const ch = this.mine(c, m.charId);
        attune(rs, ch, String(m.itemId), m.on !== false);
        this.keepHp(rs, ch);
        this.resync(r, rs, world);
        return true;
      }
      case "pc.give": {
        peace();
        const ch = this.mine(c, m.charId), to = this.store.get<Character>("character", str("to"));
        if (!to || to.worldId !== world.id || !to.inParty || to.id === ch.id) throw new Error("Give it to whom?");
        const it = takeItem(ch, String(m.itemId), Math.max(1, Math.floor(Number(m.qty) || 1)));
        const given = addItem(rs, to, it.key ?? it.name, Math.max(1, Math.floor(Number(m.qty) || 1)));
        if (!it.key) given.description = it.description;
        this.save(ch); this.save(to);
        this.hub.addLog(r, { type: "system", by: "", text: `${ch.name} hands ${it.name} to ${to.name}.` });
        this.resync(r, rs, world);
        return true;
      }
      case "pc.drop": {
        const ch = this.mine(c, m.charId);
        const it = takeItem(ch, String(m.itemId), Math.max(1, Math.floor(Number(m.qty) || 1)));
        this.save(ch);
        this.hub.addLog(r, { type: "system", by: "", text: `${ch.name} leaves ${it.name} behind.` });
        this.resync(r, rs, world);
        return true;
      }
      case "pc.notes": { const ch = this.mine(c, m.charId); ch.notes = str("notes", 8000); this.save(ch); this.sendParty(r); return true; }
      case "pc.check": {
        const ch = this.mine(c, m.charId), s = buildSheet(rs, ch), skill = str("skill", 40);
        const out = rollCheck(rs, s, skill, Math.max(0, Math.min(40, Number(m.dc) || 0)) || (rs.style === "wargame" ? 8 : 12), ch.effects);
        this.hub.addLog(r, { type: "resolution", by: ch.name, text: `${ch.name}: ${out.text}`, data: { kind: out.kind, steps: out.steps } });
        return true;
      }
      case "turn.end": {
        const turn = r.fight?.turn;
        if (!turn?.charId) throw new Error("It isn't your turn");
        this.mine(c, turn.charId);
        if (turn.deathSave === "pending") throw new Error("Roll the death saving throw first");
        await this.endTurn(c);
        return true;
      }
      case "fight.start": {
        if (r.fight) throw new Error("There's a fight on already");
        const { q, node } = this.node(c, str("nodeId"));
        if (!node.encounter) throw new Error("There's nothing to fight here");
        if (world.flags.includes(`won.${node.id}`)) throw new Error("You've already won this fight");
        this.startFight(c, node.encounter, q.id, node.id);
        return true;
      }
      case "fight.flee": {
        if (!r.fight) throw new Error("There's no fight to run from");
        if (!c.dm && !this.party(world.id).some((ch) => this.controls(c, ch))) throw new Error("Only the party can decide that");
        this.hub.addLog(r, { type: "system", by: "", text: "You break off and fall back. They don't follow far." });
        const { then } = r.fight;
        this.stopFight(r, rs, world, false, true);
        this.hub.triggers.fightOver(r, then, false);
        return true;
      }
      case "node.check": await this.nodeCheck(c, str("nodeId"), str("checkId"), this.mine(c, m.charId)); return true;
      case "party.rest":
        peace();
        // two who press it at once mean the same night
        if (m.kind === "long" && rs.survival && typeof m.day === "number" && m.day !== this.camp(world.id, rs).day) return true;
        await this.rest(c, m.kind === "long" ? "long" : "short"); return true;
      case "camp.build": { peace(); const camp = this.atCamp(c), n = build(rs.survival!, camp, str("key", 80)); this.keepCamp(world.id, n.camp); this.tellCamp(r, n.lines); return true; }
      case "camp.craft": {
        peace();
        const camp = this.atCamp(c), ch = this.mine(c, m.charId), n = craft(rs.survival!, camp, str("key", 80)), it = addItem(rs, ch, n.made.item, n.made.qty ?? 1);
        this.save(ch);
        this.keepCamp(world.id, n.camp);
        this.hub.addLog(r, { type: "loot", by: "", text: `${ch.name} takes ${(n.made.qty ?? 1) > 1 ? `${n.made.qty}× ` : ""}${it.name}.` });
        this.resync(r, rs, world);
        return true;
      }
      case "camp.store": {
        peace();
        this.atCamp(c);
        const ch = this.mine(c, m.charId), it = ch.inventory.find((x) => x.id === m.itemId), worth = it && itemDef(rs, it)?.supply;
        if (!it || !worth) throw new Error(`Nobody at ${rs.survival!.camp} has a use for that`);
        const n = Math.max(1, Math.min(it.qty, Math.floor(Number(m.qty) || 1))), name = it.name;
        takeItem(ch, it.id, n);
        this.save(ch);
        this.hub.addLog(r, { type: "system", by: "", text: `${ch.name} puts ${n > 1 ? `${n}× ` : ""}${name} into the stores.` });
        this.stock(r, rs, world.id, Object.fromEntries(Object.entries(worth).map(([k, v]) => [k, v * n])));
        this.resync(r, rs, world);
        return true;
      }
      case "camp.set": { // the DM's own hand on the scales
        if (!c.dm) throw new Error("Only the DM can do that");
        this.camp(world.id, rs);
        this.stock(r, rs, world.id, { [str("key", 80)]: Math.max(-1e6, Math.min(1e6, Number(m.by) || 0)) });
        return true;
      }
      case "party.export": this.hub.sendTo(r, me.id, { t: "party.file", file: this.exportFile(world.id) }); return true;
      case "party.import": {
        peace();
        const list = this.importFile(world.id, m.file, me.id);
        this.hub.addLog(r, { type: "system", by: "", text: `Back at the table from the party file: ${list.map((x) => x.name).join(", ")}.` });
        this.resync(r, rs, world);
        return true;
      }
      case "shop.buy": {
        peace();
        const ch = this.mine(c, m.charId), npc = this.npc(world, m.npcId);
        const s = npc.shop?.find((x) => x.item === m.item);
        if (!s) throw new Error(`${npc.name} doesn't sell that`);
        this.pay(rs, ch, s.price, s.currency);
        const it = addItem(rs, ch, s.item, 1);
        this.save(ch);
        this.hub.addLog(r, { type: "loot", by: "", text: `${ch.name} buys ${it.name} from ${npc.name} for ${s.price} ${s.currency}.` });
        this.sendParty(r);
        return true;
      }
      case "shop.sell": {
        peace();
        const ch = this.mine(c, m.charId), npc = this.npc(world, m.npcId);
        if (!npc.shop?.length) throw new Error(`${npc.name} isn't buying`);
        const it = ch.inventory.find((x) => x.id === m.itemId);
        const worth = sellPrice(rs, it);
        if (!it || !worth) throw new Error("Nobody pays for that");
        takeItem(ch, it.id, 1);
        ch.coins[worth.currency] = (ch.coins[worth.currency] ?? 0) + worth.amount;
        this.save(ch);
        this.hub.addLog(r, { type: "loot", by: "", text: `${ch.name} sells ${it.name} to ${npc.name} for ${worth.amount} ${worth.currency}.` });
        this.sendParty(r);
        return true;
      }
      case "recruit.give": await this.meetNeed(c, this.npc(world, m.npcId)); return true;
      case "recruit.join": await this.recruit(c, this.npc(world, m.npcId)); return true;
    }
    return false;
  }

  private npc(world: World, id: unknown): Npc {
    const n = this.store.get<Npc>("npc", String(id ?? ""));
    if (!n || n.worldId !== world.id) throw new Error("no such NPC");
    return n;
  }

  /** Keeps a hero for a player to make their own before they set out. */
  private hold(c: PlayCtx, ch: Character): void {
    const { r, world, me } = c;
    for (const x of this.characters(world.id)) if (x.draft && x.playedBy === me.id && x.id !== ch.id) this.putBack(x);
    if (!ch.draft) ch.draft = this.store.get("character", ch.id) ? { was: { ...structuredClone(ch), playedBy: undefined } } : {};
    ch.playedBy = me.id;
    ch.inParty = false;
    ch.color ??= me.color;
    ch.looks ??= ch.sprite ? [{ sprite: ch.sprite, token: ch.token }] : [];
    this.save(ch);
    this.sendParty(r);
  }
  /** Picked another: a ready-made hero goes back as it was, a home-made one goes. */
  private putBack(ch: Character): void {
    if (ch.draft?.was) this.save(ch.draft.was); else { this.store.delete("character", ch.id); this.mirrorParty(ch.worldId); }
  }

  private join(c: PlayCtx, ch: Character): void {
    const { r, world, rs } = c;
    ch.inParty = true;
    ch.playedBy = c.me.id;
    ch.color ??= c.me.color;
    // a newcomer catches up with the others, so nobody is left behind
    const top = Math.max(0, ...this.party(world.id).filter((x) => x.id !== ch.id && x.kind === "pc").map((x) => x.xp));
    if (ch.xp < top) ch.xp = top;
    this.save(ch);
    this.hub.addLog(r, { type: "system", by: "", text: `${c.me.name} plays ${ch.name}, ${buildSheet(rs, ch).subtitle}.` });
    this.resync(r, rs, world);
    // alone there's nobody to wait for; a table waits until it says so
    if (r.mode === "solo-player") void this.hub.begin(r).catch((e) => console.warn("[story]", (e as Error).message));
  }

  /** Party and tokens after a change to somebody's sheet. */
  private resync(r: RoomDoc, rs: Ruleset, world: World): void {
    const map = this.hub.getMap(r.mapId);
    if (map) {
      if (r.fight) { for (const ch of this.party(world.id)) { const t = map.tokens.find((x) => x.charId === ch.id); if (t) this.syncToken(t, ch, rs); } this.hub.saveMap(map); this.hub.sendMapToRoom(r); } else this.placeParty(r, map, world, rs);
    }
    this.sendParty(r);
  }
  /** New pictures, or a change from the workshop. */
  refresh(r: RoomDoc): void {
    const world = this.store.get<World>("world", r.worldId);
    if (world) this.resync(r, this.rules(world), world);
  }
  private keepHp(rs: Ruleset, ch: Character): void { ch.hp = Math.min(ch.hp, buildSheet(rs, ch).maxHp); this.save(ch); }

  private pay(rs: Ruleset, ch: Character, price: number, currency: string): void {
    const worth = (k: string) => rs.currency.find((x) => x.key === k)?.value ?? 1;
    let owed = price * worth(currency);
    const total = Object.entries(ch.coins).reduce((a, [k, v]) => a + v * worth(k), 0);
    if (total < owed) throw new Error(`${ch.name} can't afford that (${price} ${currency})`);
    for (const k of [currency, ...rs.currency.map((x) => x.key).sort((a, b) => worth(a) - worth(b))]) { const n = Math.min(ch.coins[k] ?? 0, Math.floor(owed / worth(k))); if (n > 0) { ch.coins[k]! -= n; owed -= n * worth(k); } }
    if (owed > 0) { // break a bigger coin and take the change
      const big = rs.currency.filter((x) => (ch.coins[x.key] ?? 0) > 0 && worth(x.key) >= owed).sort((a, b) => worth(a.key) - worth(b.key))[0];
      if (big) { ch.coins[big.key]! -= 1; let change = worth(big.key) - owed; for (const x of [...rs.currency].sort((a, b) => b.value - a.value)) { const n = Math.floor(change / x.value); if (n) { ch.coins[x.key] = (ch.coins[x.key] ?? 0) + n; change -= n * x.value; } } }
    }
  }

  // ---------------------------------------------------------------- acting

  private async act(c: PlayCtx, ch: Character, m: Msg): Promise<void> {
    const { r, rs, world } = c;
    const turn = r.fight ? r.fight.turn : null;
    if (r.fight && (!turn || turn.charId !== ch.id)) throw new Error(`It isn't ${ch.name}'s turn`);
    const map = this.hub.getMap(r.mapId);
    const all = this.fighters(r, rs), f = all.find((x) => x.ch?.id === ch.id);
    if (!f) throw new Error(`${ch.name} isn't with the party`);
    const sheet = buildSheet(rs, ch);
    const a = sheet.actions.find((x) => x.key === m.action);
    if (!a) throw new Error(`${ch.name} can't do that`);
    const foes = all.filter((x) => x.side === "foe" && !isDown(x));
    const clear = (x: { x: number; y: number }, y: { x: number; y: number }) => !map || !r.fight || clearLine(map, x, y);
    const v = checkAction(rs, f, a, turn, sheet, { foes, seen: foes.some((o) => clear(o, f)) });
    if (!v.ok) throw new Error(v.reason);
    const cell = rs.grid.cellDistance;

    // who it's aimed at
    let targets: Fighter[] = [], dest: { x: number; y: number } | null = null;
    if (a.target === "point") {
      const p = m.point as { x: number; y: number } | undefined;
      if (!p || !map || !r.fight) throw new Error(r.fight ? "Pick a spot first" : "This works in a fight");
      dest = { x: Math.round(p.x), y: Math.round(p.y) };
      if (!a.area?.cone && cellsApart(f.grid, f, dest) * cell > (a.range ?? 30)) throw new Error(`Too far: it reaches ${a.range} ${rs.grid.unit}`);
      if (!clear(f, dest)) throw new Error("Something solid is in the way");
      if (a.effect.teleport) { if (!walkable(map)(dest.x, dest.y) || all.some((o) => !isDown(o) && o.x === dest!.x && o.y === dest!.y)) throw new Error("There's no room to stand there"); } else {
        const radius = Math.round((a.area?.radius ?? cell) / cell);
        targets = a.area?.cone ? inFront(f, dest, radius, all).filter((o) => clear(f, o)) : all.filter((o) => cellsApart(o.grid, o, dest!) <= radius && clear(dest!, o));
        targets = targets.filter((o) => !isDown(o) && !(a.area?.foesOnly && o.side === f.side));
      }
    } else if (a.target === "self" && a.area) targets = all.filter((o) => !isDown(o) && o.id !== f.id && !(a.area!.foesOnly && o.side === f.side) && cellsApart(f.grid, o, f) * cell <= a.area!.radius && (!a.effect.onlyTag || o.monster?.tags?.includes(a.effect.onlyTag)));
    else if (a.target === "foe" || a.target === "ally" || a.target === "any") {
      const ids = (Array.isArray(m.targets) ? m.targets : []).map(String);
      const max = a.targets ?? 1;
      for (const id of ids.slice(0, max)) {
        const t = all.find((o) => o.id === id);
        if (!t) continue;
        if (turn) { const ok = checkTarget(rs, f, a, t, { clear: clear(f, t) }); if (!ok.ok) throw new Error(ok.reason); }
        targets.push(t);
      }
      if (!targets.length && a.target === "ally") { if (a.source === "item" || a.effect.heal || a.level) targets = [f]; }
      if (!targets.length) throw new Error("Pick a target first");
      if (a.tags?.includes("raise-dead")) for (const t of targets) if (t.ch?.dead) { t.ch.dead = false; t.ch.deathSaves = { success: 0, fail: 0 }; }
    }

    const slotLevel = slotFor(a, sheet, typeof m.slotLevel === "number" ? m.slotLevel : undefined);
    if (a.level && slotLevel === null) throw new Error("No spell slot of that level left");
    payFor(rs, f, a, turn, sheet, slotLevel);
    const out = performAction(rs, f, { action: a, targets, turn, all, slotLevel });
    if (a.source === "item") {
      const it = ch.inventory.find((x) => x.id === a.itemId);
      if (it && itemDef(rs, it)?.tags?.includes("consumable")) takeItem(ch, it.id, 1);
    }
    if (out.teleport && dest) { f.x = dest.x; f.y = dest.y; out.logs.push({ text: `${f.name} is suddenly somewhere else.` }); }
    for (const p of out.pushes) if (map) this.shove(map, all, f, all.find((o) => o.id === p.id)!, p.cells);
    this.log(r, out.logs, ch.name);
    this.commit(r, rs, all);
    this.sendFight(r);
    if (r.fight) await this.checkEnd(c, all);
    else void world;
  }

  private shove(map: MapDoc, all: Fighter[], from: Fighter, t: Fighter, cells: number): void {
    const ok = walkable(map), start = { ...t };
    for (let i = 0; i < cells; i++) { const { x, y } = pushed(map.grid, from, start, t); if (!ok(x, y) || all.some((o) => o !== t && !isDown(o) && o.x === x && o.y === y)) break; t.x = x; t.y = y; }
  }

  private async move(c: PlayCtx, ch: Character, x: number, y: number): Promise<void> {
    const { r, rs, world } = c;
    const map = this.hub.getMap(r.mapId);
    if (!map) throw new Error("No map is on the table");
    if (!(x >= 0 && y >= 0 && x < map.width && y < map.height)) throw new Error("off the map");
    const goal = y * map.width + x, at = (p: { x: number; y: number }) => p.y * map.width + p.x;
    if (!r.fight) {
      // out of a fight you stroll: the party keeps together
      if (map.fog.enabled && !map.fog.revealed[goal]) throw new Error("You can't see there yet");
      const t = map.tokens.find((k) => k.charId === ch.id);
      if (!t) throw new Error(`${ch.name} isn't on this map`);
      const path = pathIn(map, moveField(map, t, 400), goal);
      if (!path) throw new Error("There's no way there. A closed door, perhaps?");
      const stop = this.hub.triggers.walk(r, map);
      const steps = [{ x: t.x, y: t.y }];
      for (const p of path) { t.x = p.x; t.y = p.y; steps.push(p); this.hub.revealAround(map, t); if (stop(p) || this.seenBy(map).length) break; }
      const others = map.tokens.filter((k) => k.charId && k.charId !== ch.id && (r.mode === "solo-player" || this.store.get<Character>("character", k.charId)?.kind === "companion"));
      // you walk up to people, not onto them
      const stood = new Set(map.tokens.filter((k) => k !== t && !others.includes(k)).map(at)), end = steps.findLast((p) => !stood.has(at(p)));
      if (end) { t.x = end.x; t.y = end.y; }
      const taken = new Set([...stood, at(t)]);
      const spots = freeNear(map, t, others.length, taken, 6);
      others.forEach((k, i) => { if (spots[i]) { k.x = spots[i]!.x; k.y = spots[i]!.y; } });
      this.hub.saveMap(map);
      this.hub.sendMapToRoom(r);
      this.hub.triggers.stir(r);
      return;
    }
    const turn = r.fight.turn;
    if (!turn || turn.charId !== ch.id) throw new Error(`It isn't ${ch.name}'s turn`);
    const all = this.fighters(r, rs), f = all.find((o) => o.ch?.id === ch.id)!;
    if (isDown(f)) throw new Error("You can't move while you're down");
    if (speedOf(rs, f) <= 0) throw new Error("You can't move: something is holding you");
    const cell = rs.grid.cellDistance;
    const standing = f.conditions.includes("prone") ? Math.floor(turn.moveMax / 2) : 0;
    const budget = Math.floor((turn.move - standing) / cell);
    if (budget <= 0) throw new Error(standing ? "Standing up takes half your movement, and you don't have that left" : "No movement left this turn");
    const foes = all.filter((o) => o.side === "foe" && !isDown(o));
    const path = pathIn(map, moveField(map, f, budget, new Set(foes.map(at))), goal);
    if (!path?.length) throw new Error(`That's further than you can go (${turn.move - standing} ${rs.grid.unit} left)`);
    if (all.some((o) => o !== f && !isDown(o) && at(o) === goal)) throw new Error("Someone is standing there");
    if (standing) { turn.move -= standing; f.conditions = f.conditions.filter((k) => k !== "prone"); this.log(r, [{ text: `${f.name} gets back up.` }]); }
    const pass = this.hub.triggers.walk(r, map);
    for (const p of path) {
      const near = foes.filter((o) => cellsApart(f.grid, o, f) <= 1);
      const before = { x: f.x, y: f.y };
      if (rs.turn?.opportunityAttacks && !turn.disengaged) {
        for (const o of near) {
          if (o.reacted || o.hp <= 0 || o.effects.some((e) => e.mods?.noActions || e.mods?.noReactions) || cellsApart(map.grid, o, p) <= 1) continue;
          const atk = o.monster!.attacks.find((k) => k.kind === "melee");
          if (!atk) continue;
          o.reacted = true;
          this.log(r, [{ text: `${f.name} turns away from ${o.name}, and it lashes out!`, tone: "bad" }]);
          await this.strike(c, all, o, f, atk);
          if (isDown(f)) break;
        }
      }
      if (isDown(f)) { f.x = before.x; f.y = before.y; break; }
      f.x = p.x; f.y = p.y;
      pass(p);
      turn.move -= cell;
      turn.moved = true;
      const t = map.tokens.find((k) => k.id === f.id);
      if (t) { t.x = f.x; t.y = f.y; this.hub.revealAround(map, t); }
    }
    this.commit(r, rs, all);
    this.sendFight(r);
    if (isDown(f)) await this.endTurn(c);
    void world;
  }

  // ---------------------------------------------------------------- fights

  /** Someone for the parts of a fight that run by themselves. */
  private nobody(r: RoomDoc, world: World, rs: Ruleset): PlayCtx { return { r, me: r.members.find((m) => m.online) ?? r.members[0]!, dm: false, world, rs }; }

  /** Placed creatures that can see one of the party from where they stand. */
  private seenBy(map: MapDoc): Token[] {
    const heroes = map.tokens.filter((t) => t.charId && (t.hp ?? 1) > 0);
    return map.tokens.filter((t) => t.monster && t.idle && t.watch && !t.calm && !t.hidden && t.side !== "friend" && (t.hp ?? 1) > 0 && heroes.some((h) => cellsApart(map.grid, h, t) <= t.watch! && clearLine(map, t, h)));
  }

  /** Placed creatures attack whoever comes into their sight, with the rest of their group. */
  lookout(r: RoomDoc): boolean {
    const map = this.hub.getMap(r.mapId), world = this.store.get<World>("world", r.worldId);
    if (!map || !world || r.fight) return false;
    const heroes = map.tokens.filter((t) => t.charId);
    let changed = false; // out of sight for a while: on their guard again
    for (const t of map.tokens) if (t.calm && !heroes.some((h) => cellsApart(map.grid, h, t) <= (t.watch ?? 0) + 1)) { delete t.calm; changed = true; }
    if (changed) this.hub.saveMap(map);
    const first = this.seenBy(map)[0];
    if (!first) return false;
    const rs = this.rules(world);
    if (!rs.turn) return false;
    const kind = rs.bestiary?.find((b) => b.key === first.monster)?.name ?? first.name;
    const join = map.tokens.filter((t) => t === first || (t.idle && t.monster && t.side !== "friend" && (t.hp ?? 1) > 0 && (first.group ? t.group === first.group : !t.group && t.watch && cellsApart(map.grid, t, first) <= 6)));
    this.openFight(this.nobody(r, world, rs), { title: join.length > 1 ? `${kind} and company` : kind, intro: `${first.name} has seen you!`, victory: "", monsters: [] }, { join, key: `group:${first.group ?? first.id}` });
    return true;
  }

  /** A fight a trigger calls for, against creatures already here and new ones.
   *  False when there's nobody to fight it, or nobody to fight. */
  triggerFight(r: RoomDoc, enc: Encounter, o: { group?: string; then: { trigger: string; step: number } }): boolean {
    const map = this.hub.getMap(r.mapId), world = this.store.get<World>("world", r.worldId);
    if (!map || !world || r.fight || !this.party(world.id).some((c) => !c.dead)) return false;
    const join = o.group ? map.tokens.filter((t) => t.idle && t.monster && (t.hp ?? 1) > 0 && t.group?.toLowerCase() === o.group!.toLowerCase()) : [];
    if (!join.length && !enc.monsters.some((m) => m.count + (m.perCompanion ?? 0) > 0)) { this.hub.triggers.fightOver(r, o.then, true); return true; } // all beaten already
    this.openFight(this.nobody(r, world, this.rules(world)), enc, { join, key: `trigger:${o.then.trigger}:${o.then.step}`, then: o.then });
    return true;
  }

  /** New arrivals in the middle of a fight. */
  reinforce(r: RoomDoc, tokens: Token[]): void {
    const world = this.store.get<World>("world", r.worldId);
    if (!r.fight || !world) return;
    const rs = this.rules(world), it = r.initiative, current = it.entries[it.turn];
    const map = this.hub.getMap(r.mapId);
    for (const t of tokens) { t.idle = undefined; delete t.hidden; if (map) this.hub.revealAround(map, t); }
    if (map) tellApart(map.tokens.filter((t) => t.charId || (t.monster && !t.idle)), new Set(tokens));
    const entries = [...it.entries, ...this.order(rs, tokens, [])].sort((a, b) => b.value - a.value);
    r.initiative = { ...it, entries, turn: Math.max(0, entries.findIndex((e) => e === current)) };
    this.hub.addLog(r, { type: "system", by: "", text: `${tokens.length > 1 ? `${tokens.length} more arrive` : `${tokens[0]?.name} arrives`}${tokens[0]?.side === "friend" ? " to help you" : ""}!`, data: { tone: tokens[0]?.side === "friend" ? "good" : "bad" } });
    this.sendFight(r);
  }

  private order(rs: Ruleset, tokens: Token[], party: Character[]) {
    const rng = cryptoRng();
    return tokens.map((t) => {
      const ch = t.charId ? party.find((x) => x.id === t.charId) : undefined;
      const s = ch ? buildSheet(rs, ch) : null;
      const die = rs.turn!.initiative.replace(/^1d(\d+)/, s?.mods.initAdvantage ? "2d$1kh1" : "1d$1");
      const bonus = s ? s.initiative : Number(rs.bestiary!.find((b) => b.key === t.monster)?.saves?.dex ?? 0);
      return { id: newId("in"), name: t.name, value: roll(die, { rng }).total + bonus, tokenId: t.id };
    });
  }

  private startFight(c: PlayCtx, enc: Encounter, questId?: string, nodeId?: string): void { this.openFight(c, enc, { questId, nodeId, key: nodeId }); }

  private openFight(c: PlayCtx, enc: Encounter, o: { questId?: string; nodeId?: string; key?: string; join?: Token[]; then?: FightState["then"] }): void {
    const { questId, nodeId, join = [] } = o;
    const { r, rs, world } = c;
    const map = this.hub.getMap(r.mapId);
    if (!map) throw new Error("No map is on the table");
    const party = this.party(world.id).filter((x) => !x.dead);
    if (!party.length) throw new Error("Pick a hero first");
    if (!rs.turn || !rs.bestiary) throw new Error("This world's rule set doesn't describe fights");
    this.placeParty(r, map, world, rs);
    map.tokens = map.tokens.filter((t) => !t.id.startsWith("scene-")); // bystanders get out of the way
    const tokens = map.tokens.filter((t) => t.charId);
    const lead = tokens[0]!;
    const spot = enc.at ? this.spot(map, enc.at) : lead;
    if (enc.at || !join.length) for (const d of map.objects) if (d.type === "door" && cellsApart(map.grid, d, spot) <= 9) { d.props.open = true; d.props.locked = false; }

    // start at a sensible distance: gunfights far apart, everything else close
    const gap = rs.style === "wargame" ? 13 : 5;
    const field = moveField(map, spot, gap + 10);
    const dist = (t: { x: number; y: number }) => field.cost.get(t.y * map.width + t.x) ?? 999;
    if (enc.at && tokens.every((t) => dist(t) > gap + 3)) {
      const ring = [...field.cost.entries()].filter(([, d]) => d <= gap).sort((a, b) => b[1] - a[1]);
      const anchor = ring[0]?.[0] ?? spot.y * map.width + spot.x;
      const free = freeNear(map, { x: anchor % map.width, y: Math.floor(anchor / map.width) }, tokens.length, new Set());
      tokens.forEach((t, i) => { if (free[i]) { t.x = free[i]!.x; t.y = free[i]!.y; } });
    }
    const taken = new Set(map.tokens.filter((t) => t.kind !== "marker").map((t) => t.y * map.width + t.x));
    const count = (e: Encounter["monsters"][0]) => e.count + (e.perCompanion ?? 0) * (party.length - 1);
    const total = enc.monsters.reduce((a, e) => a + count(e), 0);
    let cells = freeNear(map, spot, 400, taken, enc.at ? 8 : gap + 6);
    if (!enc.at) cells = cells.filter((p) => Math.min(...tokens.map((t) => cellsApart(map.grid, t, p))) >= gap);
    const step = rs.style === "wargame" ? 3 : 1;
    const spread = cells.filter((_, i) => i % step === 0);
    if (spread.length < total) spread.push(...cells.filter((p) => !spread.includes(p)));
    // foes who beat you last time still carry some of what you did to them
    const retries = (o.key && r.losses?.[o.key]) || 0, bruised = Math.min(0.5, retries * 0.2);
    for (const e of enc.monsters) {
      const def = rs.bestiary.find((b) => b.key === e.key);
      if (!def) continue;
      const n = count(e);
      for (let i = 0; i < n; i++) {
        const p = spread.shift() ?? spot;
        map.tokens.push({ id: newId("mo"), name: n > 1 ? `${def.name} ${i + 1}` : def.name, x: p.x, y: p.y, size: def.size ?? 1, color: def.color, kind: "monster", monster: def.key, hp: Math.max(1, Math.ceil(def.maxHp * (1 - bruised))), maxHp: def.maxHp, effects: [], conditions: [], image: world.art?.monsters[def.key]?.token, stats: {} });
      }
    }
    for (const t of join) { t.idle = undefined; delete t.calm; delete t.hidden; if (bruised) t.hp = Math.min(t.hp ?? 1, Math.max(1, Math.ceil((t.maxHp ?? 1) * (1 - bruised)))); }
    // friends close by join in
    for (const t of map.tokens) if (t.monster && t.idle && t.side === "friend" && (t.hp ?? 1) > 0 && cellsApart(map.grid, t, lead) <= 14) t.idle = undefined;
    const inIt = map.tokens.filter((t) => t.charId || (t.monster && !t.idle));
    tellApart(inIt);
    for (const t of inIt) if (t.charId || t.side !== "friend") this.hub.revealAround(map, t);

    // who goes first
    const entries = this.order(rs, inIt, party).sort((a, b) => b.value - a.value || (a.tokenId.startsWith("pc-") ? -1 : 1));
    r.initiative = { entries, turn: 0, round: 1 };
    r.fight = { title: enc.title, enc, questId, nodeId, turn: null, retries, key: o.key, then: o.then };
    this.hub.saveMap(map);
    this.hub.sendMapToRoom(r);
    if (enc.intro) this.hub.addLog(r, { type: "narration", by: "Narrator", text: enc.intro });
    this.hub.addLog(r, { type: "system", by: "", text: `${enc.title.replace(/[.!\s]+$/, "")}! Turn order: ${entries.map((e) => `${e.name} ${e.value}`).join(", ")}.` });
    this.sendFight(r);
    void this.run(c);
  }

  /** Plays turns until a player has to decide something. */
  private async run(c: PlayCtx): Promise<void> {
    const { r, rs } = c;
    if (this.running.has(r.id)) return;
    this.running.add(r.id);
    try {
      while (r.fight && !r.fight.turn) {
        const entry = r.initiative.entries[r.initiative.turn];
        const all = this.fighters(r, rs);
        if (await this.checkEnd(c, all)) return;
        const f = all.find((x) => x.id === entry?.tokenId);
        if (!f || (f.monster && isDown(f)) || f.ch?.dead) { this.next(r); continue; }
        tickTurn(all, f, "start");
        if (f.ch) {
          if (isDown(f) && (rs.turn!.downed === "out" || isStable(f) || f.effects.some((e) => e.key === "stabilised"))) { this.commit(r, rs, all); this.next(r); continue; }
          r.fight.turn = newTurn(rs, f, r.initiative.round);
          r.fight.acted = [...new Set([...(r.fight.acted ?? []), f.id])];
          if (f.effects.some((e) => e.mods?.noActions)) { this.log(r, [{ text: `${f.name} can't act this turn.`, tone: "bad" }]); tickTurn(all, f, "end"); r.fight.turn = null; this.commit(r, rs, all); this.next(r); continue; }
          this.commit(r, rs, all);
          this.sendFight(r);
          return;
        }
        this.commit(r, rs, all);
        this.sendFight(r);
        await pause(650);
        await this.monsterTurn(c, all, f);
        tickTurn(all, f, "end");
        if (!r.fight) return;
        this.commit(r, rs, all);
        this.next(r);
        await pause(450);
      }
    } catch (e) {
      console.error("[fight]", e);
      this.hub.addLog(r, { type: "system", by: "", text: `The fight stumbles (${(e as Error).message}). Its turn is skipped.` });
      if (r.fight && !r.fight.turn) { this.next(r); setTimeout(() => void this.run(c), 500); }
    } finally { this.running.delete(r.id); }
  }

  /** After a server restart or a reconnect: carry on with the monsters' turns. */
  resume(r: RoomDoc, me: Member): void {
    if (!r.fight || r.fight.turn || this.running.has(r.id)) return;
    const world = this.store.get<World>("world", r.worldId);
    if (world) void this.run({ r, me, dm: false, world, rs: this.rules(world) });
  }

  private next(r: RoomDoc): void {
    const it = r.initiative;
    let turn = it.turn + 1, round = it.round;
    if (turn >= it.entries.length) { turn = 0; round++; this.hub.addLog(r, { type: "system", by: "", text: `Round ${round}.` }); }
    r.initiative = { ...it, turn, round };
  }

  private async endTurn(c: PlayCtx): Promise<void> {
    const { r, rs } = c;
    if (!r.fight?.turn) return;
    const all = this.fighters(r, rs), f = all.find((x) => x.id === r.fight!.turn!.tokenId);
    if (f) tickTurn(all, f, "end");
    r.fight.turn = null;
    this.commit(r, rs, all);
    this.next(r);
    this.sendFight(r);
    void this.run(c);
  }

  private async monsterTurn(c: PlayCtx, all: Fighter[], f: Fighter): Promise<void> {
    const { r, rs } = c;
    const map = this.hub.getMap(r.mapId)!;
    if (f.effects.some((e) => e.mods?.noActions)) { this.log(r, [{ text: `${f.name} ${f.effects.find((e) => e.mods?.noActions)!.name.toLowerCase() === "turned" ? "cowers, and does nothing" : "loses its turn"}.`, tone: "good" }]); return; }
    const cell = rs.grid.cellDistance, at = (p: { x: number; y: number }) => p.y * map.width + p.x;
    const prey = () => all.filter((o) => o.side !== f.side && !isDown(o) && !o.ch?.dead);
    if (!prey().length) return;
    let steps = Math.floor(speedOf(rs, f) / cell);
    if (f.conditions.includes("prone")) { steps = Math.floor(steps / 2); f.conditions = f.conditions.filter((k) => k !== "prone"); this.log(r, [{ text: `${f.name} gets back up.` }]); }
    const melee = f.monster!.attacks.find((a) => a.kind === "melee"), ranged = f.monster!.attacks.find((a) => a.kind === "ranged");
    const blocked = new Set(all.filter((o) => o !== f && !isDown(o)).map(at));
    const reach = moveField(map, f, steps, blocked);
    // the nearest one it can get at
    const targets = prey().map((t) => { const from = moveField(map, t, 80, new Set([...blocked].filter((k) => k !== at(t) && k !== at(f)))); return { t, from, d: from.cost.get(at(f)) ?? 999 }; }).sort((a, b) => a.d - b.d || a.t.hp - b.t.hp);
    let pick = targets[0]!;
    const canShoot = (p: { x: number; y: number }, t: Fighter) => !!ranged && cellsApart(map.grid, { ...p, size: f.size }, t) * cell <= (ranged.longRange ?? ranged.range) && clearLine(map, p, t);
    let best = at(f);
    const adjacent = cellsApart(f.grid, f, pick.t) * cell <= (melee?.range ?? 0);
    if (!adjacent) {
      const cellsIn = [...reach.cost.entries()].map(([k, cost]) => ({ k, cost, x: k % map.width, y: Math.floor(k / map.width) }));
      const close = melee ? cellsIn.filter((p) => cellsApart(map.grid, { ...p, size: f.size }, pick.t) * cell <= melee.range).sort((a, b) => a.cost - b.cost)[0] : undefined;
      if (close) best = close.k;
      else {
        const shooting = ranged ? targets.find((o) => canShoot(f, o.t)) : undefined;
        if (shooting) pick = shooting;
        const way = (k: number) => pick.from.cost.get(k) ?? 999;
        // shooters close in to their good range and then stand, everything else keeps coming
        const want = shooting && cellsApart(f.grid, f, pick.t) * cell <= Math.max(cell * 4, ranged!.range / 2) ? at(f) : cellsIn.sort((a, b) => way(a.k) - way(b.k) || a.cost - b.cost)[0]!.k;
        best = way(want) <= way(at(f)) ? want : at(f);
      }
    }
    if (best !== at(f)) {
      const path = pathIn(map, reach, best) ?? [];
      for (const p of path) { f.x = p.x; f.y = p.y; const t = map.tokens.find((k) => k.id === f.id); if (t) { t.x = p.x; t.y = p.y; } }
      this.hub.saveMap(map);
      this.hub.sendMapToRoom(r);
      await pause(550);
    }
    for (let n = 0; n < (f.monster!.multiattack ?? 1) && r.fight; n++) {
      const t = !isDown(pick.t) ? pick.t : prey().sort((a, b) => cellsApart(f.grid, a, f) - cellsApart(f.grid, b, f))[0];
      if (!t) break;
      const dist = cellsApart(f.grid, f, t) * cell;
      const a = pickAttack(rs, f.monster!, dist);
      if (!a || (a.kind === "ranged" && !canShoot(f, t))) { if (!n && best === at(f)) this.log(r, [{ text: `${f.name} looks for a way to reach you.` }]); break; }
      await this.strike(c, all, f, t, a);
      this.commit(r, rs, all);
      await pause(650);
    }
  }

  /** One monster attack, with the target's chance to react. */
  private async strike(c: PlayCtx, all: Fighter[], f: Fighter, t: Fighter, a: NonNullable<Fighter["monster"]>["attacks"][0]): Promise<void> {
    const { r, rs } = c;
    // House rule "Find your feet": until somebody has had a turn, foes can't
    // land a critical hit on them or put them down. Deleting the rule from the
    // rule set turns it off.
    const spec = monsterSpec(a);
    const fresh = !!t.ch && !!r.fight && !r.fight.acted?.includes(t.id) && rs.rules.some((x) => x.id === "find-your-feet");
    if (fresh) spec.critOn = 21;
    const p = rollAttack(rs, f, t, spec, all);
    let react: ReturnType<typeof useReaction> | undefined;
    const options = reactionsTo(rs, p);
    if (options.length) {
      const key = await this.ask(r, t, options, p);
      const chosen = options.find((o) => o.key === key);
      if (chosen) { react = useReaction(rs, t, chosen, all); this.log(r, [{ text: `${t.name} reacts with ${chosen.name}!`, tone: "good" }], t.name); }
    }
    const most = t.hp + (t.tempHp ?? 0) - 1;
    const saved = fresh && p.hit && Number(p.out.outcome.damage ?? 0) > most;
    if (saved) p.out.outcome.damage = Math.max(0, most);
    const out = landAttack(rs, p, all, cryptoRng(), react);
    this.log(r, out.logs, f.name);
    if (saved && out.hit) this.log(r, [{ text: `${t.name} reels, but stays standing. Nobody goes down before their first turn.`, tone: "good" }]);
    if (out.hit) this.log(r, monsterRider(rs, f, t, a, all), f.name);
    this.commit(r, rs, all);
  }

  private ask(r: RoomDoc, t: Fighter, options: SheetAction[], p: PendingAttack): Promise<string | null> {
    return new Promise((ok) => {
      const id = newId("pr");
      const dmg = Number(p.out.outcome.damage ?? 0);
      const done = (key: string | null) => { clearTimeout(timer); if (this.prompts.get(r.id)?.id === id) this.prompts.delete(r.id); this.hub.broadcastRoom(r, { t: "prompt", prompt: null }); ok(key); };
      const timer = setTimeout(() => done(null), REACT_MS);
      const prompt: Prompt = { id, charId: t.ch!.id, text: `${p.attacker.name} hits ${t.name} with ${p.spec.label} (${p.total} against AC ${p.ac}) for ${dmg} damage. React?`, options: options.map((o) => ({ key: o.key, name: o.name, summary: o.summary })), until: Date.now() + REACT_MS, done };
      this.prompts.set(r.id, prompt);
      const { done: _d, ...pub } = prompt;
      this.hub.broadcastRoom(r, { t: "prompt", prompt: pub });
    });
  }

  private async checkEnd(c: PlayCtx, all: Fighter[]): Promise<boolean> {
    const { r, rs, world } = c;
    if (!r.fight) return true;
    const foes = all.filter((x) => x.side === "foe"), party = all.filter((x) => x.side === "party");
    if (foes.every(isDown)) {
      const { enc, nodeId, then } = r.fight;
      this.stopFight(r, rs, world);
      const w = this.store.get<World>("world", world.id)!;
      const items = enc.items?.filter((i) => !i.unless || !w.flags.includes(i.unless)) ?? [];
      w.flags = [...new Set([...w.flags, ...(nodeId ? [`won.${nodeId}`] : []), ...(enc.setFlags ?? [])])];
      this.store.put("world", w);
      this.hub.addLog(r, { type: "narration", by: "Narrator", text: enc.victory || "It's over. For a moment nobody says anything.", data: { tone: "good" } });
      const sum = foes.reduce((a, x) => a + (x.monster?.xp ?? 0), 0);
      this.award(r, rs, world, enc.xp ?? sum);
      if (items.length) this.reward(r, rs, world, items);
      this.hub.worldChanged(world.id, ["quests", "world"]);
      this.hub.triggers.fightOver(r, then, true);
      return true;
    }
    if (party.filter((x) => x.ch).every((x) => isDown(x) || x.ch?.dead)) {
      this.hub.addLog(r, { type: "narration", by: "Narrator", text: rs.style === "narrative" ? "Everything goes soft and dark. You wake by the last warm fire, with a blanket over you and no idea who put it there." : "Darkness. Then rough hands, cold air, someone swearing. You were dragged out. You're alive, and they're still in there.", data: { tone: "bad" } });
      const { key, then } = r.fight;
      if (key) r.losses = { ...r.losses, [key]: (r.losses?.[key] ?? 0) + 1 };
      this.stopFight(r, rs, world, true);
      this.hub.triggers.fightOver(r, then, false);
      this.hub.addLog(r, { type: "system", by: "", text: "Somebody patches you up, and you sleep. You're fully rested, and the ones who beat you are still hurt. Level up, change your gear or bring a friend, and try again." });
      return true;
    }
    return false;
  }

  /** Clears the board. After a defeat everyone recovers enough to try again. */
  private stopFight(r: RoomDoc, rs: Ruleset, world: World, lost = false, fled = false): void {
    const map = this.hub.getMap(r.mapId);
    r.fight = undefined;
    r.initiative = { entries: [], turn: 0, round: 1 };
    this.prompts.get(r.id)?.done(null);
    if (map) {
      // what was only here for the fight goes; what was placed stays, if it still stands
      map.tokens = map.tokens.filter((t) => !t.monster || t.idle || (t.home && (t.hp ?? 1) > 0));
      for (const t of map.tokens) {
        if (!t.monster || t.idle) continue;
        Object.assign(t, { idle: true, effects: [], conditions: [], reacted: undefined, ...(t.side === "friend" ? { hp: t.maxHp } : {}) });
        if (lost || fled) { if (t.side !== "friend") t.calm = true; if (t.home) { t.x = t.home.x; t.y = t.home.y; } }
      }
    }
    for (const ch of this.party(world.id)) {
      endFight(rs, ch);
      if (lost) { ch.dead = false; Object.assign(ch, longRest(rs, ch)); } else if (!ch.dead) ch.hp = Math.max(1, ch.hp);
      ch.conditions = ch.conditions.filter((x) => !["prone", "unconscious", "poisoned", "shaken"].includes(x));
      this.save(ch);
    }
    if (map) { if (lost) this.placeParty(r, map, world, rs, undefined, true); else this.resync(r, rs, world); }
    this.sendParty(r);
    this.sendFight(r);
  }

  // ---------------------------------------------------------------- rewards, rests, checks

  award(r: RoomDoc, rs: Ruleset, world: World, xp: number): void {
    if (!xp) return;
    const party = this.party(world.id).filter((c) => !c.dead);
    if (!party.length) return;
    const ready: string[] = [];
    for (const ch of party) { const was = buildSheet(rs, ch).canLevel; ch.xp += xp; this.save(ch); if (!was && buildSheet(rs, ch).canLevel) ready.push(ch.name); }
    this.hub.addLog(r, { type: "system", by: "", text: `Everyone earns ${xp} ${rs.progression?.xpName ?? "XP"}.${ready.length ? ` ${ready.join(" and ")} can go up a ${rs.progression?.levelName.toLowerCase() ?? "level"}!` : ""}`, data: { tone: "good", levelUp: ready.length > 0 } });
    this.sendParty(r);
  }

  /** Items go to the first of the party still on their feet. */
  reward(r: RoomDoc, rs: Ruleset, world: World, items: { item: string; qty?: number }[]): void {
    const ch = this.carrier(world.id);
    if (!ch) return;
    const got = items.map((i) => { const it = addItem(rs, ch, i.item, i.qty ?? 1); return i.qty && i.qty > 1 ? `${i.qty}× ${it.name}` : it.name; });
    this.save(ch);
    this.hub.addLog(r, { type: "loot", by: "", text: `${ch.name} picks up ${got.join(", ")}.`, data: { tone: "good" } });
    this.sendParty(r);
  }
  carrier(worldId: string): Character | undefined { const p = this.party(worldId).filter((c) => !c.dead); return p.find((c) => c.kind === "pc" && c.hp > 0) ?? p[0]; }

  /** Chest and quest loot, into somebody's bag. */
  loot(r: RoomDoc, rs: Ruleset, world: World, loot: Parameters<typeof addLoot>[2], who?: Character, say = false): string | null {
    const ch = who ?? this.carrier(world.id);
    if (!ch) return null;
    addLoot(rs, ch, loot);
    if (say) this.hub.addLog(r, { type: "loot", by: "", text: `${ch.name} takes ${Object.entries(loot.coins).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(", ")}.`, data: { tone: "good" } });
    this.save(ch);
    this.sendParty(r);
    return ch.name;
  }

  /** A trap or a bad fall, outside a fight. It never kills. */
  harm(r: RoomDoc, rs: Ruleset, ch: Character, dice: string): string {
    const all = this.fighters(r, rs), f = all.find((x) => x.ch?.id === ch.id);
    if (!f) return "";
    const res = roll(dice, { rng: cryptoRng() });
    hurt(rs, all, f, res.total, { types: Object.keys(res.byTag) });
    f.hp = Math.max(1, f.hp);
    if (f.ch) f.ch.deathSaves = { success: 0, fail: 0 };
    this.commit(r, rs, all);
    return `${ch.name} takes ${res.total} damage (${res.text}).`;
  }

  /** The character a player would act with next to something on the map. */
  nearby(c: PlayCtx, o: { x: number; y: number }): Character | undefined {
    const map = this.hub.getMap(c.r.mapId);
    for (const t of map?.tokens ?? []) {
      if (!t.charId || cellsApart(map!.grid, t, o) > 1) continue;
      const ch = this.store.get<Character>("character", t.charId);
      if (ch && this.controls(c, ch)) return ch;
    }
    return undefined;
  }

  private async rest(c: PlayCtx, kind: "short" | "long"): Promise<void> {
    const { r, rs, world } = c;
    const party = this.party(world.id);
    if (!party.length) throw new Error("Pick a hero first");
    if (kind === "long" && rs.survival) { this.night(r, rs, world, party); return; }
    if (kind === "long") {
      if (!this.safe(world)) throw new Error(`This isn't a safe place for a ${rs.turn?.longRest.name ?? "long rest"}. Go back somewhere safe first.`);
      const back = party.filter((x) => x.dead).map((x) => x.name);
      for (const ch of party) { ch.dead = false; const n = longRest(rs, ch); this.save(n); }
      this.hub.addLog(r, { type: "narration", by: "Narrator", text: `${rs.turn?.longRest.summary ?? "You rest."}${back.length ? ` Someone sits with ${back.join(" and ")} through the night, and in the morning ${back.length > 1 ? "they are" : "there's"} breathing again.` : ""}` });
    } else {
      const lines: string[] = [];
      for (const ch of party.filter((x) => !x.dead)) {
        const s = buildSheet(rs, ch), avg = (Number(/d(\d+)/.exec(rs.classes!.find((k) => k.key === ch.classKey)?.hitDie ?? "d8")?.[1]) + 1) / 2 + (s.vars.con_mod ?? 0);
        // spend what's useful and no more, so nothing is wasted on a scratch
        const want = hpRule(rs.progression?.hp)?.kind === "hit-die" ? Math.ceil(Math.max(0, s.maxHp - ch.hp - 1) / Math.max(1, avg)) : 0;
        const out = shortRest(rs, ch, want);
        this.save(out.character);
        const bits = [out.healed ? `heals ${out.healed} (${out.rolls.length} Hit Dice)` : "", out.back.length ? `gets back ${out.back.join(", ")}` : ""].filter(Boolean);
        if (bits.length) lines.push(`${ch.name} ${bits.join(" and ")}`);
      }
      this.hub.addLog(r, { type: "system", by: "", text: `${rs.turn?.shortRest?.summary ?? "You catch your breath."} ${lines.join(". ") || "Nobody needed it"}.` });
    }
    this.resync(r, rs, world);
  }

  // ---------------------------------------------------------------- survival

  private camp(worldId: string, rs: Ruleset): CampState {
    const w = this.store.get<World>("world", worldId), camp = w && campOf(rs, w);
    if (!camp) throw new Error("There's no camp to look after in this game");
    return camp;
  }
  /** For what can only be done there. The DM can from anywhere. */
  private atCamp(c: PlayCtx): CampState {
    const camp = this.camp(c.world.id, c.rs);
    if (!c.dm && !this.safe(c.world)) throw new Error(`You aren't at ${c.rs.survival!.camp}`);
    return camp;
  }
  private keepCamp(worldId: string, camp: CampState): void {
    const w = this.store.get<World>("world", worldId);
    if (!w) return;
    w.camp = camp;
    this.store.put("world", w);
    this.hub.worldChanged(worldId, ["world"]);
  }
  private tellCamp(r: RoomDoc, lines: CampLine[]): void { for (const l of lines) this.hub.addLog(r, { type: "system", by: "", text: l.text, data: { tone: l.tone } }); }
  private keepTurn(r: RoomDoc, rs: Ruleset, world: World, t: CampTurn): void {
    for (const ch of t.party) this.save(ch);
    this.tellCamp(r, t.lines);
    this.keepCamp(world.id, t.camp);
    this.resync(r, rs, world);
  }

  /** Supplies and tracks change. Nothing happens where the rules know none. */
  stock(r: RoomDoc, rs: Ruleset, worldId: string, by: Record<string, number> | undefined): void {
    if (!by || !rs.survival) return;
    const n = changeStock(rs.survival, this.camp(worldId, rs), by);
    this.keepCamp(worldId, n.camp);
    this.tellCamp(r, n.lines);
  }
  /** Somebody comes down with something. */
  ail(r: RoomDoc, rs: Ruleset, ch: Character, keys: string[] | undefined): void {
    for (const k of keys ?? []) {
      const c = rs.conditions.find((x) => x.key === k);
      if (!c || !afflict(ch, k)) continue;
      this.save(ch);
      this.hub.addLog(r, { type: "system", by: "", text: `${ch.name} is ${c.name.toLowerCase()}. ${c.summary}`, data: { tone: "bad" } });
    }
  }
  private night(r: RoomDoc, rs: Ruleset, world: World, party: Character[]): void {
    const safe = this.safe(world), back = safe ? party.filter((x) => x.dead).map((x) => x.name) : [];
    if (safe) for (const ch of party) ch.dead = false;
    this.hub.addLog(r, { type: "narration", by: "Narrator", text: safe ? `You sleep at ${rs.survival!.camp}.${back.length ? ` Someone sits with ${back.join(" and ")} through the night, and in the morning ${back.length > 1 ? "they are" : "there's"} breathing again.` : ""}` : "You make camp in the open, and take turns listening." });
    this.keepTurn(r, rs, world, passDay(rs, this.camp(world.id, rs), party, { safe, night: true }));
  }
  /** Days that go by without anybody sleeping properly: a wrong turn, a long wait. */
  days(r: RoomDoc, rs: Ruleset, world: World, n: number | undefined): void {
    if (rs.survival) for (let i = 0; i < Math.min(30, Math.floor(n ?? 0)); i++) this.keepTurn(r, rs, world, passDay(rs, this.camp(world.id, rs), this.party(world.id), { safe: this.safe(world), night: false }));
  }
  /** On the way to a scene: a journey takes its toll, and another place has heard nothing of you yet. */
  road(r: RoomDoc, rs: Ruleset, world: World, o: { journey?: number; moved: boolean }): void {
    if (!rs.survival) return;
    const camp = o.moved ? leaveMap(rs.survival, this.camp(world.id, rs)) : this.camp(world.id, rs), party = this.party(world.id);
    if (o.journey !== undefined && party.length) this.keepTurn(r, rs, world, travel(rs, camp, party, o.journey)); else if (o.moved) this.keepCamp(world.id, camp);
  }
  /** How the stores stand, in a sentence, for whoever lives there. */
  campNews(world: World): string {
    const rs = this.store.get<Ruleset>("ruleset", world.rulesetId), s = rs?.survival, camp = rs && campOf(rs, world);
    if (!s || !camp) return "";
    const say = s.supplies.map((x) => { const left = daysLeft(s, camp, x.key); return `${x.name.toLowerCase()} ${left === null ? camp.stock[x.key] ?? 0 : left > 0 ? `for ${left} more day${left > 1 ? "s" : ""}` : "gone by tomorrow"}`; });
    return `It is day ${camp.day}. ${camp.stock.people} people live at ${s.camp}. In store: ${say.join(", ")}.${camp.built.length ? ` Built there: ${camp.built.map((k) => s.builds?.find((b) => b.key === k)?.name ?? k).join(", ")}.` : ""}`;
  }

  /** The party is somewhere it can sleep: a safe scene of a running quest, or no quest yet. */
  safe(world: World): boolean {
    const qs = this.store.list<QuestLine>("quest", world.id).filter((q) => q.state.status === "active");
    return !qs.length || qs.some((q) => q.nodes.some((n) => q.state.current.includes(n.id) && n.safe));
  }

  private node(c: PlayCtx, id: string): { q: QuestLine; node: QuestNode } {
    for (const q of this.store.list<QuestLine>("quest", c.world.id)) {
      const node = q.nodes.find((n) => n.id === id);
      if (node && (q.state.current.includes(id) || c.dm)) return { q, node };
    }
    throw new Error("You're not there any more");
  }

  private async nodeCheck(c: PlayCtx, nodeId: string, checkId: string, ch: Character): Promise<void> {
    const { r, rs, world } = c;
    if (r.fight) throw new Error("Not in the middle of a fight");
    const { node } = this.node(c, nodeId);
    const k = node.checks?.find((x) => x.id === checkId);
    const w = this.store.get<World>("world", world.id)!;
    if (!k || !checkOpen(k, w.flags)) throw new Error("That isn't possible right now");
    if (w.flags.includes(`tried.${k.id}.${ch.id}`)) throw new Error(`${ch.name} has already tried. Maybe someone else?`);
    const s = buildSheet(rs, ch);
    let out = rollCheck(rs, s, k.skill, k.dc, ch.effects);
    const logs: LogEntry["text"][] = [];
    if (!out.success && s.mods.tacticalMind && (s.resources.find((x) => x.key === "second-wind")?.left ?? 0) > 0) {
      const d = roll("1d10", { rng: cryptoRng() }).total;
      if (out.total + d >= k.dc) { ch.used["second-wind"] = (ch.used["second-wind"] ?? 0) + 1; out = { ...out, success: true, total: out.total + d }; logs.push(`Tactical Mind: ${ch.name} spends a Second Wind for +${d}, and that does it.`); } else logs.push(`Tactical Mind adds ${d}, but it isn't enough (the use isn't spent).`);
    }
    this.hub.addLog(r, { type: "resolution", by: ch.name, text: `${ch.name}, ${k.label}: ${out.text}`, data: { kind: out.kind, steps: out.steps, tone: out.success ? "good" : "bad" } });
    for (const l of logs) this.hub.addLog(r, { type: "system", by: "", text: l });
    w.flags = [...new Set([...w.flags, `tried.${k.id}.${ch.id}`, ...(out.success ? [`done.${k.id}`, ...(k.success.setFlags ?? [])] : k.failure.setFlags ?? [])])];
    this.store.put("world", w);
    this.save(ch);
    this.hub.addLog(r, { type: "narration", by: "Narrator", text: out.success ? `${k.success.text}${out.mixed ? " It wasn't graceful, but it worked." : ""}` : k.failure.text });
    if (out.success) { if (k.success.items) this.reward(r, rs, world, k.success.items); if (k.success.xp) this.award(r, rs, world, k.success.xp); } else if (k.failure.damage) this.hub.addLog(r, { type: "system", by: "", text: this.harm(r, rs, ch, k.failure.damage) });
    this.stock(r, rs, world.id, (out.success ? k.success : k.failure).stock);
    if (!out.success) { this.ail(r, rs, this.store.get<Character>("character", ch.id)!, k.failure.conditions); this.days(r, rs, world, k.failure.days); this.resync(r, rs, world); }
    this.hub.worldChanged(world.id, ["world", "quests", "npcs"]);
    this.sendParty(r);
  }

  // ---------------------------------------------------------------- recruiting

  /** Whether the party could meet this NPC's need right now. */
  canMeet(world: World, npc: Npc): boolean {
    const d = npc.recruit;
    if (!d || !npc.bond?.discovered || npc.bond.met) return false;
    if (d.item && !this.party(world.id).some((c) => c.inventory.some((i) => i.key === d.item))) return false;
    try { return !d.met || testFlags(d.met, world.flags); } catch { return false; }
  }

  private async meetNeed(c: PlayCtx, npc: Npc): Promise<void> {
    const { r, rs, world } = c, d = npc.recruit;
    if (!d || !this.canMeet(world, npc)) throw new Error(`You can't do that for ${npc.name} yet`);
    if (d.item) for (const ch of this.party(world.id)) { const it = ch.inventory.find((i) => i.key === d.item); if (it) { takeItem(ch, it.id, 1); this.save(ch); this.hub.addLog(r, { type: "system", by: "", text: `${ch.name} gives ${npc.name} ${it.name}.` }); break; } }
    npc.bond = { ...npc.bond!, met: true, trust: npc.bond!.trust + 2 };
    this.store.put("npc", npc);
    await this.hub.npcSays(r, npc, d.thanks);
    this.award(r, rs, world, rs.style === "rpg" ? 75 : 1);
    this.hub.worldChanged(world.id, ["npcs"]);
    this.sendParty(r);
  }

  private async recruit(c: PlayCtx, npc: Npc): Promise<void> {
    const { r, rs, world } = c, d = npc.recruit;
    if (r.fight) throw new Error("Not in the middle of a fight");
    if (!d || !npc.bond?.met || npc.bond.recruited) throw new Error(`${npc.name} isn't ready to come along`);
    const party = this.party(world.id);
    if (!party.length) throw new Error("Pick a hero first");
    const level = Math.max(d.level, ...party.map((p) => p.level));
    const ch = createCharacter(rs, { worldId: world.id, name: npc.name, classKey: d.classKey, kind: "companion", level, ancestry: npc.ancestry, background: npc.role, appearance: npc.appearance, story: d.character.story ?? npc.personality, skills: d.character.skills, choices: d.character.choices }, newId("ch"));
    ch.xp = Math.max(ch.xp, ...party.map((p) => p.xp));
    Object.assign(ch, { sprite: npc.sprite, token: npc.token, npcId: npc.id, playedBy: c.me.id, inParty: true, color: d.character.color ?? "#c9a24a" });
    this.save(ch);
    npc.bond = { ...npc.bond, recruited: true, characterId: ch.id };
    this.store.put("npc", npc);
    const w = this.store.get<World>("world", world.id)!;
    w.flags = [...new Set([...w.flags, `recruited.${npc.name.toLowerCase().split(" ")[0]}`])];
    this.store.put("world", w);
    await this.hub.npcSays(r, npc, d.joinLine);
    this.hub.addLog(r, { type: "system", by: "", text: `${npc.name} joins the party! ${buildSheet(rs, ch).subtitle}.`, data: { tone: "good" } });
    this.hub.worldChanged(world.id, ["npcs", "world", "quests"]);
    this.resync(r, rs, world);
  }
}

export function checkOpen(k: NodeCheck, flags: string[]): boolean {
  if (flags.includes(`done.${k.id}`)) return false;
  try { return !k.when || testFlags(k.when, flags); } catch { return false; }
}


export { availableEdges, sellPrice, visibleCells };

/** Numbers creatures that share a name, so the log and the aim list can tell them apart. */
function tellApart(list: Token[], only?: Set<Token>): void {
  const used = new Set<string>();
  for (const t of list) if (only && !only.has(t)) used.add(t.name);
  const twice = new Set(list.map((t) => t.name).filter((n, i, all) => all.indexOf(n) !== i));
  for (const t of list) {
    if (only && !only.has(t)) continue;
    if (t.monster && twice.has(t.name) && (used.has(t.name) || !/ \d+$/.test(t.name))) {
      const base = t.name.replace(/ \d+$/, "");
      let k = 1;
      while (used.has(`${base} ${k}`) || (list.some((o) => o !== t && o.name === `${base} ${k}`))) k++;
      t.name = `${base} ${k}`;
    }
    used.add(t.name);
  }
}
