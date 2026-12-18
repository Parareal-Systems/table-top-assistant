// What the campaign editor's forms choose from (maps, people, scenes, items,
// creatures ...), and one input for every kind of field a trigger can have.

import { useMemo, type ReactNode } from "react";
import { TERRAIN, checkDice, checkExpr, findArea, namesFrom, type FieldSpec, type LoreEntry, type MapDoc, type Names, type Npc, type QuestLine, type Ruleset, type Trigger, type World } from "@tta/engine";
import { Prose, aboutThem } from "../../components/Prose.tsx";
import { ListInput, Seg } from "../../components/ui.tsx";
import { get } from "../../lib/api.ts";
import { useLoad } from "../../lib/store.ts";
import type { MapSummary } from "../../lib/types.ts";

export interface Stage { maps: MapDoc[]; npcs: Npc[]; lore: LoreEntry[]; quests: QuestLine[]; rs: Ruleset; triggers: Trigger[]; names: Names; flags: string[]; groups: string[]; timers: string[] }

const uniq = (x: (string | undefined)[]) => [...new Set(x.filter((y): y is string => !!y))].sort((a, b) => a.localeCompare(b));
const flagWords = (e: string | undefined) => (e ?? "").match(/[A-Za-z_][\w.-]*/g) ?? [];

/** Everything in a world, for choosing from. Read `again` when that changes. */
export function useStage(world: World, triggers: Trigger[], again = 0): Stage | null {
  const data = useLoad(async () => {
    const [list, npcs, lore, quests, rs] = await Promise.all([get<MapSummary[]>(`/api/worlds/${world.id}/maps`), get<Npc[]>(`/api/worlds/${world.id}/npcs`), get<LoreEntry[]>(`/api/worlds/${world.id}/lore`), get<QuestLine[]>(`/api/worlds/${world.id}/quests`), get<Ruleset>(`/api/rulesets/${world.rulesetId}`)]);
    return { npcs, lore, quests, rs, maps: await Promise.all(list.map((m) => get<MapDoc>(`/api/maps/${m.id}`))) };
  }, [world.id, world.rulesetId, again]);
  return useMemo(() => {
    const d = data.data;
    if (!d) return null;
    const steps = triggers.flatMap((t) => t.do), nodes = d.quests.flatMap((q) => q.nodes);
    return {
      ...d, triggers, names: namesFrom({ ...d, triggers, terrain: TERRAIN }),
      groups: uniq([...d.maps.flatMap((m) => m.tokens.map((t) => t.group)), ...steps.map((s) => (s.k === "spawn" ? s.group : undefined))]),
      timers: uniq(steps.map((s) => (s.k === "timer" ? s.timer : undefined))),
      flags: uniq([...steps.flatMap((s) => (s.k === "flags" ? [...(s.set ?? []), ...(s.clear ?? [])] : [])), ...triggers.flatMap((t) => t.when.flatMap((w) => (w.k === "flag" ? flagWords(w.expr) : []))), ...flagsOf(d.quests), ...d.npcs.flatMap((n) => [...flagWords(n.recruit?.met), ...(n.topics ?? []).flatMap((t) => [...flagWords(t.when), ...(t.setFlags ?? [])])]), ...nodes.flatMap((n) => n.encounter?.setFlags ?? [])]),
    };
  }, [data.data, triggers]);
}
/** Every flag a story knows about. */
export function flagsOf(quests: QuestLine[]): string[] {
  return uniq(quests.flatMap((q) => [...q.edges.flatMap((e) => flagWords(e.condition)), ...q.nodes.flatMap((n) => [...(n.onEnter.setFlags ?? []), ...(n.onEnter.clearFlags ?? []), ...(n.encounter?.setFlags ?? []), ...(n.checks ?? []).flatMap((c) => [...(c.success.setFlags ?? []), ...(c.failure.setFlags ?? []), ...flagWords(c.when)])])]));
}

// ------------------------------------------------------------------ inputs

