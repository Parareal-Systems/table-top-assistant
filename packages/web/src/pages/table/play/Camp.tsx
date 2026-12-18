// The camp, in games that have one: what's in store and how long it lasts, how
// people are doing, what can be built or made, and what the party can put in.

import { campOf, dailyUse, daysLeft, itemDef, lacking, shortName, type CampState, type Ruleset, type SurvivalDef } from "@tta/engine";
import { Tip } from "../../../components/Tip.tsx";
import { controls, inParty } from "../../../lib/play.ts";
import type { Send, TableState } from "../../../lib/table.ts";

const amount = (n: number | undefined) => Math.round((n ?? 0) * 10) / 10;
/** Red when it's gone by tomorrow, amber when it's getting close. */
const tone = (left: number | null, n: number) => (left === null ? (n <= 0 ? "var(--muted)" : undefined) : left < 1 ? "var(--danger)" : left <= 3 ? "var(--warn)" : undefined);

export function campHere(s: TableState): { rs: Ruleset; def: SurvivalDef; camp: CampState } | null {
  const rs = s.ruleset, def = rs?.survival, camp = rs && s.world && campOf(rs, s.world);
  return rs && def && camp ? { rs, def, camp } : null;
}

/** One line: the day, and what's running down. */
export function CampStrip({ s, onOpen }: { s: TableState; onOpen?: () => void }) {
  const here = campHere(s);
  if (!here) return null;
  const { def, camp } = here;
  return (
    <button className="camp-strip" onClick={onOpen} title={`How ${def.camp} is doing`}>
      <b>Day {camp.day}</b>
      {def.supplies.map((x) => { const left = daysLeft(def, camp, x.key), n = camp.stock[x.key] ?? 0; return <span key={x.key} style={{ color: tone(left, n) }} title={`${x.name}: ${amount(n)}${left !== null ? `, for ${left} more ${left === 1 ? "day" : "days"}` : ""}`}>{x.icon ?? x.name.slice(0, 1)} {amount(n)}</span>; })}
      {def.tracks?.map((t) => <span key={t.key} title={`${t.name}: ${amount(camp.stock[t.key])} of ${t.max}`}>{t.icon ?? t.name.slice(0, 1)} {amount(camp.stock[t.key])}</span>)}
    </button>
  );
}

const price = (def: SurvivalDef, cost: Record<string, number>) => Object.entries(cost).map(([k, n]) => `${n} ${def.supplies.find((x) => x.key === k)?.name.toLowerCase() ?? k}`).join(", ") || "nothing";

