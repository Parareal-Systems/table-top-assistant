// The whole character: the card, the bag, what they can do, and how they grow.

import { useState } from "react";
import { buildSheet, itemDef, type Character, type InventoryItem, shortName } from "@tta/engine";
import { HeroCard } from "../../../components/HeroCard.tsx";
import { ActionTip, ItemTip, Tip } from "../../../components/Tip.tsx";
import { controls, inParty, myHero, signed } from "../../../lib/play.ts";
import { gear, rests } from "../../../lib/session.ts";
import type { Send, TableState } from "../../../lib/table.ts";
import { Coins } from "./Dialogue.tsx";
import { States, Resources } from "./TurnHud.tsx";

type Part = "bag" | "actions" | "skills" | "about";

export function SheetPanel({ s, send, who, setWho, onLevel }: { s: TableState; send: Send; who: string | null; setWho: (id: string) => void; onLevel: (ch: Character) => void }) {
  const rs = s.ruleset!;
  const party = inParty(s);
  const ch = party.find((c) => c.id === who) ?? myHero(s) ?? party[0];
  const [part, setPart] = useState<Part>("bag");
  if (!ch) return <div className="muted small">Nobody has joined the party yet.</div>;
  const sheet = buildSheet(rs, ch), mine = controls(s, ch), fight = !!s.room?.fight;
  const token = s.map?.tokens.find((t) => t.charId === ch.id);
  const act = (key: string) => send({ t: "pc.act", charId: ch.id, action: key });
  return (
    <div className="col" style={{ gap: 12 }}>
      {party.length > 1 && <div className="seg wrap">{party.map((c) => <button key={c.id} className={c.id === ch.id ? "active" : ""} onClick={() => setWho(c.id)}>{shortName(c.name)}</button>)}</div>}
      {sheet.canLevel && mine && <button className="primary level-ready" disabled={fight} title={fight ? "After the fight" : ""} onClick={() => onLevel(ch)}>✦ {sheet.levelName} {sheet.level + 1} is ready: choose what you gain</button>}
      <HeroCard ch={ch} rs={rs} sheet={sheet} />
      <States s={s} id={token?.id} />
      <Resources list={sheet.resources} />
      <div className="tabs compact" role="tablist" style={{ margin: 0 }}>
        {([["bag", "Bag"], ["actions", "Can do"], ["skills", "Skills"], ["about", "About"]] as [Part, string][]).map(([k, l]) => <button key={k} role="tab" aria-selected={part === k} className={part === k ? "active" : ""} onClick={() => setPart(k)}>{l}</button>)}
      </div>
      {part === "bag" && (
        <>
          <div className="row small"><span className="grow muted">Hover over a thing to see what it is.</span><span>Purse: <Coins ch={ch} s={s} /></span></div>
          {sheet.load && <div className="col" style={{ gap: 2 }}>
            <div className="row nowrap small"><span className="grow">Pack</span><b style={{ color: sheet.load.used > sheet.load.slots ? "var(--danger)" : undefined }}>{sheet.load.used} of {sheet.load.slots}</b></div>
            <div className="progress" style={{ marginTop: 0 }}><div style={{ width: `${Math.min(1, sheet.load.used / Math.max(1, sheet.load.slots)) * 100}%`, ...(sheet.load.used > sheet.load.slots ? { background: "var(--danger)" } : {}) }} /></div>
            {sheet.load.used > sheet.load.slots && <div className="tiny" style={{ color: "var(--danger)" }}>{rs.conditions.find((c) => c.key === rs.survival!.carry!.over)?.summary ?? "That's too much to carry."}</div>}
          </div>}
          <Bag s={s} ch={ch} send={send} mine={mine} fight={fight} />
        </>
      )}
      {part === "actions" && (
        <div className="col" style={{ gap: 4 }}>
          {sheet.actions.filter((a) => a.source !== "common").map((a) => {
            const usable = mine && !fight && (a.target === "self" || a.target === "ally" || a.target === "party") && a.source !== "weapon" && a.slot !== "reaction" && (!!a.effect.heal || !!a.effect.healPool || !!a.effect.cures || !!a.effect.restore);
            return (
              <div key={a.key} className="row nowrap act-row">
                <Tip block className="grow" content={<ActionTip a={a} rs={rs} />}><span tabIndex={0} className="row nowrap" style={{ gap: 8 }}><span className="tip-icon">{a.icon ?? "◆"}</span><span style={{ minWidth: 0 }}><b>{a.name}</b><div className="tiny muted ellipsis">{[rs.turn?.slots.find((x) => x.key === a.slot)?.name ?? "Free", a.numbers].filter(Boolean).join(" · ")}</div></span></span></Tip>
                {usable && <button className="small" onClick={() => act(a.key)}>Use now</button>}
              </div>
            );
          })}
        </div>
      )}
      {part === "skills" && (
        <div className="skill-grid">
          {sheet.skills.map((k) => <Tip key={k.key} block content={<><b>{k.name} {signed(k.mod)}</b><div>{k.summary}</div><div className="small muted">{k.expert ? "Expertise: your training counts twice." : k.trained ? "You're trained in this." : "Untrained, so you go on talent alone."}</div></>}><div className={`skill${k.trained ? " trained" : ""}`} tabIndex={0}><span>{k.expert ? "★ " : k.trained ? "● " : ""}{k.name}</span><b>{signed(k.mod)}</b></div></Tip>)}
        </div>
      )}
      {part === "about" && (
        <div className="col small" style={{ gap: 8 }}>
          {sheet.features.map((f) => <div key={f.key}><b>{f.name}</b> <span className="muted tiny">{sheet.levelName} {f.level}</span><div>{f.summary}</div></div>)}
          {ch.background && <div><b>Background</b><div>{ch.background}</div></div>}
          {ch.story && <div><b>Story</b><div>{ch.story}</div></div>}
          {ch.appearance && <div className="muted">{ch.appearance}</div>}
          {mine && <label className="field"><span>Your notes</span><textarea defaultValue={ch.notes} key={ch.id} onBlur={(e) => { if (e.target.value !== ch.notes) send({ t: "pc.notes", charId: ch.id, notes: e.target.value }); }} placeholder="Names, debts, suspicions…" /></label>}
          {mine && !fight && <div className="row">{gear(s.resources).pictures && <button className="small" onClick={() => send({ t: "pc.paint", charId: ch.id })} title={rests(s.resources) ? `Needs the forge: ${rests(s.resources).toLowerCase()} for a few minutes while it paints` : "Paints a new picture"}>Paint a new picture</button>}{ch.kind === "pc" && <button className="small ghost" onClick={() => { if (confirm(`Leave ${ch.name} behind and pick someone else?`)) send({ t: "pc.leave", charId: ch.id }); }}>Play someone else</button>}</div>}
        </div>
      )}
    </div>
  );
}

