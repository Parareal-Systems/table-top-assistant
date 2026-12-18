// Triggers: "when these are true, do this", in the spirit of the old map editors.
//
// Conditions describe how things stand and not what just happened, so the
// server can look at them after any change and nothing has to be reported to
// them. A trigger goes off when its conditions turn true. This file knows what
// each condition and action means, which fields a form for it needs, and how to
// say it in a plain sentence; packages/server/src/triggers.ts carries them out.

import { checkDice } from "./dice.ts";
import { test } from "./expr.ts";
import { testFlags } from "./quest.ts";
import { itemDef } from "./character.ts";
import { stockKeys } from "./survival.ts";
import type { Id, MapDoc, MapObject, MonsterDef, Npc, QuestLine, Room, Ruleset, StoryState, TerrainDef, Token, Trigger, TriggerDo, TriggerWhen } from "./types.ts";

// ------------------------------------------------------------------ places on a map

const same = (a: string | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

/** A location by name: one that was drawn, a room, or the space around a landmark. */
export function findArea(m: MapDoc, name: string): Room | undefined {
  if (!name) return undefined;
  const want = name.trim().toLowerCase();
  const room = m.rooms.find((r) => r.drawn && same(r.name, name)) ?? m.rooms.find((r) => same(r.name, name)) ?? m.rooms.find((r) => same(r.kind, name)) ?? m.rooms.find((r) => r.name?.toLowerCase().includes(want));
  if (room) return room;
  const o = m.objects.find((x) => same(x.name, name)) ?? m.objects.find((x) => x.name?.toLowerCase().includes(want));
  return o ? { x: o.x - 1, y: o.y - 1, w: 3, h: 3, name: o.name } : undefined;
}
export const inArea = (r: Room, p: { x: number; y: number }): boolean => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
/** A door, chest or other object, by id or by name. */
export function findObject(m: MapDoc, ref: string): MapObject | undefined { return m.objects.find((o) => o.id === ref) ?? m.objects.find((o) => same(o.name, ref)); }
export const areaKey = (map: Id, area: string): string => `${map}/${area.trim().toLowerCase()}`;

/** Tokens for creatures put on a map ahead of time. They stand idle until a fight. */
export function placeUnits(map: MapDoc, def: MonsterDef, cells: { x: number; y: number }[], o: { id: (i: number) => string; group?: string; side?: "foe" | "friend"; watch?: number; hidden?: boolean; image?: Id; name?: string }): Token[] {
  const made = cells.map((p, i): Token => ({
    id: o.id(i), name: `${o.name || def.name}${cells.length > 1 ? ` ${i + 1}` : ""}`, x: p.x, y: p.y, size: def.size ?? 1, color: def.color, kind: "monster", monster: def.key, hp: def.maxHp, maxHp: def.maxHp,
    effects: [], conditions: [], idle: true, home: { x: p.x, y: p.y }, ...(o.group ? { group: o.group } : {}), ...(o.side === "friend" ? { side: "friend" as const } : {}), ...(o.watch ? { watch: o.watch } : {}), ...(o.hidden ? { hidden: true } : {}), ...(o.image ? { image: o.image } : {}),
  }));
  map.tokens.push(...made);
  return made;
}

// ------------------------------------------------------------------ when

export const freshStory = (): StoryState => ({ fired: {}, held: [], on: {}, beaten: {}, been: [], timers: {}, later: [] });

/** How things stand at the table, as the conditions need to know it. */
export interface Facts {
  flags: string[];
  story: StoryState;
  mapId?: Id;
  map?: MapDoc;
  /** Any map of this world. */
  anyMap: (id: Id) => MapDoc | undefined;
  /** The party's tokens on the current map. */
  party: { x: number; y: number }[];
  /** Locations walked through since the last look. */
  passed?: Set<string>;
  /** Creatures of a group still standing, anywhere. */
  standing: (group: string) => number;
  npc: (id: Id) => Npc | undefined;
  /** How many the party carries. */
  has: (item: string) => number;
  scene: (id: Id) => "here" | "been" | undefined;
  round?: number;
  /** Survival: how much of something there is, and what day it is. */
  stock?: (key: string, is: "under" | "over") => number;
  day?: number;
}

export function holds(w: TriggerWhen, f: Facts): boolean {
  const yes = ((): boolean => {
    switch (w.k) {
      case "area": {
        const m = f.mapId === w.map ? f.map : undefined, r = m && findArea(m, w.area), key = areaKey(w.map, w.area);
        const there = r ? f.party.filter((p) => inArea(r, p)).length : 0;
        if (w.who === "left") return !there && f.story.been.includes(key);
        if (w.who === "all") return there > 0 && there === f.party.length;
        return there > 0 || !!f.passed?.has(key);
      }
      case "beaten": { const n = f.story.beaten[w.what.toLowerCase()] ?? 0; return w.count ? n >= w.count : n > 0 && f.standing(w.what) === 0; }
      case "npc": {
        const b = f.npc(w.npc)?.bond;
        if (w.topic) return !!b?.asked?.includes(w.topic);
        return !!b?.[w.is];
      }
      case "has": return f.has(w.item) >= (w.qty ?? 1);
      case "opened": { const m = f.anyMap(w.map), o = m && findObject(m, w.object); return !!(o && (o.props.opened || o.props.open)); }
      case "flag": try { return !!w.expr.trim() && testFlags(w.expr, f.flags); } catch { return false; }
      case "scene": { const s = f.scene(w.scene); return w.is === "here" ? s === "here" : !!s; }
      case "round": return (f.round ?? 0) >= w.n;
      case "timer": return f.story.timers[w.timer]?.left === 0;
      case "fired": return (f.story.fired[w.trigger] ?? 0) > 0;
      case "stock": { const n = f.stock?.(w.what, w.is); return n !== undefined && (w.is === "under" ? n < w.n : n >= w.n); }
      case "day": return (f.day ?? 0) >= w.n;
    }
  })();
  return w.not ? !yes : yes;
}

export const isOn = (t: Trigger, s: StoryState): boolean => s.on[t.id] ?? t.on;

/** Steps that can't happen in the middle of a fight, so the trigger waits for its end. */
const PEACEFUL = new Set(["fight", "move", "scene"]);
export const needsPeace = (t: Trigger): boolean => t.do.some((d) => PEACEFUL.has(d.k));

/** Triggers that should go off now. Also says which conditions are true, to be kept as `held`. */
export function due(triggers: Trigger[], f: Facts, fighting: boolean): { fire: Trigger[]; held: Id[] } {
  const fire: Trigger[] = [], held: Id[] = [];
  for (const t of triggers) {
    const was = f.story.held.includes(t.id);
    if (!isOn(t, f.story) || (t.map && t.map !== f.mapId)) continue;
    const now = !t.when.length || (t.any ? t.when.some((w) => holds(w, f)) : t.when.every((w) => holds(w, f)));
    if (!now) continue;
    if (fighting && needsPeace(t)) { if (was) held.push(t.id); continue; } // looked at again after the fight
    held.push(t.id);
    const unfinished = f.story.later.some((l) => l.trigger === t.id && l.left === undefined); // its fight was lost
    if (!was && (t.repeat || !f.story.fired[t.id] || unfinished)) fire.push(t);
  }
  return { fire, held };
}

// ------------------------------------------------------------------ forms

export type FieldType =
  | "map" | "area" | "object" | "npc" | "topic" | "lore" | "scene" | "item" | "items" | "coins" | "creature" | "creatures" | "what" | "group" | "terrain" | "trigger"
  | "timer" | "stock" | "condition" | "flags" | "expr" | "text" | "line" | "dice" | "number" | "choice" | "switch";
export interface FieldSpec { key: string; label: string; type: FieldType; need?: boolean; options?: { key: string; label: string }[]; hint?: string; min?: number; max?: number; initial?: unknown }
export interface StepSpec { k: string; label: string; group: string; help: string; fields: FieldSpec[] }

const f = (key: string, label: string, type: FieldType, more: Partial<FieldSpec> = {}): FieldSpec => ({ key, label, type, ...more });
const pick = (...o: [string, string][]) => o.map(([key, label]) => ({ key, label }));

export const WHEN_STEPS: StepSpec[] = [
  { k: "area", label: "Heroes are in a location", group: "Where", help: "Walking through it counts too.", fields: [f("map", "Map", "map", { need: true }), f("area", "Location", "area", { need: true }), f("who", "Who", "choice", { options: pick(["any", "anyone is there"], ["all", "everyone is there"], ["left", "they were there and have left"]), initial: "any" })] },
  { k: "opened", label: "Something was opened", group: "Where", help: "A chest or a door.", fields: [f("map", "Map", "map", { need: true }), f("object", "Chest or door", "object", { need: true })] },
  { k: "beaten", label: "Creatures were beaten", group: "Fights", help: "A group you placed, or a kind of creature.", fields: [f("what", "Group or creature", "what", { need: true }), f("count", "How many", "number", { min: 0, hint: "Leave empty for a whole group." })] },
  { k: "round", label: "A fight reaches a round", group: "Fights", help: "For reinforcements, a ceiling coming down, a change of mind.", fields: [f("n", "Round", "number", { need: true, min: 1, initial: 2 })] },
  { k: "npc", label: "Somebody was met", group: "People", help: "Talked to, opened up, helped or recruited.", fields: [f("npc", "Who", "npc", { need: true }), f("is", "How far", "choice", { options: pick(["talked", "was talked to"], ["discovered", "told you what they need"], ["met", "got what they needed"], ["recruited", "joined the party"]), initial: "talked" }), f("topic", "Asked about", "topic", { hint: "Only if one question matters." })] },
  { k: "has", label: "The party has an item", group: "Story", help: "In anybody's bag.", fields: [f("item", "Item", "item", { need: true }), f("qty", "At least", "number", { min: 1, initial: 1 })] },
  { k: "scene", label: "The story is at a scene", group: "Story", help: "", fields: [f("scene", "Scene", "scene", { need: true }), f("is", "When", "choice", { options: pick(["here", "they are there now"], ["been", "they have been there"]), initial: "here" })] },
  { k: "flag", label: "A story flag is set", group: "Story", help: "Join flags with & and |, and turn one round with !.", fields: [f("expr", "Flags", "expr", { need: true, hint: "has_key & !alarm" })] },
  { k: "timer", label: "A countdown has run out", group: "Timing", help: "Countdowns are started by an action. They stand still during fights.", fields: [f("timer", "Countdown", "timer", { need: true })] },
  { k: "fired", label: "Another trigger went off", group: "Timing", help: "", fields: [f("trigger", "Trigger", "trigger", { need: true })] },
  { k: "stock", label: "Supplies stand at", group: "Survival", help: "What the camp has in store, or a track such as morale.", fields: [f("what", "Of", "stock", { need: true }), f("is", "There is", "choice", { options: pick(["under", "less than"], ["over", "at least"]), initial: "under" }), f("n", "How much", "number", { need: true, min: 0, initial: 10 })] },
  { k: "day", label: "A day has come", group: "Survival", help: "The first day is 1. Nights and journeys bring the next.", fields: [f("n", "Day", "number", { need: true, min: 2, initial: 3 })] },
];

export const DO_STEPS: StepSpec[] = [
  { k: "narrate", label: "Narrate", group: "Say", help: "Read out by the narrator.", fields: [f("text", "Text", "text", { need: true })] },
  { k: "say", label: "Somebody speaks", group: "Say", help: "Their picture comes up with it.", fields: [f("npc", "Who", "npc", { need: true }), f("text", "What they say", "text", { need: true })] },
  { k: "lore", label: "Reveal lore", group: "Say", help: "It shows up in the players' lore.", fields: [f("lore", "Entry", "lore", { need: true })] },
  { k: "spawn", label: "Creatures appear", group: "Creatures", help: "During a fight they join it. Otherwise they wait where they are.", fields: [f("map", "Map", "map", { need: true }), f("area", "Location", "area"), f("creature", "Creature", "creature", { need: true }), f("count", "How many", "number", { need: true, min: 1, max: 20, initial: 2 }), f("perCompanion", "More for each companion", "number", { min: 0 }), f("group", "Group name", "group"), f("side", "Side", "choice", { options: pick(["foe", "against the party"], ["friend", "with the party"]), initial: "foe" }), f("watch", "Attack on sight within (cells)", "number", { min: 0, hint: "0: they wait for a fight to be started." })] },
  { k: "fight", label: "Start a fight", group: "Creatures", help: "What comes after it waits until the fight is won.", fields: [f("title", "Name of the fight", "line", { need: true }), f("intro", "How it starts", "text"), f("group", "Creatures already placed", "group", { hint: "A group on this map." }), f("monsters", "New creatures", "creatures"), f("area", "Where", "area", { hint: "Near the party if empty." }), f("victory", "When it's won", "text"), f("xp", "XP", "number", { min: 0, hint: "Empty: what the creatures are worth." }), f("items", "They find", "items")] },
  { k: "remove", label: "Creatures leave", group: "Creatures", help: "Takes a placed group off the map.", fields: [f("group", "Group", "group", { need: true })] },
  { k: "harm", label: "Heroes get hurt", group: "Creatures", help: "A trap, a fall, falling rock. It never kills.", fields: [f("dice", "Damage", "dice", { need: true, initial: "2d6[fire]" }), f("text", "What happens", "line"), f("map", "Only on map", "map"), f("area", "Only those in", "area")] },
  { k: "give", label: "Give a reward", group: "Story", help: "", fields: [f("items", "Items", "items"), f("coins", "Money", "coins"), f("xp", "XP for everyone", "number", { min: 0 })] },
  { k: "flags", label: "Change story flags", group: "Story", help: "Flags open links between scenes, and topics.", fields: [f("set", "Set", "flags"), f("clear", "Clear", "flags")] },
  { k: "scene", label: "Go to a scene", group: "Story", help: "Wherever the story is now.", fields: [f("scene", "Scene", "scene", { need: true })] },
  { k: "move", label: "Move the party", group: "Map", help: "To another map, or another place on this one.", fields: [f("map", "Map", "map", { need: true }), f("area", "Location", "area")] },
  { k: "door", label: "Change a door", group: "Map", help: "", fields: [f("map", "Map", "map", { need: true }), f("object", "Door or chest", "object", { need: true }), f("to", "It is now", "choice", { options: pick(["open", "open"], ["closed", "closed"], ["locked", "closed and locked"], ["unlocked", "unlocked"]), initial: "open" })] },
  { k: "object", label: "Show or hide something", group: "Map", help: "A secret door, a chest behind a wall, a lever.", fields: [f("map", "Map", "map", { need: true }), f("object", "What", "object", { need: true }), f("to", "It is now", "choice", { options: pick(["shown", "there to see"], ["hidden", "hidden"]), initial: "shown" })] },
  { k: "reveal", label: "Uncover part of the map", group: "Map", help: "", fields: [f("map", "Map", "map", { need: true }), f("area", "Location", "area", { need: true })] },
  { k: "terrain", label: "Change the ground", group: "Map", help: "A bridge falls, a passage floods, a wall opens.", fields: [f("map", "Map", "map", { need: true }), f("area", "Location", "area", { need: true }), f("terrain", "Into", "terrain", { need: true })] },
  { k: "timer", label: "Start a countdown", group: "Timing", help: "It stands still during fights. 0 seconds stops it.", fields: [f("timer", "Its name", "timer", { need: true }), f("seconds", "Seconds", "number", { need: true, min: 0, max: 7200, initial: 120 }), f("label", "Shown to the players as", "line", { hint: "Empty: they don't see it." })] },
  { k: "wait", label: "Wait", group: "Timing", help: "Before the next action.", fields: [f("seconds", "Seconds", "number", { need: true, min: 1, max: 120, initial: 3 })] },
  { k: "stock", label: "Change supplies", group: "Survival", help: "Into the camp's stores or out of them, or a track up and down.", fields: [f("what", "What", "stock", { need: true }), f("n", "By", "number", { need: true, initial: -1, hint: "Below 0 takes away." })] },
  { k: "condition", label: "Heroes suffer from something", group: "Survival", help: "Until it's cured, or a night's rest if that helps.", fields: [f("condition", "Condition", "condition", { need: true }), f("text", "What happens", "line"), f("map", "Only on map", "map"), f("area", "Only those in", "area")] },
  { k: "switch", label: "Turn a trigger on or off", group: "Timing", help: "", fields: [f("trigger", "Trigger", "trigger", { need: true }), f("on", "", "choice", { options: pick(["on", "on"], ["off", "off"]), initial: "on" })] },
];

/** A new condition or action with its usual starting values. */
export function blankStep<T extends TriggerWhen | TriggerDo>(spec: StepSpec, o: { map?: Id } = {}): T {
  const out: Record<string, unknown> = { k: spec.k };
  for (const x of spec.fields) { if (x.type === "map" && x.need) out[x.key] = o.map ?? ""; else if (x.initial !== undefined) out[x.key] = x.initial; else if (x.need) out[x.key] = ""; }
  if (spec.k === "switch") out.on = true;
  return out as T;
}

// ------------------------------------------------------------------ in plain words

export interface Names { map: (id: Id) => string; npc: (id: Id) => string; lore: (id: Id) => string; scene: (id: Id) => string; item: (key: string) => string; creature: (key: string) => string; trigger: (id: Id) => string; terrain: (key: string) => string; stock: (key: string) => string; condition: (key: string) => string; /** An object, by the id or the name a trigger uses. */ object: (map: Id, ref: string) => string }

/** Names for ids, from a world's documents. */
export function namesFrom(w: { maps: { id: Id; name: string; objects?: MapObject[] }[]; npcs: { id: Id; name: string }[]; lore: { id: Id; title: string }[]; quests: QuestLine[]; triggers: Trigger[]; rs?: Ruleset; terrain?: TerrainDef[] }): Names {
  const by = <T>(list: T[], id: (x: T) => string, name: (x: T) => string) => { const m = new Map(list.map((x) => [id(x), name(x)])); return (k: string) => m.get(k) || (k ? `"${k}" (missing)` : "…"); };
  return {
    object: (map, ref) => w.maps.find((m) => m.id === map)?.objects?.find((o) => o.id === ref)?.name || ref || "…",
    map: by(w.maps, (x) => x.id, (x) => x.name), npc: by(w.npcs, (x) => x.id, (x) => x.name), lore: by(w.lore, (x) => x.id, (x) => x.title), scene: by(w.quests.flatMap((q) => q.nodes), (x) => x.id, (x) => x.title),
    trigger: by(w.triggers, (x) => x.id, (x) => x.name), item: (k) => (w.rs && itemDef(w.rs, { key: k, name: k })?.name) || k || "…", creature: (k) => w.rs?.bestiary?.find((b) => b.key === k)?.name ?? k, terrain: (k) => w.terrain?.find((t) => t.key === k)?.name ?? k,
    stock: (k) => [...(w.rs?.survival?.supplies ?? []), ...(w.rs?.survival?.tracks ?? [])].find((x) => x.key === k)?.name ?? (k || "…"), condition: (k) => w.rs?.conditions.find((c) => c.key === k)?.name ?? (k || "…"),
  };
}

const list = (x: string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x.at(-1)}`);
const short = (t: string | undefined, n = 70) => { const s = (t ?? "").trim().replace(/\s+/g, " "); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s || "…"; };
const some = (items: { item: string; qty?: number }[] | undefined, n: Names) => (items ?? []).map((i) => `${(i.qty ?? 1) > 1 ? `${i.qty}× ` : ""}${n.item(i.item)}`);

export function sayWhen(w: TriggerWhen, n: Names): string {
  const no = !!w.not;
  switch (w.k) {
    case "area": return w.who === "left" ? `the party has ${no ? "not " : ""}left ${w.area || "…"}` : `${w.who === "all" ? (no ? "not everyone" : "everyone") : no ? "nobody" : "someone"} is in ${w.area || "…"} (${n.map(w.map)})`;
    case "beaten": return `${w.count ? `${w.count} ` : ""}${n.creature(w.what || "…")} ${no ? "not beaten yet" : "beaten"}`;
    case "npc": return w.topic ? `${n.npc(w.npc)} has ${no ? "not " : ""}been asked about "${w.topic}"` : `${n.npc(w.npc)} ${({ talked: no ? "hasn't been talked to" : "was talked to", discovered: no ? "hasn't said what they need" : "has said what they need", met: no ? "still needs help" : "got what they needed", recruited: no ? "isn't in the party" : "is in the party" })[w.is]}`;
    case "has": return `the party ${no ? "doesn't have" : "has"} ${(w.qty ?? 1) > 1 ? `${w.qty}× ` : ""}${n.item(w.item)}`;
    case "opened": return `${n.object(w.map, w.object)} ${no ? "is still shut" : "was opened"}`;
    case "flag": return `${no ? "not " : ""}${w.expr || "…"}`;
    case "scene": return `the story ${w.is === "been" ? `has ${no ? "not " : ""}been at` : `is ${no ? "not " : ""}at`} "${n.scene(w.scene)}"`;
    case "round": return no ? `before round ${w.n}` : `round ${w.n} of a fight`;
    case "timer": return `"${w.timer || "…"}" ${no ? "hasn't run out" : "has run out"}`;
    case "fired": return `"${n.trigger(w.trigger)}" ${no ? "hasn't gone off" : "went off"}`;
    case "stock": return `${n.stock(w.what)} ${(w.is === "under") !== no ? `under ${w.n}` : `at ${w.n} or more`}`;
    case "day": return no ? `before day ${w.n}` : `day ${w.n}`;
  }
}

export function sayDo(d: TriggerDo, n: Names): string {
  switch (d.k) {
    case "narrate": return `narrate "${short(d.text)}"`;
    case "say": return `${n.npc(d.npc)} says "${short(d.text)}"`;
    case "flags": return [d.set?.length ? `set ${list(d.set)}` : "", d.clear?.length ? `clear ${list(d.clear)}` : ""].filter(Boolean).join(", ") || "change no flags";
    case "spawn": return `${d.count}${d.perCompanion ? `+${d.perCompanion} per companion` : ""} ${n.creature(d.creature)} appear${d.area ? ` at ${d.area}` : ""}${d.side === "friend" ? ", on your side" : ""}`;
    case "fight": return `start the fight "${short(d.title, 40)}"${d.group ? ` with ${d.group}` : ""}${d.monsters?.length ? ` against ${list(d.monsters.map((m) => `${m.count}× ${n.creature(m.key)}`))}` : ""}; once it's won, go on`;
    case "give": return `give ${list([...some(d.items, n), ...Object.entries(d.coins ?? {}).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`), ...(d.xp ? [`${d.xp} XP`] : [])]) || "nothing"}`;
    case "lore": return `reveal the lore "${n.lore(d.lore)}"`;
    case "reveal": return `uncover ${d.area || "…"} on ${n.map(d.map)}`;
    case "door": return `${n.object(d.map, d.object)} is ${d.to === "locked" ? "closed and locked" : d.to}`;
    case "object": return `${n.object(d.map, d.object)} is ${d.to === "shown" ? "there to see" : "hidden"}`;
    case "terrain": return `${d.area || "…"} turns into ${n.terrain(d.terrain).toLowerCase()}`;
    case "move": return `move the party to ${d.area ? `${d.area}, ` : ""}${n.map(d.map)}`;
    case "scene": return `go to the scene "${n.scene(d.scene)}"`;
    case "timer": return d.seconds ? `start a countdown of ${clock(d.seconds)}${d.label ? `, "${d.label}"` : ""}` : `stop the countdown "${d.timer}"`;
    case "harm": return `${d.area ? `everyone in ${d.area}` : "everyone"} takes ${d.dice || "…"}`;
    case "remove": return `${d.group || "…"} leave the map`;
    case "switch": return `turn "${n.trigger(d.trigger)}" ${d.on ? "on" : "off"}`;
    case "wait": return `wait ${d.seconds} s`;
    case "stock": return `${n.stock(d.what)} ${d.n < 0 ? "−" : "+"}${Math.abs(d.n)}`;
    case "condition": return `${d.area ? `everyone in ${d.area}` : "everyone"} is ${n.condition(d.condition).toLowerCase()}`;
  }
}

export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.ceil(s) % 60).padStart(2, "0")}`;