export interface Opt { key: string; label: string; group?: string }
/** A select that keeps showing a value it no longer knows, so nothing is lost by looking at it. */
export function Pick({ value, options, onChange, empty = "Choose…", className }: { value: string | undefined; options: Opt[]; onChange: (v: string) => void; empty?: string; className?: string }) {
  const groups = [...new Set(options.map((o) => o.group ?? ""))], lost = value && !options.some((o) => o.key === value);
  return (
    <select className={className} value={value ?? ""} onChange={(e) => onChange(e.target.value)} style={lost ? { borderColor: "var(--danger)" } : undefined}>
      <option value="">{empty}</option>
      {lost && <option value={value}>{value} (missing)</option>}
      {groups.map((g) => { const of = options.filter((o) => (o.group ?? "") === g).map((o) => <option key={o.key} value={o.key}>{o.label}</option>); return g ? <optgroup key={g} label={g}>{of}</optgroup> : of; })}
    </select>
  );
}
/** Free text with suggestions. */
export function Suggest({ value, options, onChange, placeholder, bad }: { value: string; options: string[]; onChange: (v: string) => void; placeholder?: string; bad?: boolean }) {
  const id = useMemo(() => `sg${Math.random().toString(36).slice(2)}`, []);
  return <><input list={id} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} style={bad ? { borderColor: "var(--danger)" } : undefined} /><datalist id={id}>{options.map((o) => <option key={o} value={o} />)}</datalist></>;
}
export const Num = ({ value, onChange, min, max, width }: { value: number | undefined; onChange: (v: number | undefined) => void; min?: number; max?: number; width?: number }) => (
  <input type="number" min={min} max={max} value={value ?? ""} style={width ? { width } : undefined} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />
);

export const itemOpts = (rs: Ruleset): Opt[] => [...rs.items].sort((a, b) => a.name.localeCompare(b.name)).map((i) => ({ key: i.key, label: i.name }));
/** What a camp has: supplies, tracks and people. */
export const stockOpts = (rs: Ruleset): Opt[] => (rs.survival ? [...rs.survival.supplies.map((x) => ({ key: x.key, label: x.name, group: "Supplies" })), ...(rs.survival.tracks ?? []).map((x) => ({ key: x.key, label: x.name, group: "Tracks" })), { key: "people", label: "People", group: "Tracks" }] : []);
/** How supplies change: one number each, below 0 to take away. */
export function StockInput({ value, rs, onChange }: { value: Record<string, number> | undefined; rs: Ruleset; onChange: (v: Record<string, number> | undefined) => void }) {
  return <div className="row" style={{ gap: 6 }}>{stockOpts(rs).map((o) => <label key={o.key} className="row nowrap small" style={{ gap: 4 }}><Num width={62} value={value?.[o.key]} onChange={(n) => { const next = { ...value }; if (n) next[o.key] = n; else delete next[o.key]; onChange(Object.keys(next).length ? next : undefined); }} />{o.label}</label>)}</div>;
}
export const creatureOpts = (rs: Ruleset): Opt[] => (rs.bestiary ?? []).map((b) => ({ key: b.key, label: b.name }));
export function areaOpts(m: MapDoc | undefined): Opt[] {
  if (!m) return [];
  const seen = new Set<string>(), one = (group: string, names: (string | undefined)[]) => names.flatMap((n) => { const k = n?.trim().toLowerCase(); if (!n || !k || seen.has(k)) return []; seen.add(k); return [{ key: n, label: n, group }]; });
  return [...one("Locations you drew", m.rooms.filter((r) => r.drawn).map((r) => r.name)), ...one("Rooms", m.rooms.filter((r) => !r.drawn).map((r) => r.name)), ...one("Next to", m.objects.map((o) => o.name))];
}
/** Objects by name where that's clear, and by id where several share one. */
export function objectOpts(m: MapDoc | undefined): Opt[] {
  const all = (m?.objects ?? []).filter((o) => o.type !== "light"), count = (n?: string) => all.filter((o) => o.name?.toLowerCase() === n?.toLowerCase()).length;
  return all.map((o) => { const clear = !!o.name && count(o.name) === 1; return { key: clear ? o.name! : o.id, label: `${o.name || o.type}${clear ? "" : ` at ${o.x}, ${o.y}`}${o.hidden ? " (hidden)" : ""}`, group: { door: "Doors", chest: "Chests" }[o.type as string] ?? "Other things" }; });
}

