// Your turn: your card, what's left of it, and everything you can do, with
// the reason whenever something isn't possible right now.

import { useEffect, useMemo, useState } from "react";
import { attackEdge, cellsApart, checkTarget, clearLine, isDown, maxRange, weaponSpec, type Fighter, type Ruleset, type SheetAction, type SheetResource } from "@tta/engine";
import { HeroCard } from "../../../components/HeroCard.tsx";
import { ActionTip, Tip } from "../../../components/Tip.tsx";
import { assetUrl } from "../../../lib/api.ts";
import { controls, verdict, type Turn } from "../../../lib/play.ts";
import type { Send, TableState } from "../../../lib/table.ts";

export interface Aim { action: SheetAction; picked: string[]; slotLevel?: number }

/** What a click on the map means while aiming, and how the tokens are marked. */
export function aimMarks(s: TableState, t: Turn, aim: Aim): Record<string, "ok" | "no" | "picked"> {
  const out: Record<string, "ok" | "no" | "picked"> = {};
  if (aim.action.target === "point") return out;
  for (const f of t.all) out[f.id] = aim.picked.includes(f.id) ? "picked" : targetOk(s, t, aim.action, f).ok ? "ok" : "no";
  return out;
}
export function targetOk(s: TableState, t: Turn, a: SheetAction, f: Fighter): { ok: boolean; reason?: string } {
  if (a.target === "foe" && f.id === t.me.id) return { ok: false, reason: "Not yourself." };
  return checkTarget(s.ruleset!, t.me, a, f, { clear: clearLine(s.map!, t.me, f) });
}
export function aimShape(rs: Ruleset, t: Turn, a: SheetAction): { from: Fighter; range: number; radius: number; cone: boolean } {
  const cell = rs.grid.cellDistance;
  return { from: t.me, range: Math.floor((a.target === "point" ? a.area?.cone ? a.area.radius : a.range ?? 30 : maxRange(a)) / cell), radius: a.target === "point" && !a.effect.teleport ? Math.round((a.area?.radius ?? cell) / cell) : 0, cone: !!a.area?.cone };
}
export const needsTarget = (a: SheetAction) => a.target === "foe" || a.target === "ally" || a.target === "any" || a.target === "point";