export function sayTrigger(t: Trigger, n: Names): { when: string; do: string[] } {
  const cond = t.when.map((w) => sayWhen(w, n));
  return { when: `${t.repeat ? "Every time" : "When"} ${cond.length ? cond.join(t.any ? ", or " : ", and ") : "the story begins"}`, do: t.do.map((d) => sayDo(d, n)) };
}

// ------------------------------------------------------------------ checking

export interface TriggerWorld { maps: { id: Id; doc?: MapDoc }[]; npcs: { id: Id; topics?: { key: string }[] }[]; lore: { id: Id }[]; scenes: { id: Id }[]; triggers: Trigger[]; rs: Ruleset; terrain: TerrainDef[] }

/** What doesn't add up, in words the author can act on. */
export function checkTriggers(w: TriggerWorld): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  const ids = { map: new Set(w.maps.map((x) => x.id)), npc: new Set(w.npcs.map((x) => x.id)), lore: new Set(w.lore.map((x) => x.id)), scene: new Set(w.scenes.map((x) => x.id)), trigger: new Set(w.triggers.map((x) => x.id)) };
  const groups = new Set([...w.maps.flatMap((m) => m.doc?.tokens.map((t) => t.group) ?? []), ...w.triggers.flatMap((t) => t.do.map((d) => (d.k === "spawn" ? d.group : undefined)))].filter((x): x is string => !!x).map((x) => x.toLowerCase()));
  const kinds = new Set((w.rs.bestiary ?? []).map((b) => b.key)), coins = new Set(w.rs.currency.map((c) => c.key)), timers = new Set(w.triggers.flatMap((t) => t.do.flatMap((d) => (d.k === "timer" && d.seconds ? [d.timer] : []))));
  const what = { map: "map", npc: "person", lore: "lore entry", scene: "scene", trigger: "trigger" } as const;
  const seen = new Set<string>();
  for (const t of w.triggers) {
    const at = `trigger "${t.name || t.id}"`, err = (m: string) => errors.push(`${at}: ${m}`), warn = (m: string) => warnings.push(`${at}: ${m}`);
    if (seen.has(t.id)) err("another trigger has the same id"); seen.add(t.id);
    if (!t.do?.length) warn("it doesn't do anything");
    if (t.map && !ids.map.has(t.map)) err(`there is no map "${t.map}"`);
    const steps: [StepSpec[], (TriggerWhen | TriggerDo)[], string][] = [[WHEN_STEPS, t.when ?? [], "condition"], [DO_STEPS, t.do ?? [], "action"]];
    for (const [specs, all, kind] of steps) all.forEach((step, i) => {
      const spec = specs.find((s) => s.k === step.k), v = step as unknown as Record<string, unknown>;
      if (!spec) { err(`${kind} ${i + 1}: there is no "${step.k}" (${specs.map((s) => s.k).join(", ")})`); return; }
      const say = (m: string) => err(`${spec.label.toLowerCase()}: ${m}`);
      const doc = w.maps.find((m) => m.id === (v.map ?? t.map))?.doc;
      for (const x of spec.fields) {
        const val = v[x.key], empty = val === undefined || val === "" || val === null;
        if (empty) { if (x.need) say(`"${x.label || x.key}" is missing`); continue; }
        const s = String(val);
        switch (x.type) {
          case "map": case "npc": case "lore": case "scene": case "trigger": if (!ids[x.type].has(s)) say(`there is no ${what[x.type]} "${s}"`); break;
          case "area": if (doc && !findArea(doc, s)) say(`map "${doc.name}" has no location called "${s}"`); break;
          case "object": if (doc && !findObject(doc, s)) say(`nothing on map "${doc.name}" is called "${s}"`); break;
          case "topic": if (!w.npcs.find((n) => n.id === v.npc)?.topics?.some((k) => k.key === s)) say(`they have no topic "${s}"`); break;
          case "item": if (!itemDef(w.rs, { key: s, name: s })) say(`there is no item "${s}"`); break;
          case "items": for (const it of val as { item: string }[]) if (!itemDef(w.rs, { key: it.item, name: it.item })) say(`there is no item "${it.item}"`); break;
          case "coins": for (const c of Object.keys(val as object)) if (!coins.has(c)) say(`"${c}" isn't money here (${[...coins].join(", ")})`); break;
          case "creature": if (!kinds.has(s)) say(`there is no creature "${s}"`); break;
          case "creatures": for (const m of val as { key: string }[]) if (!kinds.has(m.key)) say(`there is no creature "${m.key}"`); break;
          case "what": if (!kinds.has(s) && !groups.has(s.toLowerCase())) say(`"${s}" is neither a creature nor a group`); break;
          case "group": if (spec.k !== "spawn" && !groups.has(s.toLowerCase())) say(`no creatures belong to a group called "${s}"`); break;
          case "terrain": if (!w.terrain.some((k) => k.key === s)) say(`there is no ground called "${s}"`); break;
          case "stock": if (!stockKeys(w.rs).includes(s)) say(w.rs.survival ? `there is no supply or track "${s}" (${stockKeys(w.rs).join(", ")})` : "these rules have no survival part"); break;
          case "condition": if (!w.rs.conditions.some((c) => c.key === s)) say(`there is no condition "${s}"`); break;
          case "timer": if (kind === "condition" && !timers.has(s)) say(`no trigger starts a countdown called "${s}"`); break;
          case "expr": try { testFlags(s, []); } catch (e) { say(`can't read "${s}" (${(e as Error).message})`); } break;
          case "dice": { const bad = checkDice(s); if (bad) say(`can't read the dice "${s}" (${bad})`); break; }
          case "choice": if (x.options && spec.k !== "switch" && !x.options.some((o) => o.key === s)) say(`"${x.key}" must be one of ${x.options.map((o) => o.key).join(", ")}`); break;
          case "number": if (!Number.isFinite(Number(val)) || (x.min !== undefined && Number(val) < x.min) || (x.max !== undefined && Number(val) > x.max)) say(`"${x.label}" must be a number${x.min !== undefined ? ` from ${x.min}` : ""}${x.max !== undefined ? ` to ${x.max}` : ""}`); break;
        }
      }
      if (step.k === "fight" && !step.group && !step.monsters?.length) say("it has no creatures");
      if (step.k === "fight" && step.group && w.maps.some((m) => m.doc?.tokens.some((x) => x.watch && x.side !== "friend" && x.group?.toLowerCase() === step.group!.toLowerCase()))) warn(`"${step.group}" keep watch on the map, so they may attack before this goes off. Set their watch to 0 if they should wait for it`);
    });
  }
  return { errors, warnings };
}

/** Swaps the ids (or keys) triggers refer to, e.g. when a campaign becomes a world. */
export function renameRefs(list: Trigger[], to: { map: (x: string) => string; npc: (x: string) => string; lore: (x: string) => string; scene?: (x: string) => string }): Trigger[] {
  const swap = (specs: StepSpec[], step: TriggerWhen | TriggerDo) => {
    const out = { ...step } as unknown as Record<string, unknown>;
    for (const x of specs.find((s) => s.k === step.k)?.fields ?? []) if ((x.type === "map" || x.type === "npc" || x.type === "lore" || x.type === "scene") && typeof out[x.key] === "string" && out[x.key]) out[x.key] = (to[x.type] ?? ((y: string) => y))(out[x.key] as string);
    return out;
  };
  return list.map((t) => ({ ...t, ...(t.map ? { map: to.map(t.map) } : {}), when: (t.when ?? []).map((w) => swap(WHEN_STEPS, w) as unknown as TriggerWhen), do: (t.do ?? []).map((d) => swap(DO_STEPS, d) as unknown as TriggerDo) }));
}