/** A short list of things with a number each. */
function Counted({ value, name, count, options, onChange, add, extra }: { value: Record<string, unknown>[]; name: string; count: string; options: Opt[]; onChange: (v: Record<string, unknown>[]) => void; add: string; extra?: (x: Record<string, unknown>, set: (p: Record<string, unknown>) => void) => ReactNode }) {
  const set = (i: number, p: Record<string, unknown>) => onChange(value.map((x, k) => (k === i ? { ...x, ...p } : x)));
  return (
    <div className="col" style={{ gap: 4 }}>
      {value.map((x, i) => (
        <div key={i} className="row nowrap" style={{ gap: 4 }}>
          <input type="number" min={1} aria-label="How many" value={Number(x[count] ?? 1)} onChange={(e) => set(i, { [count]: Math.max(1, Number(e.target.value)) })} style={{ width: 54 }} />
          <Pick className="grow" value={String(x[name] ?? "")} options={options} onChange={(v) => set(i, { [name]: v })} />
          {extra?.(x, (p) => set(i, p))}
          <button type="button" className="small ghost" aria-label="Remove" onClick={() => onChange(value.filter((_, k) => k !== i))}>✕</button>
        </div>
      ))}
      <div><button type="button" className="small" onClick={() => onChange([...value, { [name]: options[0]?.key ?? "", [count]: 1 }])}>{add}</button></div>
    </div>
  );
}
export type ItemCount = { item: string; qty?: number };
export const ItemList = ({ value, rs, onChange }: { value: ItemCount[] | undefined; rs: Ruleset; onChange: (v: ItemCount[] | undefined) => void }) =>
  <Counted value={(value ?? []) as unknown as Record<string, unknown>[]} name="item" count="qty" options={itemOpts(rs)} add="＋ Item" onChange={(v) => onChange(v.length ? v as unknown as ItemCount[] : undefined)} />;
export type CreatureCount = { key: string; count: number; perCompanion?: number };
export const CreatureList = ({ value, rs, onChange }: { value: CreatureCount[] | undefined; rs: Ruleset; onChange: (v: CreatureCount[] | undefined) => void }) =>
  <Counted value={(value ?? []) as unknown as Record<string, unknown>[]} name="key" count="count" options={creatureOpts(rs)} add="＋ Creature" onChange={(v) => onChange(v.length ? v as unknown as CreatureCount[] : undefined)}
    extra={(x, set) => <label className="row nowrap tiny muted" style={{ gap: 3 }} title="More of them for every companion along, so bigger parties aren't bored">+<input type="number" min={0} value={Number(x.perCompanion ?? 0)} onChange={(e) => set({ perCompanion: Number(e.target.value) || undefined })} style={{ width: 46 }} />each</label>} />;
export function FlagInput({ value, flags, onChange }: { value: string; flags: string[]; onChange: (v: string) => void }) {
  const bad = value.trim() ? checkExpr(value) : null;
  return <><Suggest value={value} options={flags} onChange={onChange} placeholder="has_key & !alarm" bad={!!bad} />{bad && <small style={{ color: "var(--danger)" }}>{bad}</small>}</>;
}

