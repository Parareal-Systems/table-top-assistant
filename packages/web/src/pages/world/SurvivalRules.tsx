// The survival part of a rule set: the camp's supplies and tracks, what can be
// built and made, packs, weather and nights. Any kind of game can have one.

import { checkExpr, dropStock, withSurvival, type BuildDef, type RecipeDef, type Ruleset, type SupplyDef, type SurvivalDef, type TrackDef } from "@tta/engine";
import { Field } from "../../components/ui.tsx";
import { Num, Pick, StockInput, itemOpts } from "./stage.tsx";

const keyFor = (name: string, taken: string[]) => { const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "thing"; let k = base; for (let i = 2; taken.includes(k); i++) k = `${base}-${i}`; return k; };

export function Survival({ rs, set }: { rs: Ruleset; set: (r: Ruleset) => void }) {
  const s = rs.survival;
  if (!s) return (
    <div className="card col">
      <h3 style={{ margin: 0 }}>Survival</h3>
      <p className="muted" style={{ margin: 0 }}>A camp with food, water and fuel that run down every day, packs that fill up, weather, and things to build. The party eats from the stores at home, and from its own packs on the road. Without it, nobody goes hungry.</p>
      <div><button className="primary" onClick={() => set(withSurvival(rs))}>Add survival to these rules</button></div>
      <p className="muted small" style={{ margin: 0 }}>It starts with the supplies, conditions and things to carry of Frontier Survival, and all of it can be changed.</p>
    </div>
  );
  const up = (p: Partial<SurvivalDef>) => set({ ...rs, survival: { ...s, ...p } }), conds = rs.conditions.map((c) => ({ key: c.key, label: c.name })), skills = rs.skills.map((k) => ({ key: k.key, label: k.name }));
  const at = <T,>(l: T[] | undefined, i: number, p: Partial<T>): T[] => (l ?? []).map((x, k) => (k === i ? { ...x, ...p } : x)), cut = <T,>(l: T[] | undefined, i: number): T[] => (l ?? []).filter((_, k) => k !== i);
  const taken = ["people", ...s.supplies.map((x) => x.key), ...(s.tracks ?? []).map((x) => x.key)], names = ["people", ...(s.builds ?? []).map((b) => `built_${b.key.replace(/[^A-Za-z0-9]+/g, "_")}`)];
  const supply = (i: number, p: Partial<SupplyDef>) => up({ supplies: at(s.supplies, i, p) }), track = (i: number, p: Partial<TrackDef>) => up({ tracks: at(s.tracks, i, p) }), build = (i: number, p: Partial<BuildDef>) => up({ builds: at(s.builds, i, p) }), recipe = (i: number, p: Partial<RecipeDef>) => up({ recipes: at(s.recipes, i, p) });
  const icon = (v: string | undefined, on: (v: string | undefined) => void) => <input aria-label="Icon" value={v ?? ""} maxLength={4} style={{ width: 46, textAlign: "center" }} onChange={(e) => on(e.target.value || undefined)} />;
  const gone = (on: () => void) => <button className="small ghost" aria-label="Remove" onClick={on}>✕</button>;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="card row" style={{ alignItems: "flex-end" }}>
        <Field label="The place is called" className="grow"><input value={s.camp} onChange={(e) => up({ camp: e.target.value })} /></Field>
        <Field label="People there"><Num width={90} min={0} value={s.people} onChange={(v) => up({ people: v ?? 0 })} /></Field>
        <button className="danger" onClick={() => { if (confirm("Take survival out of these rules? Conditions and items stay.")) { const { survival: _s, ...rest } = rs; set(rest); } }}>Take it out</button>
      </div>

      <div className="card col">
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>Supplies</h3><button className="small" onClick={() => up({ supplies: [...s.supplies, { key: keyFor("New supply", taken), name: "New supply", start: 10 }] })}>＋ Supply</button></div>
        <p className="muted small" style={{ margin: 0 }}>“A day” is a formula over {names.map((n, i) => <span key={n}>{i ? ", " : ""}<code>{n}</code></span>)}. What's built counts as 1, and below zero it's made. “Each” is what a traveller needs a day from their own pack.</p>
        {s.supplies.map((x, i) => { const bad = x.daily ? checkExpr(x.daily) : null; return (
          <div key={x.key} className="tstep">
            <div className="row nowrap" style={{ alignItems: "flex-end" }}>{icon(x.icon, (v) => supply(i, { icon: v }))}<Field label="Name" className="grow"><input value={x.name} onChange={(e) => supply(i, { name: e.target.value })} /></Field><Field label="At first"><Num width={80} min={0} value={x.start} onChange={(v) => supply(i, { start: v ?? 0 })} /></Field><Field label="Each"><Num width={64} min={0} value={x.each} onChange={(v) => supply(i, { each: v || undefined })} /></Field>{gone(() => set(dropStock(rs, x.key)))}</div>
            <Field label="A day" hint={bad ?? undefined}><input className="mono" value={x.daily ?? ""} style={bad ? { borderColor: "var(--danger)" } : undefined} onChange={(e) => supply(i, { daily: e.target.value || undefined })} placeholder="ceil(people / 4)" /></Field>
            <div className="row nowrap"><Field label="Without it they are"><Pick value={x.short?.condition} empty="As before" options={conds} onChange={(v) => supply(i, { short: { ...x.short, condition: v || undefined } })} /></Field><Field label="What's said then" className="grow"><input value={x.short?.text ?? ""} onChange={(e) => supply(i, { short: { ...x.short, text: e.target.value || undefined } })} /></Field></div>
            <Field label="And this changes"><StockInput value={x.short?.change} rs={rs} onChange={(v) => supply(i, { short: { ...x.short, change: v } })} /></Field>
          </div>
        ); })}
      </div>

      <div className="card col">
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>Tracks</h3><button className="small" onClick={() => up({ tracks: [...(s.tracks ?? []), { key: keyFor("New track", taken), name: "New track", start: 0, max: 6 }] })}>＋ Track</button></div>
        <p className="muted small" style={{ margin: 0 }}>They go up and down with what happens, such as morale or threat. Something happens at the bad end.</p>
        {s.tracks?.map((x, i) => (
          <div key={x.key} className="tstep">
            <div className="row nowrap" style={{ alignItems: "flex-end" }}>{icon(x.icon, (v) => track(i, { icon: v }))}<Field label="Name" className="grow"><input value={x.name} onChange={(e) => track(i, { name: e.target.value })} /></Field><Field label="At first"><Num width={72} min={0} value={x.start} onChange={(v) => track(i, { start: v ?? 0 })} /></Field><Field label="Up to"><Num width={72} min={1} max={100} value={x.max} onChange={(v) => track(i, { max: v ?? 1 })} /></Field>{gone(() => set(dropStock(rs, x.key)))}</div>
            <div className="row small"><label className="check"><input type="checkbox" checked={!!x.good} onChange={(e) => track(i, { good: e.target.checked || undefined })} /> High is good</label><label className="check"><input type="checkbox" checked={x.resets === "map"} onChange={(e) => track(i, { resets: e.target.checked ? "map" : undefined })} /> Starts over on another map</label></div>
            <div className="row nowrap"><Field label={`At ${x.good ? 0 : x.max}`} className="grow"><input value={x.end?.text ?? ""} placeholder="Nothing happens by itself" onChange={(e) => track(i, { end: e.target.value ? { to: x.good ? Math.ceil(x.max / 2) : 0, ...x.end, text: e.target.value } : undefined })} /></Field>{x.end && <Field label="Then it's"><Num width={72} min={0} max={x.max} value={x.end.to ?? x.start} onChange={(v) => track(i, { end: { ...x.end!, to: v ?? 0 } })} /></Field>}</div>
            {x.end && <Field label="And this changes"><StockInput value={x.end.change} rs={rs} onChange={(v) => track(i, { end: { ...x.end!, change: v } })} /></Field>}
          </div>
        ))}
      </div>

      <div className="grid two" style={{ alignItems: "start" }}>
        <div className="card col">
          <div className="row"><h3 className="grow" style={{ margin: 0 }}>To build</h3><button className="small" onClick={() => up({ builds: [...(s.builds ?? []), { key: keyFor("New building", (s.builds ?? []).map((b) => b.key)), name: "New building", summary: "", cost: {} }] })}>＋ Building</button></div>
          {s.builds?.map((x, i) => (
            <div key={x.key} className="tstep">
              <div className="row nowrap" style={{ alignItems: "flex-end" }}>{icon(x.icon, (v) => build(i, { icon: v }))}<Field label="Name" className="grow"><input value={x.name} onChange={(e) => build(i, { name: e.target.value })} /></Field>{gone(() => up({ builds: cut(s.builds, i), recipes: s.recipes?.map((r) => (r.needs === x.key ? { ...r, needs: undefined } : r)) }))}</div>
              <Field label="What it's for" hint={`In the formulas above it's ${names[i + 1]}`}><input value={x.summary} onChange={(e) => build(i, { summary: e.target.value })} /></Field>
              <Field label="Costs"><StockInput value={x.cost} rs={rs} onChange={(v) => build(i, { cost: v ?? {} })} /></Field>
              <Field label="Changes at once"><StockInput value={x.change} rs={rs} onChange={(v) => build(i, { change: v })} /></Field>
            </div>
          ))}
        </div>
        <div className="col">
          <div className="card col">
            <div className="row"><h3 className="grow" style={{ margin: 0 }}>To take and make</h3><button className="small" disabled={!rs.items.length} onClick={() => up({ recipes: [...(s.recipes ?? []), { key: keyFor("recipe", (s.recipes ?? []).map((r) => r.key)), item: rs.items[0]!.key, cost: {} }] })}>＋ Recipe</button></div>
            {s.recipes?.map((x, i) => (
              <div key={x.key} className="tstep">
                <div className="row nowrap" style={{ alignItems: "flex-end" }}><Field label="Item" className="grow"><Pick value={x.item} options={itemOpts(rs)} onChange={(v) => v && recipe(i, { item: v })} /></Field><Field label="How many"><Num width={64} min={1} value={x.qty ?? 1} onChange={(v) => recipe(i, { qty: v && v > 1 ? v : undefined })} /></Field><Field label="Only with"><Pick value={x.needs} empty="Nothing" options={(s.builds ?? []).map((b) => ({ key: b.key, label: b.name }))} onChange={(v) => recipe(i, { needs: v || undefined })} /></Field>{gone(() => up({ recipes: cut(s.recipes, i) }))}</div>
                <Field label="Costs"><StockInput value={x.cost} rs={rs} onChange={(v) => recipe(i, { cost: v ?? {} })} /></Field>
              </div>
            ))}
          </div>
          <div className="card col">
            <h3 style={{ margin: 0 }}>On the road</h3>
            <div className="row nowrap"><Field label="Room in a pack" className="grow" hint="A formula over the hero's stats. Empty: nobody counts."><input className="mono" value={s.carry?.slots ?? ""} onChange={(e) => up({ carry: e.target.value ? { over: conds[0]?.key ?? "", ...s.carry, slots: e.target.value } : undefined })} /></Field>{s.carry && <Field label="Too full"><Pick value={s.carry.over} options={conds} onChange={(v) => v && up({ carry: { ...s.carry!, over: v } })} /></Field>}</div>
            <div className="row nowrap"><Field label="The weather turns on" hint="or less, on every journey"><Num width={72} min={0} value={s.weather?.on ?? 0} onChange={(v) => up({ weather: { die: "1d6", events: [], ...s.weather, on: v ?? 0 } })} /></Field><Field label="of"><input className="mono" style={{ width: 72 }} value={s.weather?.die ?? "1d6"} onChange={(e) => up({ weather: { on: 1, events: [], ...s.weather, die: e.target.value } })} /></Field><Field label="Worn gear with this tag helps" className="grow"><input value={s.weather?.gear ?? ""} onChange={(e) => up({ weather: { die: "1d6", on: 1, events: [], ...s.weather, gear: e.target.value || undefined } })} /></Field></div>
            {s.weather?.events.map((e, i) => { const ev = (p: Partial<typeof e>) => up({ weather: { ...s.weather!, events: at(s.weather!.events, i, p) } }); return (
              <div key={i} className="tstep">
                <div className="row nowrap" style={{ alignItems: "flex-end" }}><Field label="What happens" className="grow"><input value={e.text} onChange={(x) => ev({ text: x.target.value })} /></Field>{gone(() => up({ weather: { ...s.weather!, events: cut(s.weather!.events, i) } }))}</div>
                <div className="row nowrap"><Field label="Roll" className="grow"><Pick value={e.skill} options={skills} onChange={(v) => v && ev({ skill: v })} /></Field><Field label="Against"><Num width={72} min={1} max={40} value={e.dc} onChange={(v) => ev({ dc: v ?? 8 })} /></Field><Field label="Or be" className="grow"><Pick value={e.condition} options={conds} onChange={(v) => v && ev({ condition: v })} /></Field></div>
              </div>
            ); })}
            <div><button className="small" disabled={!skills.length || !conds.length} onClick={() => up({ weather: { die: "1d6", on: 1, ...s.weather, events: [...(s.weather?.events ?? []), { text: "The weather turns.", skill: skills[0]!.key, dc: 8, condition: conds[0]!.key }] } })}>＋ Weather</button></div>
            <div className="row nowrap"><Field label="A safe night heals" hint="Dice. Empty: everything."><input className="mono" style={{ width: 90 }} value={s.nights?.safe ?? ""} onChange={(e) => up({ nights: { ...s.nights, safe: e.target.value || undefined } })} /></Field><Field label="A night in the open heals"><input className="mono" style={{ width: 90 }} value={s.nights?.open?.heal ?? ""} placeholder="0" onChange={(e) => up({ nights: { ...s.nights, open: { ...s.nights?.open, heal: e.target.value || undefined } } })} /></Field></div>
          </div>
        </div>
      </div>
    </div>
  );
}
