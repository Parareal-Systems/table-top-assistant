// Triggers: "when all of this is true, do that", as in the old map editors.
// The list reads as plain sentences; the forms come from the engine, so a new
// kind of condition or action needs no work here.

import { useEffect, useMemo, useState } from "react";
import { DO_STEPS, TERRAIN, WHEN_STEPS, blankStep, checkTriggers, sayTrigger, type StepSpec, type Trigger, type TriggerDo, type TriggerWhen, type World } from "@tta/engine";
import { BringIn } from "../../components/BringIn.tsx";
import { Busy, Field, Loading, Seg } from "../../components/ui.tsx";
import { post, put } from "../../lib/api.ts";
import { useGear } from "../../lib/session.ts";
import { toast } from "../../lib/store.ts";
import { Pick, StepInput, useStage, type Stage } from "./stage.tsx";

const newId = () => `tr${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Foes already standing on that map, as a group. */
const near = (st: Stage, map: string) => st.maps.find((m) => m.id === map)?.tokens.find((t) => t.group && t.side !== "friend")?.group;

/** Starting points for the things people want most. */
const RECIPES: { key: string; name: string; about: string; make: (st: Stage, at: { map: string; area: string }) => Pick_ }[] = [
  { key: "ambush", name: "Ambush", about: "Someone steps into a location, and a fight breaks out.", make: (st, at) => ({ name: `Ambush${at.area ? ` at ${at.area}` : ""}`, when: [{ k: "area", map: at.map, area: at.area, who: "any" }], do: [{ k: "narrate", text: "" }, { k: "fight", title: "Ambush!", ...(near(st, at.map) ? { group: near(st, at.map) } : { monsters: [{ key: st.rs.bestiary?.[0]?.key ?? "", count: 2, perCompanion: 1 }], area: at.area || undefined }), xp: 50 }] }) },
  { key: "wave", name: "Reinforcements", about: "More of them turn up in the second round of a fight.", make: (st, at) => ({ name: "Reinforcements", map: at.map, when: [{ k: "round", n: 2 }], do: [{ k: "spawn", map: at.map, area: at.area || undefined, creature: st.rs.bestiary?.[0]?.key ?? "", count: 2, group: "second wave" }] }) },
  { key: "cleared", name: "Reward for clearing", about: "A whole group is beaten, and something good happens.", make: (st) => ({ name: "All clear", when: [{ k: "beaten", what: st.groups[0] ?? st.rs.bestiary?.[0]?.key ?? "" }], do: [{ k: "narrate", text: "" }, { k: "give", xp: 50 }] }) },
  { key: "door", name: "Secret door", about: "Opening one thing shows another that was hidden.", make: (_st, at) => ({ name: "A hidden door", when: [{ k: "opened", map: at.map, object: "" }], do: [{ k: "narrate", text: "Stone grinds on stone, somewhere behind the wall." }, { k: "object", map: at.map, object: "", to: "shown" }] }) },
  { key: "clock", name: "Race against time", about: "A countdown everyone can see, and what happens at zero.", make: (st, at) => ({ name: "The clock runs out", when: [{ k: "timer", timer: "countdown" }], do: [{ k: "narrate", text: "" }, { k: "harm", dice: "1d6", text: "Too slow!" }], also: [{ name: "Start the clock", when: [{ k: "scene", scene: st.quests[0]?.nodes[0]?.id ?? "", is: "here" }], do: [{ k: "timer", timer: "countdown", seconds: 300, label: "Time left" }], map: at.map || undefined }] }) },
  { key: "talk", name: "After a talk", about: "Somebody tells the party something, and the story moves.", make: (st) => ({ name: "After the talk", when: [{ k: "npc", npc: st.npcs[0]?.id ?? "", is: "talked" }], do: [{ k: "flags", set: ["talked"] }] }) },
];
type Part = Partial<Trigger> & { when: TriggerWhen[]; do: TriggerDo[] };
type Pick_ = Part & { also?: Part[] };
const full = (p: Part): Trigger => { const { also: _a, ...rest } = p as Pick_; return { id: newId(), name: "New trigger", on: true, ...rest }; };

export function TriggersTab({ world, sub, onWorld }: { world: World; sub?: string; onWorld: (w: World) => void }) {
  const saved = useMemo(() => world.triggers ?? [], [world]);
  const [list, setList] = useState<Trigger[]>(saved);
  const [sel, setSel] = useState<string | null>(saved[0]?.id ?? null);
  const [adding, setAdding] = useState(false), [bringing, setBringing] = useState(false), [again, setAgain] = useState(0), { drafts } = useGear();
  const [q, setQ] = useState("");
  const st = useStage(world, list, again);
  useEffect(() => setList(saved), [saved]);
  // "new~map~location" comes from the map editor
  const at = useMemo(() => { const [k, map = "", area = ""] = (sub ?? "").split("~").map(decodeURIComponent); return k === "new" ? { map, area } : null; }, [sub]);
  useEffect(() => { if (at) setAdding(true); else if (sub && saved.some((t) => t.id === sub)) setSel(sub); }, [sub]);
  const bad = useMemo(() => {
    if (!st) return null;
    const of = (ts: Trigger[]) => checkTriggers({ maps: st.maps.map((m) => ({ id: m.id, doc: m })), npcs: st.npcs, lore: st.lore, scenes: st.quests.flatMap((x) => x.nodes), triggers: ts, rs: st.rs, terrain: TERRAIN });
    const all = of(list), mine = (t: Trigger, l: string[]) => l.filter((x) => x.startsWith(`trigger "${t.name || t.id}": `)).map((x) => x.slice(x.indexOf('": ') + 3));
    return new Map(list.map((t) => [t.id, { errors: mine(t, all.errors), warnings: mine(t, all.warnings) }]));
  }, [st, list]);
  if (!st) return <Loading what="triggers" />;
  const dirty = JSON.stringify(list) !== JSON.stringify(saved), cur = list.find((t) => t.id === sel), up = (t: Trigger) => setList(list.map((x) => (x.id === t.id ? t : x)));
  const add = (p: Pick_) => { const made = [...(p.also ?? []), p].map(full); setList([...list, ...made]); setSel(made.at(-1)!.id); setAdding(false); };
  const blank = { map: at?.map || st.maps[0]?.id || "", area: at?.area ?? "" };
  const shown = list.filter((t) => !q || JSON.stringify([t.name, sayTrigger(t, st.names)]).toLowerCase().includes(q.toLowerCase()));
  const save = async () => { onWorld(await put<World>(`/api/worlds/${world.id}/triggers`, { triggers: list })); toast("Triggers saved", "good"); };
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row">
        <button className="primary" onClick={() => setAdding(true)}>New trigger</button>
        <button disabled={dirty} title={dirty ? "Save the triggers first" : "From another world or a bundle"} onClick={() => setBringing(true)}>Bring in…</button>
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} />
        <span className="muted small grow">Triggers run by themselves at the table, with or without a DM. Each looks at how things stand, and goes off when its conditions turn true.</span>
        <Busy className="primary" disabled={!dirty} onClick={save}>Save</Busy>
        {dirty && <button onClick={() => setList(saved)}>Undo all</button>}
      </div>
      <div className="grid" style={{ gridTemplateColumns: "minmax(280px, 400px) 1fr", gap: 14, alignItems: "start" }}>
        <div className="col" style={{ gap: 8 }}>
          {!list.length && <div className="card col small muted"><b>No triggers yet.</b><span>Start with a recipe. An ambush takes a location on a map, a creature, and one click.</span></div>}
          {shown.map((t) => {
            const s = sayTrigger(t, st.names), b = bad?.get(t.id);
            return (
              <div key={t.id} role="button" tabIndex={0} className={`card hover tr-card${t.id === sel ? " active" : ""}${t.on ? "" : " off"}`} onClick={() => setSel(t.id)} onKeyDown={(e) => { if (e.key === "Enter") setSel(t.id); }}>
                <div className="row nowrap" style={{ gap: 8 }}>
                  <input type="checkbox" checked={t.on} title={t.on ? "On from the start" : "Off until a trigger or the DM turns it on"} onClick={(e) => e.stopPropagation()} onChange={(e) => up({ ...t, on: e.target.checked })} />
                  <b className="grow ellipsis">{t.name}</b>
                  {t.repeat && <span title="Goes off every time">↻</span>}
                  {!!b?.errors.length && <span className="badge bad" title={b.errors.join("\n")}>{b.errors.length} to fix</span>}
                </div>
                <div className="small"><span className="tr-when">{s.when}</span></div>
                <div className="small muted">{s.do.length ? `${s.do.slice(0, 3).join("; then ")}${s.do.length > 3 ? `; and ${s.do.length - 3} more` : ""}` : "does nothing yet"}</div>
              </div>
            );
          })}
        </div>
        {cur ? <Editor key={cur.id} t={cur} st={st} problems={bad?.get(cur.id)} onChange={up}
          onCopy={() => { const c = { ...structuredClone(cur), id: newId(), name: `${cur.name} (copy)` }; const i = list.indexOf(cur); setList([...list.slice(0, i + 1), c, ...list.slice(i + 1)]); setSel(c.id); }}
          onMove={(by) => { const i = list.indexOf(cur), n = [...list]; n.splice(i, 1); n.splice(Math.max(0, i + by), 0, cur); setList(n); }}
          onDelete={() => { setList(list.filter((x) => x.id !== cur.id)); setSel(list.find((x) => x.id !== cur.id)?.id ?? null); }} /> : <div className="card muted">Choose a trigger, or make a new one.</div>}
      </div>
      {bringing && <BringIn world={world} kind="triggers" onClose={() => setBringing(false)} onDone={(b) => { onWorld(b.world); setAgain(again + 1); if (b.made.triggers) setSel(b.made.triggers[0]!); }} />}
      {adding && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setAdding(false); }}>
          <div className="modal wide" role="dialog" aria-modal="true" aria-label="A new trigger">
            <div className="modal-head"><h2 className="grow">A new trigger{blank.area ? ` for ${blank.area}` : ""}</h2><button className="ghost icon" aria-label="Close" onClick={() => setAdding(false)}>✕</button></div>
            <div className="modal-body col" style={{ gap: 14 }}>
              {drafts && <FromWords world={world} area={blank.area} onMade={(t) => { setList([...list, t]); setSel(t.id); setAdding(false); }} />}
              <div className="grid" style={{ gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
              {RECIPES.map((r) => <button key={r.key} className="recipe" onClick={() => add(r.make(st, blank))}><b>{r.name}</b><span className="muted small">{r.about}</span></button>)}
              <button className="recipe" onClick={() => add({ when: blank.area ? [{ k: "area", map: blank.map, area: blank.area, who: "any" }] : [], do: [] })}><b>Empty</b><span className="muted small">Choose the conditions and actions yourself.</span></button>
            </div></div>
          </div>
        </div>
      )}
    </div>
  );
}

/** "When they open the box, the dead wake up": the storyteller finds the conditions and actions for it. */
function FromWords({ world, area, onMade }: { world: World; area: string; onMade: (t: Trigger) => void }) {
  const [say, setSay] = useState("");
  return (
    <div className="card flat col" style={{ gap: 8 }}>
      <Field label="Say what should happen, and when" hint="The storyteller picks the conditions and actions from what's in this world. It knows the triggers, maps and people you've saved. You can change everything after.">
        <textarea autoFocus rows={2} value={say} onChange={(e) => setSay(e.target.value)} placeholder={area ? `When somebody walks into ${area}, the lights go out and three skeletons attack` : "When they open the old chest, the dead wake up"} />
      </Field>
      <div><Busy className="primary" disabled={!say.trim()} onClick={async () => {
        const r = await post<{ trigger: Trigger; problems: string[] }>(`/api/worlds/${world.id}/triggers/draft`, { request: say });
        onMade(r.trigger);
        toast(r.problems.length ? "It's a start, but some of it needs fixing. See what's marked ✕" : "Here it is. Look it over, then save", r.problems.length ? "info" : "good");
      }}>✨ Make the trigger</Busy></div>
    </div>
  );
}

function Editor({ t, st, problems, onChange, onCopy, onMove, onDelete }: { t: Trigger; st: Stage; problems?: { errors: string[]; warnings: string[] }; onChange: (t: Trigger) => void; onCopy: () => void; onMove: (by: number) => void; onDelete: () => void }) {
  const s = sayTrigger(t, st.names), map = t.map ?? st.maps[0]?.id;
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="card col">
        <div className="row nowrap">
          <Field label="Name (only you see it)" className="grow"><input value={t.name} onChange={(e) => onChange({ ...t, name: e.target.value })} /></Field>
          <div className="row nowrap" style={{ alignSelf: "flex-end", gap: 4 }}>
            <button className="small ghost" title="Earlier in the list" onClick={() => onMove(-1)}>↑</button><button className="small ghost" title="Later in the list" onClick={() => onMove(1)}>↓</button>
            <button className="small" onClick={onCopy}>Copy</button><button className="small danger" onClick={onDelete}>Delete</button>
          </div>
        </div>
        <div className="row" style={{ gap: 16 }}>
          <label className="check small"><input type="checkbox" checked={t.on} onChange={(e) => onChange({ ...t, on: e.target.checked })} /> On from the start</label>
          <Seg value={t.repeat ? "each" : "once"} onChange={(v) => onChange({ ...t, repeat: v === "each" || undefined })} options={[{ key: "once", label: "Once" }, { key: "each", label: "Every time" }]} />
          <label className="row nowrap small" style={{ gap: 6 }}><span style={{ whiteSpace: "nowrap" }}>Only on</span> <Pick value={t.map} empty="any map" options={st.maps.map((m) => ({ key: m.id, label: m.name }))} onChange={(v) => onChange({ ...t, map: v || undefined })} /></label>
        </div>
        {!!problems?.errors.length && <div className="small" style={{ color: "var(--danger)" }}>{problems.errors.map((e) => <div key={e}>✕ {e}</div>)}</div>}
        {!!problems?.warnings.length && <div className="small" style={{ color: "var(--warn)" }}>{problems.warnings.map((e) => <div key={e}>⚠ {e}</div>)}</div>}
      </div>

      <div className="card col tr-part">
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>When</h3>{t.when.length > 1 && <Seg value={t.any ? "any" : "all"} onChange={(v) => onChange({ ...t, any: v === "any" || undefined })} options={[{ key: "all", label: "All are true" }, { key: "any", label: "Any one is" }]} />}</div>
        {!t.when.length && <p className="muted small" style={{ margin: 0 }}>With no conditions, it goes off as the story begins.</p>}
        {t.when.map((w, i) => <Step key={i} step={w as unknown as Record<string, unknown>} specs={WHEN_STEPS} st={st} map={map} not onChange={(x) => onChange({ ...t, when: t.when.map((y, k) => (k === i ? x as unknown as TriggerWhen : y)) })} onRemove={() => onChange({ ...t, when: t.when.filter((_, k) => k !== i) })} />)}
        <Add specs={WHEN_STEPS} label="＋ Add a condition" onAdd={(spec) => onChange({ ...t, when: [...t.when, blankStep<TriggerWhen>(spec, { map })] })} />
      </div>

      <div className="card col tr-part">
        <h3 style={{ margin: 0 }}>Do</h3>
        {t.do.map((d, i) => <Step key={i} n={i + 1} step={d as unknown as Record<string, unknown>} specs={DO_STEPS} st={st} map={map} onChange={(x) => onChange({ ...t, do: t.do.map((y, k) => (k === i ? x as unknown as TriggerDo : y)) })} onRemove={() => onChange({ ...t, do: t.do.filter((_, k) => k !== i) })}
          onMove={(by) => { const n = [...t.do], [x] = n.splice(i, 1); n.splice(Math.max(0, i + by), 0, x!); onChange({ ...t, do: n }); }} />)}
        <Add specs={DO_STEPS} label="＋ Add an action" onAdd={(spec) => onChange({ ...t, do: [...t.do, blankStep<TriggerDo>(spec, { map })] })} />
      </div>

      <div className="card col small">
        <div><b>{s.when}:</b>{s.do.length ? <ol style={{ margin: "4px 0 0", paddingLeft: 20 }}>{s.do.map((x, i) => <li key={i}>{x}</li>)}</ol> : " nothing yet."}</div>
        <Field label="Notes to yourself"><input value={t.notes ?? ""} onChange={(e) => onChange({ ...t, notes: e.target.value || undefined })} /></Field>
      </div>
    </div>
  );
}

function Step({ step, specs, st, map, n, not, onChange, onRemove, onMove }: { step: Record<string, unknown>; specs: StepSpec[]; st: Stage; map?: string; n?: number; not?: boolean; onChange: (s: Record<string, unknown>) => void; onRemove: () => void; onMove?: (by: number) => void }) {
  const spec = specs.find((s) => s.k === step.k);
  const set = (key: string, v: unknown) => { const next = { ...step, [key]: v }; if (v === undefined) delete next[key]; if (key === "map") { delete next.area; delete next.object; } if (key === "npc") delete next.topic; onChange(next); };
  return (
    <div className="tstep">
      <div className="row nowrap" style={{ gap: 8 }}>
        {n && <span className="tstep-n">{n}</span>}
        <b className="grow" title={spec?.help}>{spec?.label ?? String(step.k)}</b>
        {not && <label className="check tiny" title="True when this is not so"><input type="checkbox" checked={!!step.not} onChange={(e) => set("not", e.target.checked || undefined)} /> not</label>}
        {onMove && <><button className="small ghost" title="Earlier" onClick={() => onMove(-1)}>↑</button><button className="small ghost" title="Later" onClick={() => onMove(1)}>↓</button></>}
        <button className="small ghost" aria-label="Remove" onClick={onRemove}>✕</button>
      </div>
      {spec?.help && <div className="tiny muted">{spec.help}</div>}
      <div className="tstep-fields">
        {spec?.fields.map((f) => {
          if (f.type === "topic" && !st.npcs.find((x) => x.id === step.npc)?.topics?.length) return null;
          const wide = ["text", "items", "creatures", "coins"].includes(f.type);
          return <div key={f.key} className={`field${wide ? " wide" : ""}`}>{f.label && <span>{f.label}</span>}<StepInput spec={f} step={step} st={st} map={map} onChange={(v) => set(f.key, v)} />{f.hint && <small>{f.hint}</small>}</div>;
        })}
      </div>
    </div>
  );
}

function Add({ specs, label, onAdd }: { specs: StepSpec[]; label: string; onAdd: (s: StepSpec) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) return <div><button className="small" onClick={() => setOpen(true)}>{label}</button></div>;
  return (
    <div className="tstep-menu">
      {[...new Set(specs.map((s) => s.group))].map((g) => <div key={g}><div className="sc-label">{g}</div>{specs.filter((s) => s.group === g).map((s) => <button key={s.k} className="small ghost" title={s.help} onClick={() => { onAdd(s); setOpen(false); }}>{s.label}</button>)}</div>)}
      <button className="small ghost" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(false)}>Cancel</button>
    </div>
  );
}