export function TurnHud({ s, t, send, aim, setAim }: { s: TableState; t: Turn; send: Send; aim: Aim | null; setAim: (a: Aim | null) => void }) {
  const rs = s.ruleset!, { turn, ch, sheet } = t;
  const mine = controls(s, ch);
  const [group, setGroup] = useState("all");
  const unit = rs.grid.unit;
  useEffect(() => { setGroup("all"); }, [turn.tokenId, turn.round]);

  const groups = useMemo(() => {
    const actions = sheet.actions.filter((a) => a.slot !== "reaction");
    return [...(rs.turn?.slots ?? []).filter((x) => x.key !== "reaction"), { key: "free", name: "Free", max: 0, summary: "Costs nothing but the moment.", color: "#9aa7b5" }]
      .map((slot) => ({ slot, actions: actions.filter((a) => a.slot === slot.key) })).filter((g) => g.actions.length);
  }, [sheet, rs]);
  const use = (a: SheetAction) => {
    if (needsTarget(a)) setAim({ action: a, picked: [] });
    else { setAim(null); send({ t: "pc.act", charId: ch.id, action: a.key }); }
  };
  const left = (slot: string) => (turn.slots[slot] ?? 0) + turn.extra.filter((x) => x.slot === slot).length;
  const anythingLeft = mine && !turn.deathSave && groups.some((g) => g.slot.key !== "free" && g.actions.some((a) => verdict(rs, t, a).ok && (!needsTarget(a) || a.target !== "foe" || t.all.some((f) => f.side === "foe" && !isDown(f) && targetOk(s, t, a, f).ok))));
  const move = Math.max(0, turn.move);

  if (!mine) return (
    <div className="turn-hud waiting floating"><span className="pulse">●</span> <b>{ch.name}</b> is deciding what to do{ch.playedBy ? ` (${s.room?.members.find((m) => m.id === ch.playedBy)?.name ?? "another player"})` : ""}…</div>
  );

  return (
    <div className="turn-hud" role="region" aria-label={`${ch.name}'s turn`}>
      <div className="th-card"><HeroCard ch={ch} rs={rs} sheet={sheet} size="small" active /></div>
      <div className="th-main">
        <div className="th-top">
          <div className="th-title">{ch.kind === "companion" ? `${ch.name}'s turn` : "Your turn"}</div>
          <div className="th-slots">
            {(rs.turn?.slots ?? []).filter((x) => x.key !== "reaction").map((slot) => {
              const n = left(slot.key);
              return (
                <Tip key={slot.key} content={<><b>{slot.name}</b><div>{slot.summary}</div><div className="muted small">{n > 0 ? `${n} left this turn` : "Used this turn"}</div></>}>
                  <span className={`slot-pip${n > 0 ? " on" : ""}`} style={{ "--c": slot.color } as React.CSSProperties}><i />{slot.name}{n > 1 ? ` ×${n}` : ""}</span>
                </Tip>
              );
            })}
            {turn.attacks > 0 && <span className="badge accent">{turn.attacks} more attack{turn.attacks > 1 ? "s" : ""}</span>}
            <Tip content={<><b>{rs.turn?.moveName ?? "Movement"}</b><div>Click a glowing space on the map to go there. You can move, act, and then move on.</div></>}>
              <span className="move-bar"><span>👣 {move}/{turn.moveMax} {unit}</span><i style={{ width: `${Math.min(1, move / Math.max(1, turn.moveMax)) * 100}%` }} /></span>
            </Tip>
          </div>
          <span className="grow" />
          <Resources list={sheet.resources} />
        </div>

        {turn.deathSave ? (
          <DeathSave t={t} send={send} />
        ) : aim ? (
          <AimBar s={s} t={t} aim={aim} setAim={setAim} send={send} />
        ) : (
          <>
            {groups.length > 1 && <div className="th-filter">
              <button className={group === "all" ? "active" : ""} onClick={() => setGroup("all")}>Everything</button>
              {groups.map((g) => <button key={g.slot.key} className={group === g.slot.key ? "active" : ""} onClick={() => setGroup(g.slot.key)} style={{ "--c": g.slot.color } as React.CSSProperties}><i />{g.slot.name}</button>)}
              <span className="muted tiny th-hint">Hover over anything to see what it does.</span>
            </div>}
            <div className="th-actions">
              {groups.filter((g) => group === "all" || group === g.slot.key).map((g) => (
                <div key={g.slot.key} className="th-group" style={{ "--c": g.slot.color } as React.CSSProperties}>
                  <div className="th-group-name">{g.slot.name}</div>
                  <div className="th-tiles">
                    {g.actions.map((a) => {
                      const v = verdict(rs, t, a);
                      const r = a.cost && sheet.resources.find((x) => x.key === a.cost!.resource);
                      return (
                        <Tip key={a.key} content={<ActionTip a={a} rs={rs} reason={v.ok ? undefined : v.reason} />}>
                          <button className={`act-tile${v.ok ? "" : " off"}${a.source === "common" ? " mini" : ""}`} aria-disabled={!v.ok} onClick={() => v.ok && use(a)}>
                            <span className="at-icon">{a.icon ?? "◆"}</span>
                            <span className="at-text"><b>{a.name}</b><small>{v.ok ? a.numbers || (a.level === 0 ? "cantrip" : a.level ? `level ${a.level}` : "") : v.reason}</small></span>
                            {r && <span className="at-uses" title={`${r.left} of ${r.uses} left`}>{r.left}/{r.uses}</span>}
                          </button>
                        </Tip>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="th-end">
        <button className={anythingLeft ? "" : "primary"} disabled={turn.deathSave === "pending"} onClick={() => { setAim(null); send({ t: "turn.end" }); }}>End turn</button>
        {anythingLeft && <small className="muted">You can still act</small>}
        <button className="small ghost" onClick={() => { if (confirm("Run from this fight? You fall back, and the foes stay where they are.")) send({ t: "fight.flee" }); }}>Run away</button>
      </div>
    </div>
  );
}

export function Resources({ list }: { list: SheetResource[] }) {
  const shown = list.filter((r) => r.uses > 0 && r.uses < 50);
  if (!shown.length) return null;
  return (
    <div className="res-list">
      {shown.map((r) => (
        <Tip key={r.key} content={<><b>{r.name}</b><div>{r.summary}</div><div className="muted small">{r.left} of {r.uses} left. {RECHARGE[r.recharge]}</div></>}>
          <span className="res"><span>{r.name}</span>{r.uses <= 6 ? <span className="pips">{Array.from({ length: r.uses }, (_, i) => <i key={i} className={i < r.left ? "on" : ""} />)}</span> : <b>{r.left}/{r.uses}</b>}</span>
        </Tip>
      ))}
    </div>
  );
}
const RECHARGE: Record<string, string> = { turn: "Comes back every turn.", fight: "Comes back for each fight.", short: "Comes back after any rest.", long: "Comes back after a long rest." };

function AimBar({ s, t, aim, setAim, send }: { s: TableState; t: Turn; aim: Aim; setAim: (a: Aim | null) => void; send: Send }) {
  const rs = s.ruleset!, a = aim.action, max = a.targets ?? 1;
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setAim(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [setAim]);
  const go = (targets: string[]) => { send({ t: "pc.act", charId: t.ch.id, action: a.key, targets, slotLevel: aim.slotLevel }); setAim(null); };
  const levels = a.level && (a.effect.perSlot || a.effect.countPerSlot) ? t.sheet.resources.filter((r) => /^slot\d$/.test(r.key) && Number(r.key.slice(4)) >= a.level! && r.left > 0).map((r) => Number(r.key.slice(4))) : [];
  const list = t.all.filter((f) => (a.target === "foe" ? f.side === "foe" : a.target === "ally" ? f.side === "party" : true) && (f.side === "party" || !isDown(f)))
    .map((f) => ({ f, v: targetOk(s, t, a, f), d: cellsApart(t.me.grid, t.me, f) * rs.grid.cellDistance })).sort((x, y) => Number(y.v.ok) - Number(x.v.ok) || x.d - y.d);
  return (
    <div className="aim-bar">
      <div className="row nowrap" style={{ alignItems: "flex-start" }}>
        <span className="tip-icon">{a.icon ?? "◆"}</span>
        <div className="grow"><b>{a.name}</b> <span className="muted small">{a.numbers}</span><div className="small muted">{a.target === "point" ? "Click a spot on the map. The red area shows who it catches." : max > 1 ? `Pick up to ${max}, here or on the map.` : "Pick who it's for, here or on the map."}</div></div>
        <button className="small" onClick={() => setAim(null)}>Cancel</button>
      </div>
      {levels.length > 1 && <div className="row small" style={{ gap: 6 }}>Spend a slot of level {levels.map((l) => <button key={l} className={`small${(aim.slotLevel ?? levels[0]) === l ? " active" : ""}`} onClick={() => setAim({ ...aim, slotLevel: l })}>{l}</button>)}<span className="muted">Higher is stronger.</span></div>}
      {a.target !== "point" && (
        <div className="aim-list">
          {list.map(({ f, v, d }) => {
            const edge = v.ok && a.weapon && f.side === "foe" && rs.style === "rpg" ? attackEdge(rs, t.me, f, weaponSpec(a, t.sheet), t.all) : null;
            return (
              <button key={f.id} disabled={!v.ok} className={aim.picked.includes(f.id) ? "active" : ""} title={v.reason} onClick={() => {
                if (max <= 1) return go([f.id]);
                setAim({ ...aim, picked: aim.picked.includes(f.id) ? aim.picked.filter((x) => x !== f.id) : [...aim.picked, f.id].slice(-max) });
              }}>
                <b>{f.id === t.me.id ? `${f.name} (you)` : f.name}</b>
                <small>{v.ok ? `${f.hp}/${f.maxHp} · ${d} ${rs.grid.unit}${edge && edge.state !== "normal" ? ` · ${edge.state}` : ""}` : v.reason}</small>
              </button>
            );
          })}
          {!list.some((x) => x.v.ok) && <div className="small" style={{ color: "var(--warn)" }}>Nobody is in reach. Move closer first, or pick something else.</div>}
        </div>
      )}
      {max > 1 && <button className="small primary" disabled={!aim.picked.length} onClick={() => go(aim.picked)}>Use it on {aim.picked.length || "…"}</button>}
    </div>
  );
}

function DeathSave({ t, send }: { t: Turn; send: Send }) {
  const d = t.ch.deathSaves;
  const pips = (n: number, tone: string) => Array.from({ length: 3 }, (_, i) => <i key={i} className="save-pip" style={{ background: i < n ? tone : undefined }} />);
  return (
    <div className="death-save">
      <div className="grow"><b>{t.ch.name} is down and holding on.</b><div className="small muted">Each turn, roll a d20: 10 or more is a success. Three successes and you're stable; three failures and you die. A 20 puts you back on your feet, and any healing does too.</div></div>
      <div className="small"><div>Holding on {pips(d.success, "var(--good)")}</div><div>Slipping {pips(d.fail, "var(--danger)")}</div></div>
      <button className="primary" disabled={t.turn.deathSave !== "pending"} onClick={() => send({ t: "pc.deathsave", charId: t.ch.id })}>Roll to hold on</button>
    </div>
  );
}

/** "It hits you: use Shield?" */
export function ReactionPrompt({ s, send }: { s: TableState; send: Send }) {
  const p = s.prompt;
  const [, tick] = useState(0);
  useEffect(() => { if (!p) return; const i = setInterval(() => tick((x) => x + 1), 500); return () => clearInterval(i); }, [p?.id]);
  const ch = p && s.party.find((c) => c.id === p.charId);
  if (!p || !ch || !controls(s, ch)) return null;
  const left = Math.max(0, Math.ceil((p.until - Date.now()) / 1000));
  const answer = (key: string | null) => send({ t: "pc.react", id: p.id, key });
  return (
    <div className="react-prompt" role="alertdialog" aria-label="Reaction">
      <div className="row nowrap"><b className="grow">⚡ React?</b><span className="muted small">{left} s</span></div>
      <div>{p.text}</div>
      {p.options.map((o) => <button key={o.key} className="react-option" onClick={() => answer(o.key)}><b>{o.name}</b><small>{o.summary}</small></button>)}
      <button className="ghost" onClick={() => answer(null)}>Let it happen</button>
      <div className="small muted">You get one reaction between your turns, so save it if this blow doesn't matter.</div>
    </div>
  );
}

/** Who's up now and who's next, along the top of the map. */
export function FightBar({ s }: { s: TableState }) {
  const init = s.room!.initiative;
  if (!s.room?.fight || !init.entries.length) return null;
  return (
    <div className="fight-bar">
      <div className="fb-title">{s.room.fight.title}<small>Round {init.round}</small></div>
      {init.entries.map((e, i) => {
        const tk = s.map?.tokens.find((x) => x.id === e.tokenId);
        const foe = !tk?.charId, down = typeof tk?.hp === "number" && tk.hp <= 0;
        const def = tk?.monster ? s.ruleset?.bestiary?.find((b) => b.key === tk.monster) : undefined;
        return (
          <Tip key={e.id} content={<><b>{e.name}</b><div className="small muted">Initiative {e.value}{down ? " · down" : ""}</div>{def && <div>{def.summary}</div>}{tk?.hp !== undefined && <div className="small">{tk.hp}/{tk.maxHp} {s.ruleset?.progression?.hpName ?? "HP"}</div>}<States s={s} id={e.tokenId} /></>}>
            <div className={`fb-one${i === init.turn ? " now" : ""}${foe ? " foe" : ""}${down ? " down" : ""}`}>
              {tk?.image ? <img src={assetUrl(tk.image)} alt="" /> : <span>{e.name.slice(0, 2)}</span>}
              {tk?.maxHp ? <i style={{ width: `${Math.max(0, (tk.hp ?? 0) / tk.maxHp) * 100}%` }} /> : null}
            </div>
          </Tip>
        );
      })}
    </div>
  );
}

/** Conditions and lasting effects on a token, explained. */
export function States({ s, id }: { s: TableState; id?: string | null }) {
  const t = s.map?.tokens.find((x) => x.id === id);
  if (!t) return null;
  const conds = (t.conditions ?? []).map((c) => s.ruleset?.conditions.find((x) => x.key === c) ?? { key: c, name: c, summary: "" });
  const all = [...conds, ...(t.effects ?? [])];
  if (!all.length) return null;
  return <div className="col" style={{ gap: 3, marginTop: 4 }}>{all.map((c) => <div key={c.key} className="small"><b style={{ color: "var(--warn)" }}>{c.name}</b> {c.summary}</div>)}</div>;
}
