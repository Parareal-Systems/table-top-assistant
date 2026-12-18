// A trigger from a sentence: "when they open the box, the dead wake up".
//
// The language model only ever sees names. What it answers is fitted to the
// things this world really has, and checked like a trigger made by hand, so it
// can't refer to a map or a creature that isn't there.

import { DO_STEPS, TERRAIN, WHEN_STEPS, checkTriggers, findArea, findObject, type FieldSpec, type LoreEntry, type MapDoc, type Npc, type QuestLine, type Ruleset, type StepSpec, type Trigger, type TriggerDo, type TriggerWhen } from "@tta/engine";

export interface Stage { maps: MapDoc[]; npcs: Npc[]; lore: LoreEntry[]; quests: QuestLine[]; rs: Ruleset; triggers: Trigger[] }
type Raw = Record<string, unknown>;

const uniq = (l: (string | undefined)[]) => [...new Set(l.filter((x): x is string => !!x?.trim()))];
const scenes = (s: Stage) => s.quests.flatMap((q) => q.nodes);
const groups = (s: Stage) => uniq([...s.maps.flatMap((m) => m.tokens.map((t) => t.group)), ...s.triggers.flatMap((t) => t.do.map((d) => (d.k === "spawn" ? d.group : undefined)))]);
const places = (m: MapDoc) => uniq([...m.rooms.filter((r) => r.drawn).map((r) => r.name), ...m.rooms.filter((r) => !r.drawn).map((r) => r.name)]);
const things = (m: MapDoc) => uniq(m.objects.filter((o) => o.type !== "light").map((o) => o.name || o.id));

// ------------------------------------------------------------------ asking

const WHAT: Partial<Record<FieldSpec["type"], string>> = {
  map: "map name", area: "location on that map", object: "thing on that map", npc: "person's name", topic: "topic", lore: "lore title", scene: "scene title", item: "item name", creature: "creature name", what: "group or creature name", group: "group name",
  terrain: "ground", trigger: "trigger name", timer: "short name", stock: "supply name", condition: "condition name", expr: "flag expression", text: "text", line: "short text", dice: 'dice like "2d6"', number: "number",
  items: '[{"item": "item name", "qty": 1}]', coins: '{"gp": 5}', creatures: '[{"key": "creature name", "count": 2}]', flags: '["flag_name"]',
};
const form = (s: StepSpec) => `- {"k": "${s.k}"${s.fields.map((f) => `, "${f.key}"${f.need ? "" : "?"}: ${f.type === "choice" ? f.options!.map((o) => `"${o.key}"`).join(" or ") : WHAT[f.type] ?? "value"}${f.hint && f.type !== "expr" ? ` (${f.hint.replace(/\.$/, "")})` : ""}`).join("")}}: ${s.label.toLowerCase()}${s.help ? `. ${s.help}` : ""}`;
const named = (title: string, names: string[], most = 40) => (names.length ? `${title}: ${names.slice(0, most).join("; ")}\n` : "");