/** The input for one field of a condition or an action. */
export function StepInput({ spec, step, st, map, onChange }: { spec: FieldSpec; step: Record<string, unknown>; st: Stage; map?: string; onChange: (v: unknown) => void }) {
  const v = step[spec.key], s = v === undefined || v === null ? "" : String(v), doc = st.maps.find((m) => m.id === (step.map ?? map));
  const on = (x: string) => onChange(x || undefined);
  const pick = (options: Opt[], empty?: string) => <Pick value={s} options={options} onChange={on} empty={empty ?? (spec.need ? "Choose…" : "—")} />;
  switch (spec.type) {
    case "map": return pick(st.maps.map((m) => ({ key: m.id, label: m.name })), spec.need ? undefined : "Any map");
    case "area": { const bad = !!s && !!doc && !findArea(doc, s); const o = areaOpts(doc); return bad || !s || o.some((x) => x.key === s) ? pick(o, doc ? (spec.need ? undefined : "Near the party") : "Choose a map first") : pick([{ key: s, label: s }, ...o]); }
    case "object": return pick(objectOpts(doc), doc ? undefined : "Choose a map first");
    case "npc": return pick(st.npcs.map((n) => ({ key: n.id, label: n.name })));
    case "topic": return pick((st.npcs.find((n) => n.id === step.npc)?.topics ?? []).map((t) => ({ key: t.key, label: t.ask })), "Anything");
    case "lore": return pick(st.lore.map((l) => ({ key: l.id, label: l.title, group: l.visibility === "dm" ? "Secret until revealed" : "Known already" })));
    case "scene": return pick(st.quests.flatMap((q) => q.nodes.map((n) => ({ key: n.id, label: n.title, group: st.quests.length > 1 ? q.title : undefined }))));
    case "item": return pick(itemOpts(st.rs));
    case "items": return <ItemList value={v as ItemCount[]} rs={st.rs} onChange={onChange} />;
    case "coins": return <div className="row" style={{ gap: 6 }}>{st.rs.currency.map((c) => <label key={c.key} className="row nowrap small" style={{ gap: 4 }}><input type="number" min={0} style={{ width: 64 }} value={(v as Record<string, number>)?.[c.key] ?? ""} onChange={(e) => { const next = { ...(v as Record<string, number>) }; if (Number(e.target.value)) next[c.key] = Number(e.target.value); else delete next[c.key]; onChange(Object.keys(next).length ? next : undefined); }} />{c.name ?? c.key}</label>)}</div>;
    case "creature": return pick(creatureOpts(st.rs));
    case "creatures": return <CreatureList value={v as CreatureCount[]} rs={st.rs} onChange={onChange} />;
    case "what": return pick([...st.groups.map((g) => ({ key: g, label: g, group: "Groups you placed" })), ...creatureOpts(st.rs).map((c) => ({ ...c, group: "Any of a kind" }))]);
    case "group": return step.k === "spawn" ? <Suggest value={s} options={st.groups} onChange={on} placeholder="second wave" /> : pick(st.groups.map((g) => ({ key: g, label: g })), st.groups.length ? undefined : "Give creatures a group first (Maps tab)");
    case "terrain": return pick(TERRAIN.filter((t) => t.code !== 0).map((t) => ({ key: t.key, label: t.name })));
    case "trigger": return pick(st.triggers.map((t) => ({ key: t.id, label: t.name })));
    case "timer": return step.k === "timer" && "seconds" in step ? <Suggest value={s} options={st.timers} onChange={on} placeholder="tide" /> : pick(st.timers.map((t) => ({ key: t, label: t })), st.timers.length ? undefined : "No trigger starts a countdown yet");
    case "stock": return pick(stockOpts(st.rs), st.rs.survival ? undefined : "These rules have no survival part");
    case "condition": return pick(st.rs.conditions.map((c) => ({ key: c.key, label: c.name })));
    case "flags": return <ListInput value={v as string[]} onChange={(x) => onChange(x.length ? x : undefined)} placeholder="alarm_raised" />;
    case "expr": return <FlagInput value={s} flags={st.flags} onChange={on} />;
    case "text": {
      const who = st.npcs.find((n) => n.id === step.npc);
      return <Prose kind={step.k === "say" ? "line" : "narration"} name={spec.label} value={s} onChange={onChange} about={() => `${who ? `${aboutThem(who)}\n` : ""}${doc ? `It happens here: ${[step.area, doc.name].filter(Boolean).join(", ")}\n` : ""}${step.title ? `A fight breaks out: ${String(step.title)}` : ""}`} />;
    }
    case "dice": { const bad = s ? checkDice(s) : null; return <><input className="mono" value={s} onChange={(e) => onChange(e.target.value)} style={bad ? { borderColor: "var(--danger)" } : undefined} />{bad && <small style={{ color: "var(--danger)" }}>{bad}</small>}</>; }
    case "number": return <Num value={v as number | undefined} min={spec.min} max={spec.max} onChange={onChange} />;
    case "choice": case "switch": {
      const bool = typeof v === "boolean", o = spec.options ?? [], now = bool ? (v ? "on" : "off") : s || o[0]?.key || "";
      const set = (k: string) => onChange(bool ? k === "on" : k);
      return o.length <= 3 && o.map((x) => x.label).join("").length <= 22 ? <Seg value={now} onChange={set} options={o} /> : <select value={now} onChange={(e) => set(e.target.value)}>{o.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>;
    }
    default: return <input value={s} onChange={(e) => onChange(e.target.value)} />;
  }
}

const GRIDS: { key: MapDoc["grid"]; label: string }[] = [{ key: "hex", label: "Hexagons" }, { key: "square", label: "Squares" }, { key: "none", label: "Squares, no lines" }];
export function GridPick({ value, onChange }: { value: MapDoc["grid"]; onChange: (v: MapDoc["grid"]) => void }) {
  return <select aria-label="Grid" value={value} onChange={(e) => onChange(e.target.value as MapDoc["grid"])}>{GRIDS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}</select>;
}