function Bag({ s, ch, send, mine, fight }: { s: TableState; ch: Character; send: Send; mine: boolean; fight: boolean }) {
  const rs = s.ruleset!;
  const [open, setOpen] = useState<string | null>(null);
  const others = inParty(s).filter((c) => c.id !== ch.id);
  const list = [...ch.inventory].sort((a, b) => Number(!!b.equipped) - Number(!!a.equipped) || a.name.localeCompare(b.name));
  const it = list.find((x) => x.id === open);
  const d = it && itemDef(rs, it);
  const wears = !!d?.slot && d.slot !== undefined;
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="bag">
        {list.map((x) => {
          const def = itemDef(rs, x), color = rs.rarities.find((r) => r.key === (x.rarity ?? def?.rarity))?.color;
          return (
            <Tip key={x.id} content={<ItemTip item={x} def={def} rs={rs} />}>
              <button className={`bag-tile${x.equipped ? " worn" : ""}${open === x.id ? " on" : ""}`} style={{ "--c": color ?? "#8a7a5c" } as React.CSSProperties} onClick={() => setOpen(open === x.id ? null : x.id)} aria-label={`${x.name}${x.equipped ? ", in use" : ""}`}>
                <span className="bt-icon">{def?.icon ?? "◆"}</span><span className="bt-name">{x.name}</span>{x.qty > 1 && <span className="bt-qty">{x.qty}</span>}{x.equipped && <span className="bt-worn">●</span>}
              </button>
            </Tip>
          );
        })}
        {!list.length && <div className="muted small">Empty.</div>}
      </div>
      {it && (
        <div className="card flat col" style={{ padding: 12, gap: 8 }}>
          <ItemTip item={it} def={d} rs={rs} />
          {mine && <div className="row" style={{ gap: 6 }}>
            {wears && <button className="small" onClick={() => send({ t: "pc.equip", charId: ch.id, itemId: it.id, on: !it.equipped })}>{it.equipped ? "Put away" : d?.slot === "weapon" || d?.slot === "offhand" ? "Hold it" : "Wear it"}</button>}
            {d?.attune && <button className="small" disabled={fight} onClick={() => send({ t: "pc.attune", charId: ch.id, itemId: it.id, on: !it.attuned })}>{it.attuned ? "End attunement" : "Attune"}</button>}
            {d?.use && !fight && d.use.target !== "foe" && d.use.target !== "point" && <button className="small primary" onClick={() => {
              const a = buildSheet(rs, ch).actions.find((k) => k.itemId === it.id);
              if (a) send({ t: "pc.act", charId: ch.id, action: a.key });
            }}>Use it</button>}
            {!fight && others.map((o) => <button key={o.id} className="small" onClick={() => send({ t: "pc.give", charId: ch.id, to: o.id, itemId: it.id, qty: 1 })}>Give to {shortName(o.name)}</button>)}
            {!d?.tags?.includes("quest") && <button className="small ghost" onClick={() => { if (confirm(`Leave ${it.name} behind? You won't get it back.`)) { send({ t: "pc.drop", charId: ch.id, itemId: it.id, qty: 1 }); setOpen(null); } }}>Drop</button>}
          </div>}
          {fight && d?.use && <div className="tiny muted">In a fight you use things from the bar at the bottom, on your turn.</div>}
        </div>
      )}
    </div>
  );
}