export function CampPanel({ s, send, dm }: { s: TableState; send: Send; dm: boolean }) {
  const here = campHere(s);
  if (!here) return null;
  const { rs, def, camp } = here, fight = !!s.room?.fight, home = !!s.room?.safe || dm, open = home && !fight, party = inParty(s).filter((c) => !c.dead), mine = party.filter((c) => controls(s, c)), who = mine[0] ?? (dm ? party[0] : undefined);
  const why = fight ? "After the fight" : home ? "" : `Only at ${def.camp}`;
  const bring = mine.flatMap((c) => c.inventory.filter((i) => itemDef(rs, i)?.supply && !i.equipped).map((i) => ({ c, i, worth: itemDef(rs, i)!.supply! })));
  const step = (key: string, by: number) => <button className="small ghost" aria-label={`${by > 0 ? "More" : "Less"} ${key}`} onClick={() => send({ t: "camp.set", key, by })}>{by > 0 ? "+" : "−"}</button>;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="card col" style={{ gap: 8 }}>
        <div className="row nowrap"><h4 className="grow" style={{ margin: 0 }}>{def.camp}</h4><span className="badge accent">Day {camp.day}</span><span className="row nowrap small" style={{ gap: 2 }}>{dm && step("people", -1)}{amount(camp.stock.people)} people{dm && step("people", 1)}</span></div>
        {def.supplies.map((x) => {
          const n = camp.stock[x.key] ?? 0, use = dailyUse(def, camp, x.key), left = daysLeft(def, camp, x.key);
          return (
            <div key={x.key} className="camp-row">
              <Tip content={<><b>{x.name}</b>{x.summary && <div>{x.summary}</div>}{x.each ? <div className="small muted">On the road each of you needs {x.each} a day from your own pack.</div> : null}{x.short?.condition && <div className="small muted">Without it: {rs.conditions.find((c) => c.key === x.short!.condition)?.name.toLowerCase()}.</div>}</>}><span tabIndex={0}>{x.icon} {x.name}</span></Tip>
              <span className="muted tiny grow">{use > 0 ? `−${use} a day` : use < 0 ? `+${-use} a day` : ""}</span>
              <span className="small" style={{ color: tone(left, n) }}>{left === null ? "" : left < 1 ? "not enough for tomorrow" : `${left} ${left === 1 ? "day" : "days"}`}</span>
              {dm && step(x.key, -1)}<b className="camp-n" style={{ color: tone(left, n) }}>{amount(n)}</b>{dm && step(x.key, 1)}
            </div>
          );
        })}
        {def.tracks?.map((t) => (
          <div key={t.key} className="camp-row">
            <Tip content={<><b>{t.name}: {amount(camp.stock[t.key])} of {t.max}</b>{t.summary && <div>{t.summary}</div>}</>}><span tabIndex={0}>{t.icon} {t.name}</span></Tip>
            <span className="camp-pips grow" aria-label={`${amount(camp.stock[t.key])} of ${t.max}`}>{Array.from({ length: Math.min(12, t.max) }, (_, i) => <i key={i} className={i < (camp.stock[t.key] ?? 0) ? (t.good ? "good" : "bad") : ""} />)}</span>
            {dm && step(t.key, -1)}{dm && step(t.key, 1)}
          </div>
        ))}
      </div>

      {bring.length > 0 && <div className="card col" style={{ gap: 6 }}>
        <h4 style={{ margin: 0 }}>Put into the stores</h4>
        {bring.map(({ c, i, worth }) => (
          <div key={i.id} className="row nowrap small" style={{ gap: 6 }}>
            <span className="grow ellipsis">{itemDef(rs, i)?.icon} {i.qty > 1 ? `${i.qty}× ` : ""}{i.name}{mine.length > 1 ? <span className="muted"> ({shortName(c.name)})</span> : null}</span>
            <span className="muted tiny nowrap">+{price(def, worth)}</span>
            <button className="small" disabled={!open} title={why} onClick={() => send({ t: "camp.store", charId: c.id, itemId: i.id, qty: 1 })}>One</button>
            {i.qty > 1 && <button className="small" disabled={!open} title={why} onClick={() => send({ t: "camp.store", charId: c.id, itemId: i.id, qty: i.qty })}>All</button>}
          </div>
        ))}
      </div>}

      {!!def.recipes?.length && <div className="card col" style={{ gap: 6 }}>
        <h4 style={{ margin: 0 }}>Take and make</h4>
        {def.recipes.map((r) => {
          const it = itemDef(rs, { key: r.item, name: r.item }), need = r.needs && !camp.built.includes(r.needs) ? `Needs ${def.builds?.find((b) => b.key === r.needs)?.name ?? r.needs}` : "", short = lacking(def, camp, r.cost), no = why || need || (short ? `${short} short` : "");
          return (
            <div key={r.key} className="row nowrap small" style={{ gap: 6 }}>
              <Tip className="grow" content={<><b>{r.name ?? it?.name}</b><div>{r.summary ?? it?.description}</div>{r.summary && it?.description ? <div className="small muted">{it.description}</div> : null}</>}><span tabIndex={0} className="ellipsis">{r.icon ?? it?.icon} {r.name ?? it?.name}{(r.qty ?? 1) > 1 ? ` ×${r.qty}` : ""}</span></Tip>
              <span className="muted tiny nowrap">{need || price(def, r.cost)}</span>
              <button className="small" disabled={!open || !!no || !who} title={no} onClick={() => send({ t: "camp.craft", key: r.key, charId: who!.id })}>Take</button>
            </div>
          );
        })}
        {who && <div className="tiny muted">Goes into {shortName(who.name)}'s pack.</div>}
      </div>}

      {!!def.builds?.length && <div className="card col" style={{ gap: 8 }}>
        <h4 style={{ margin: 0 }}>Build</h4>
        {def.builds.map((b) => {
          const there = camp.built.includes(b.key), short = lacking(def, camp, b.cost);
          return (
            <div key={b.key} className="row nowrap small" style={{ gap: 8, opacity: there ? .75 : 1 }}>
              <div className="grow"><b>{b.icon} {b.name}</b><div className="muted">{b.summary}</div>{!there && <div className="tiny" style={{ color: short ? "var(--warn)" : "var(--muted)" }}>Takes {price(def, b.cost)}{short ? `. You're ${short} short` : ""}</div>}</div>
              {there ? <span className="badge good">built</span> : <button className="small" disabled={!open || !!short} title={why} onClick={() => send({ t: "camp.build", key: b.key })}>Build</button>}
            </div>
          );
        })}
      </div>}
      {!home && <div className="tiny muted">The party is away. The stores run down all the same, and everybody eats from their own pack.</div>}
    </div>
  );
}
