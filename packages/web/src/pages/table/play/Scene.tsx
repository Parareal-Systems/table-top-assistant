// Where the story stands: the scene, who's here, what you can try, and the
// ways on.

import { buildSheet, campOf, checkMod, shortName } from "@tta/engine";
import { Tip } from "../../../components/Tip.tsx";
import { Avatar } from "../../../components/ui.tsx";
import { assetUrl } from "../../../lib/api.ts";
import { checkChance, controls, inParty, signed } from "../../../lib/play.ts";
import type { Send, TableState } from "../../../lib/table.ts";
import { CampStrip } from "./Camp.tsx";
import type { SceneCheck } from "../../../lib/types.ts";

export function Scene({ s, send, onTalk, onCamp }: { s: TableState; send: Send; onTalk: (id: string) => void; onCamp: () => void }) {
  const rs = s.ruleset;
  const quest = s.quests.find((q) => q.state.status === "active") ?? s.quests.find((q) => q.state.status === "complete") ?? s.quests[0];
  if (!rs || !quest) return null;
  if (quest.state.status === "draft" || !quest.state.current.length) return <div className="scene"><h3>{quest.title}</h3><p className="small">{quest.summary}</p>{s.room?.lead && <button className="primary" onClick={() => send({ t: "quest.start", questId: quest.id })}>Begin</button>}</div>;
  const fight = !!s.room?.fight, party = inParty(s).filter((c) => !c.dead), able = party.filter((c) => controls(s, c) && c.hp > 0);
  const here = s.npcs.filter((n) => n.here);
  const nodes = quest.nodes.filter((n) => quest.state.current.includes(n.id));
  const turn = rs.turn;
  const hurt = party.some((c) => { const x = buildSheet(rs, c); return x.hp < x.maxHp || x.resources.some((r) => r.left < r.uses); });
  return (
    <div className="scene">
      <CampStrip s={s} onOpen={onCamp} />
      {nodes.map((n) => {
        const fights = n.encounter as { title: string } | undefined;
        return (
          <div key={n.id}>
            <div className="sc-quest">{quest.title}</div>
            <h3>{n.title}</h3>
            <details open={!fight} key={`${n.id}${fight}`}><summary className="tiny muted">The scene</summary><p className="sc-text">{n.text}</p></details>
            {here.length > 0 && <div className="sc-people">{here.map((p) => <button key={p.id} disabled={fight} onClick={() => onTalk(p.id)} title={p.role}><Avatar name={p.name} src={p.token ? assetUrl(p.token) : p.portrait ? assetUrl(p.portrait) : undefined} size={34} /><span>Talk to {shortName(p.name)}{p.ask?.some((a) => !a.done) ? <i className="sc-new" title="They have something to tell you" /> : null}</span></button>)}</div>}
            {!!n.checks?.length && !fight && <div className="sc-block"><div className="sc-label">Things to try</div>{(n.checks as SceneCheck[]).map((k) => {
              const skill = rs.skills.find((x) => x.key === k.skill);
              return (
                <div key={k.id} className="sc-check">
                  <Tip content={<><b>{k.label}</b>{k.hint && <div>{k.hint}</div>}<div className="small muted">A {skill?.name ?? k.skill} roll{rs.turn?.resolution.check === "move" ? "" : ` against ${k.dc}`}. Each of you gets one go.</div></>}><span tabIndex={0}><b>{k.label}</b> <span className="muted small nowrap">{skill?.name ?? k.skill}</span></span></Tip>
                  <div className="row" style={{ gap: 5 }}>{able.map((c) => {
                    const mod = checkMod(buildSheet(rs, c), k.skill), chance = checkChance(rs, mod, k.dc), tried = k.tried?.includes(c.id);
                    return <Tip key={c.id} content={tried ? `${c.name} has already tried. Someone else might manage it.` : <><b>{c.name} tries</b><div>Rolls with {signed(mod)}{chance !== null ? `, about ${chance}% likely to come off` : ""}.</div></>}><button className="small" disabled={tried} onClick={() => send({ t: "node.check", nodeId: n.id, checkId: k.id, charId: c.id })}>🎲 {shortName(c.name)} {signed(mod)}{chance !== null && !tried ? <small className="muted"> {chance}%</small> : tried ? " ✗" : ""}</button></Tip>;
                  })}</div>
                </div>
              );
            })}</div>}
            {fights && !fight && <button className="sc-fight" disabled={!able.length} onClick={() => send({ t: "fight.start", nodeId: n.id })}>⚔ {fights.title}</button>}
          </div>
        );
      })}
      {quest.state.status === "complete" && <div className="sc-end">✦ The end of this story. Your heroes keep their levels and their things: save the party file from the Party tab.</div>}
      {!fight && s.room?.retry?.map((r) => <button key={r.id} className="sc-fight" disabled={!able.length} onClick={() => send({ t: "trigger.retry", id: r.id })}>⚔ Face them again: {r.title}</button>)}
      {!fight && !!quest.options?.length && <div className="sc-block"><div className="sc-label">Where next?</div>{quest.options.map((o) => <button key={o.from + o.to + o.label} className="sc-option" disabled={!s.room?.lead || !party.length} onClick={() => send({ t: "quest.advance", questId: quest.id, to: o.to, from: o.from })}>{o.label || "Go on"}<span>›</span></button>)}{!s.room?.lead && <div className="tiny muted">The DM decides when you move on.</div>}</div>}
      {!fight && party.length > 0 && turn && <div className="row sc-rest" style={{ gap: 6 }}>
        {turn.shortRest && <Tip content={<><b>{cap(turn.shortRest.name)}</b><div>{turn.shortRest.summary}</div></>}><button className="small" disabled={!hurt} onClick={() => send({ t: "party.rest", kind: "short" })}>☕ {cap(turn.shortRest.name)}</button></Tip>}
        {rs.survival ? <Tip content={<><b>{s.room?.safe ? `A night at ${rs.survival.camp}` : "A night in the open"}</b><div>{turn.longRest.summary}</div></>}><button className="small" onClick={() => send({ t: "party.rest", kind: "long", day: s.world && campOf(rs, s.world)?.day })}>🌙 {s.room?.safe ? "Sleep until morning" : "Make camp here"}</button></Tip>
        : <Tip content={<><b>{cap(turn.longRest.name)}</b><div>{turn.longRest.summary}</div>{!s.room?.safe && <div className="small" style={{ color: "var(--warn)" }}>Not here: you need somewhere safe.</div>}</>}><button className="small" disabled={!s.room?.safe || !hurt} onClick={() => send({ t: "party.rest", kind: "long" })}>🌙 {cap(turn.longRest.name)}</button></Tip>}
      </div>}
    </div>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