export function triggerPrompt(s: Stage, request: string, tried?: { answer: string; problems: string[] }): string {
  return `You turn a game master's sentence into one trigger for a tabletop game. A trigger says: when all conditions are true, do these actions in order.

What this world has. Use only these names, spelled exactly like this:
${s.maps.slice(0, 12).map((m) => `Map "${m.name}". Locations: ${places(m).slice(0, 25).join("; ") || "none"}. Things: ${things(m).slice(0, 25).join("; ") || "none"}.`).join("\n")}
${named("People", s.npcs.map((n) => `${n.name} (${n.role})`))}${named("Creatures", (s.rs.bestiary ?? []).map((b) => b.name), 60)}${named("Groups of creatures already on the maps", groups(s))}${named("Scenes", scenes(s).map((n) => n.title))}${named("Lore", s.lore.map((l) => l.title))}${named("Items", s.rs.items.map((i) => i.name), 60)}${named("Other triggers", s.triggers.map((t) => t.name))}${named("Ground", TERRAIN.filter((t) => t.code !== 0).map((t) => t.name))}Money: ${s.rs.currency.map((c) => c.key).join(", ")}

Conditions ("?" means you may leave it out; add "not": true to turn one round):
${WHEN_STEPS.map(form).join("\n")}

Actions:
${DO_STEPS.map(form).join("\n")}

The game master wants: ${request}

Rules:
- Use as few conditions and actions as it takes. Usually that's one condition and two or three actions. Add nothing that wasn't asked for, except one "narrate" that tells the players what they see.
- Creatures that should attack: use "fight" with "monsters". Creatures that only turn up: use "spawn".
- "All of them are beaten": leave out "count".
- A flag is only for something no other condition covers.
- "narrate" is read aloud to the players: one or two plain sentences, present tense, only what can be seen and heard. Don't say what the players feel or do.
${tried ? `\nYour last answer was:\n${tried.answer}\nThat didn't work: ${tried.problems.join("; ")}. Put it right.\n` : ""}
JSON: {"name": "three or four words", "repeat": false, "when": [...], "do": [...]}`;
}

// ------------------------------------------------------------------ fitting the answer

const plain = (x: string) => x.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\b(the|a|an)\b/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The one that's meant: the same name, or the only one that contains it, or is contained in it. */
export function nearest<T>(list: T[], names: (x: T) => (string | undefined)[], said: unknown): T | undefined {
  const raw = String(said ?? "").trim(), want = plain(raw);
  if (!raw) return undefined;
  const exact = list.find((x) => names(x).some((n) => n === raw)) ?? (want ? list.find((x) => names(x).some((n) => n && plain(n) === want)) : undefined);
  if (exact || !want) return exact;
  const close = list.filter((x) => names(x).some((n) => { const p = plain(n ?? ""); return !!p && (` ${p} `.includes(` ${want} `) || ` ${want} `.includes(` ${p} `) || p === want.replace(/e?s$/, "") || p.replace(/e?s$/, "") === want); }));
  return close.length === 1 ? close[0] : undefined;
}

const flag = (x: unknown) => String(x).trim().toLowerCase().replace(/[^a-z0-9_.]+/g, "_").replace(/^[_.\d]+|_+$/g, "");

/** One step, with ids and keys where the model wrote names. What isn't known stays as it was written, and the check names it. */
function fitStep(specs: StepSpec[], raw: Raw, s: Stage, home: string | undefined): Raw | null {
  const spec = specs.find((x) => x.k === String(raw.k ?? raw.kind ?? raw.type ?? ""));
  if (!spec) return null;
  const out: Raw = { k: spec.k }, creature = (v: unknown) => nearest(s.rs.bestiary ?? [], (b) => [b.key, b.name], v)?.key ?? String(v);
  const item = (v: unknown) => nearest(s.rs.items, (i) => [i.key, i.name], v)?.key ?? String(v);
  if (specs === WHEN_STEPS && raw.not === true) out.not = true;
  const onMap = () => s.maps.find((m) => m.id === (out.map ?? home));
  for (const f of spec.fields) {
    const v = raw[f.key];
    if (v === undefined || v === null || v === "") {
      if (f.type === "map" && f.need && home) out[f.key] = home;
      else if (f.need && f.initial !== undefined) out[f.key] = f.initial;
      else if (f.type === "choice" && f.initial !== undefined) out[f.key] = spec.k === "switch" ? true : f.initial;
      else if (f.need) out[f.key] = "";
      continue;
    }
    switch (f.type) {
      case "map": out[f.key] = nearest(s.maps, (m) => [m.id, m.name], v)?.id ?? String(v); break;
      case "area": { const m = onMap(), r = m && (findArea(m, String(v))?.name ?? nearest(places(m), (n) => [n], v)); if (r || f.need || !m) out[f.key] = r ?? String(v); break; } // without one it's near the party
      case "object": { const m = onMap(), o = m && (findObject(m, String(v)) ?? nearest(m.objects, (x) => [x.name], v)); out[f.key] = o ? o.name && m.objects.filter((x) => x.name === o.name).length === 1 ? o.name : o.id : String(v); break; }
      case "npc": out[f.key] = nearest(s.npcs, (n) => [n.id, n.name], v)?.id ?? nearest(s.npcs, (n) => [n.name.split(" ")[0]], v)?.id ?? String(v); break;
      case "topic": { const t = nearest(s.npcs.find((n) => n.id === out.npc)?.topics ?? [], (t) => [t.key, t.ask], v); if (t) out[f.key] = t.key; break; }
      case "lore": out[f.key] = nearest(s.lore, (l) => [l.id, l.title], v)?.id ?? String(v); break;
      case "scene": out[f.key] = nearest(scenes(s), (n) => [n.id, n.title], v)?.id ?? String(v); break;
      case "trigger": out[f.key] = nearest(s.triggers, (t) => [t.id, t.name], v)?.id ?? String(v); break;
      case "terrain": out[f.key] = nearest(TERRAIN, (t) => [t.key, t.name], v)?.key ?? String(v); break;
      case "item": out[f.key] = item(v); break;
      case "stock": out[f.key] = nearest([...(s.rs.survival?.supplies ?? []), ...(s.rs.survival?.tracks ?? [])], (x) => [x.key, x.name], v)?.key ?? String(v); break;
      case "condition": out[f.key] = nearest(s.rs.conditions, (x) => [x.key, x.name], v)?.key ?? String(v); break;
      case "creature": out[f.key] = creature(v); break;
      case "what": out[f.key] = nearest(groups(s), (g) => [g], v) ?? creature(v); break;
      case "group": out[f.key] = nearest(groups(s), (g) => [g], v) ?? String(v); break;
      case "items": { const l = (Array.isArray(v) ? v : [v]).map((x) => (typeof x === "object" && x ? x : { item: x }) as Raw).map((x) => ({ item: item(x.item ?? x.name ?? x.key), qty: Math.max(1, Math.round(Number(x.qty ?? x.count) || 1)) })); if (l.length) out[f.key] = l; break; }
      case "creatures": { const l = (Array.isArray(v) ? v : [v]).map((x) => (typeof x === "object" && x ? x : { key: x }) as Raw).map((x) => ({ key: creature(x.key ?? x.name ?? x.creature), count: Math.min(20, Math.max(1, Math.round(Number(x.count ?? x.qty) || 1))) })); if (l.length) out[f.key] = l; break; }
      case "coins": { const c = Object.fromEntries(Object.entries(typeof v === "object" ? v as Raw : {}).map(([k, n]) => [nearest(s.rs.currency, (x) => [x.key, x.name], k)?.key ?? k, Math.round(Number(n) || 0)] as const).filter(([, n]) => n > 0)); if (Object.keys(c).length) out[f.key] = c; break; }
      case "flags": { const l = uniq((Array.isArray(v) ? v : [v]).map(flag)); if (l.length) out[f.key] = l; break; }
      case "number": { const n = Math.round(Number(v)); if (Number.isFinite(n)) out[f.key] = Math.min(f.max ?? n, Math.max(f.min ?? n, n)); break; }
      case "choice": out[f.key] = spec.k === "switch" ? v === true || v === "on" : nearest(f.options!, (o) => [o.key, o.label], v)?.key ?? f.initial; break;
      case "dice": out[f.key] = String(v).replace(/\s+/g, ""); break;
      default: out[f.key] = String(v).trim();
    }
  }
  return out;
}

/** A trigger made of the answer, and what's still wrong with it. */
export function fitTrigger(answer: unknown, s: Stage, id: string): { trigger: Trigger; problems: string[] } {
  const a = (answer && typeof answer === "object" ? answer : {}) as Raw, list = (x: unknown) => (Array.isArray(x) ? x : x ? [x] : []).filter((y): y is Raw => !!y && typeof y === "object");
  const when = list(a.when), act = list(a.do ?? a.actions);
  // a step that forgets its map means the one the others are on, or the only one there is
  const said = [...when, ...act].map((x) => nearest(s.maps, (m) => [m.id, m.name], x.map)?.id).find(Boolean), home = said ?? (s.maps.length === 1 ? s.maps[0]!.id : undefined);
  const problems: string[] = [], fit = (specs: StepSpec[], l: Raw[], what: string) => l.flatMap((x) => { const y = fitStep(specs, x, s, home); if (!y) problems.push(`there is no ${what} "${String(x.k)}"`); return y ? [y] : []; });
  const trigger: Trigger = {
    id, name: String(a.name || "New trigger").slice(0, 80), on: true, ...(a.repeat === true ? { repeat: true } : {}),
    when: fit(WHEN_STEPS, when, "condition") as unknown as TriggerWhen[], do: fit(DO_STEPS, act, "action") as unknown as TriggerDo[],
  };
  if (!trigger.do.length) problems.push("it has no actions");
  const at = `trigger "${trigger.name}": `;
  const check = checkTriggers({ maps: s.maps.map((m) => ({ id: m.id, doc: m })), npcs: s.npcs, lore: s.lore, scenes: scenes(s), triggers: [...s.triggers.filter((t) => t.name !== trigger.name), trigger], rs: s.rs, terrain: TERRAIN });
  return { trigger, problems: [...problems, ...check.errors.filter((e) => e.startsWith(at)).map((e) => e.slice(at.length))] };
}
