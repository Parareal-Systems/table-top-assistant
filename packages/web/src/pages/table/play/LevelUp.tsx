// The level-up guide: what you simply get, what you choose, and why you might
// pick each option. The usual pick is marked and chosen to begin with.

import { useMemo, useState } from "react";
import { buildSheet, levelPlan, type Character, type ChoiceOption, type PlannedChoice, type Ruleset } from "@tta/engine";
import { Modal } from "../../../components/ui.tsx";
import type { Send } from "../../../lib/table.ts";

export function LevelUp({ ch, rs, send, onClose }: { ch: Character; rs: Ruleset; send: Send; onClose: () => void }) {
  const plan = useMemo(() => levelPlan(rs, ch), [rs, ch.id, ch.level]);
  const sheet = useMemo(() => buildSheet(rs, ch), [rs, ch]);
  const [picks, setPicks] = useState<Record<string, string[]>>(() => Object.fromEntries(plan.choices.map((c) => [c.key, usual(c)])));
  const [hp, setHp] = useState<"average" | "roll">("average");
  const ready = plan.choices.every((c) => picks[c.key]?.length === c.pick);
  const h = plan.hp;
  return (
    <Modal wide title={`${ch.name} reaches ${plan.levelName.toLowerCase()} ${plan.level}`} onClose={onClose} footer={<>
      <span className="muted small grow">{ready ? "You can change your mind until you confirm." : "Something still needs picking."}</span>
      <button onClick={onClose}>Later</button>
      <button className="primary" disabled={!ready} onClick={() => { send({ t: "pc.level", charId: ch.id, picks, hp }); onClose(); }}>Become {plan.levelName.toLowerCase()} {plan.level}</button>
    </>}>
      <div className="level-up">
        <section>
          <h4>You get</h4>
          {plan.features.map((f) => <div key={f.key} className="lu-gain"><b>{f.name}</b><div>{f.summary}</div>{f.tip && <div className="small muted">Good to know: {f.tip}</div>}</div>)}
          {plan.growth.map((g) => <div key={g.name} className="lu-gain"><b>{g.name}: {g.from} → {g.to}</b><div className="small">{g.summary}</div></div>)}
          {plan.proficiency && <div className="lu-gain"><b>Proficiency bonus +{plan.proficiency.from} → +{plan.proficiency.to}</b><div className="small">Added to every attack, spell and skill you're trained in.</div></div>}
        </section>
        <section>
          <h4>{sheet.hpName}</h4>
          {h.kind === "flat" ? <div className="lu-gain"><b>{h.from} → {h.to}</b><div className="small">{h.to > h.from ? "You can take more punishment from now on." : "This doesn't change this time."}</div></div> : (
            <div className="row">
              <button className={`lu-opt${hp === "average" ? " on" : ""}`} onClick={() => setHp("average")}><b>Take the average: +{h.average + h.con}</b><small>No luck involved. {h.con ? `${h.average} and ${h.con} from Constitution. ` : ""}The usual choice.</small></button>
              <button className={`lu-opt${hp === "roll" ? " on" : ""}`} onClick={() => setHp("roll")}><b>Roll {h.die}{h.con ? (h.con > 0 ? ` + ${h.con}` : ` − ${-h.con}`) : ""}</b><small>Could be great, could be a 1. You can't take it back.</small></button>
            </div>
          )}
        </section>
        {plan.choices.map((c) => <Choice key={c.key} c={c} value={picks[c.key] ?? []} onChange={(v) => setPicks((p) => ({ ...p, [c.key]: v }))} />)}
      </div>
    </Modal>
  );
}

/** The picks a newcomer would be told to take. */
export function usual(c: PlannedChoice): string[] {
  const order = [...(c.recommended ?? []), ...c.options.filter((o) => o.recommended).map((o) => o.key)];
  const out: string[] = [];
  for (const k of order) if (out.length < c.pick && c.options.some((o) => o.key === k) && (c.kind === "ability" || !out.includes(k))) out.push(k);
  if (c.kind === "ability") while (out.length && out.length < c.pick) out.push(out[0]!);
  return out;
}

export function Choice({ c, value, onChange }: { c: PlannedChoice; value: string[]; onChange: (v: string[]) => void }) {
  const toggle = (o: ChoiceOption) => {
    if (value.includes(o.key)) return onChange(value.filter((k) => k !== o.key));
    onChange(c.pick === 1 ? [o.key] : value.length >= c.pick ? [...value.slice(1), o.key] : [...value, o.key]);
  };
  const full = value.length >= c.pick;
  return (
    <section>
      <div className="row"><h4 className="grow" style={{ margin: 0 }}>{c.title}</h4><span className={`badge ${value.length === c.pick ? "good" : "warn"}`}>{value.length} of {c.pick} picked</span></div>
      <p className="small muted">{c.help}</p>
      <div className="lu-grid">
        {c.options.map((o) => {
          const n = value.filter((k) => k === o.key).length;
          return c.kind === "ability" ? (
            <div key={o.key} className={`lu-opt${n ? " on" : ""}`}>
              <div className="row nowrap"><b className="grow">{o.name}{n ? ` +${n}` : ""}</b><button className="small icon" disabled={!n} onClick={() => { const i = value.indexOf(o.key); onChange(value.filter((_, k) => k !== i)); }} aria-label={`Less ${o.name}`}>−</button><button className="small icon" disabled={full} onClick={() => onChange([...value, o.key])} aria-label={`More ${o.name}`}>+</button></div>
              <small>{o.summary}</small>{o.recommended && <em>A good fit for you</em>}
            </div>
          ) : (
            <button key={o.key} className={`lu-opt${n ? " on" : ""}`} aria-pressed={!!n} onClick={() => toggle(o)}>
              <b>{o.name}</b><small>{o.summary}</small>{o.why && o.why !== o.summary && <small className="why">{o.why}</small>}{o.recommended && <em>Recommended if you're new</em>}
            </button>
          );
        })}
      </div>
    </section>
  );
}
