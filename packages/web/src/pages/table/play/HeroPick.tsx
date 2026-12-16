// "Who will you be?": ready-made heroes as cards, or start one of your own.
// Either way the next stop is the studio (Studio.tsx), to make them yours.

import { useState } from "react";
import { buildSheet, type Character, shortName } from "@tta/engine";
import { HeroCard } from "../../../components/HeroCard.tsx";
import { ItemName } from "../../../components/Tip.tsx";
import { gear } from "../../../lib/session.ts";
import type { Send, TableState } from "../../../lib/table.ts";

export const EASE = { easy: "Easy to play", medium: "A few things to juggle", involved: "Many choices each turn" };

export function HeroPick({ s, send, onSkip }: { s: TableState; send: Send; onSkip?: () => void }) {
  const rs = s.ruleset!;
  const heroes = s.party.filter((c) => c.kind === "pc" && !(c.draft && !c.draft.was)); // other people's half-made heroes aren't on offer
  const own = () => send({ t: "pc.create", character: { classKey: rs.classes?.find((c) => c.difficulty === "easy")?.key ?? rs.classes?.[0]?.key } });
  const taken = (c: Character) => { const m = s.room?.members.find((x) => x.id === c.playedBy); return m?.online && m.id !== s.you?.id ? m.name : null; };
  const [sel, setSel] = useState<string | null>(null);
  const ch = heroes.find((h) => h.id === sel) ?? heroes.find((h) => !taken(h));
  const cls = ch && rs.classes?.find((c) => c.key === ch.classKey);
  return (
    <div className="hero-pick">
      <div className="hp-inner">
        <div className="hp-head"><div><div className="muted small">{s.world?.name}</div><h1>Who will you be?</h1><p className="muted">Each comes with gear, skills and a reason to be here. Next, you can change anything about them{gear(s.resources).pictures ? ", their picture too" : ""}.</p></div><button className="hp-own" onClick={own}><span>✎</span><span><b>Make my own</b><small>A short guided build, with suggestions</small></span></button></div>
        <div className="hp-cards">
          {heroes.map((h) => <HeroCard key={h.id} ch={h} rs={rs} active={h.id === ch?.id} onClick={() => setSel(h.id)} footer={taken(h) ? <span className="badge">played by {taken(h)}</span> : undefined} />)}
        </div>
        {!heroes.length && <p className="muted" style={{ textAlign: "center" }}>There are no ready-made heroes here. Make your own: it takes a couple of minutes.</p>}
        {ch && cls && (
          <div className="hp-detail card">
            <div className="grow">
              <h2>{ch.name} <span className="muted" style={{ fontSize: 15 }}>{buildSheet(rs, ch).subtitle}</span></h2>
              <p>{ch.story || cls.summary}</p>
              <div className="row small" style={{ gap: 6 }}><span className={`badge ${cls.difficulty === "easy" ? "good" : cls.difficulty === "medium" ? "warn" : "info"}`}>{EASE[cls.difficulty]}</span><span className="muted">{cls.tagline}</span></div>
              <p className="small" style={{ marginTop: 10 }}><b>On your turn:</b> {cls.play}</p>
              <div className="small"><b>Carries:</b> {ch.inventory.map((it, i) => <span key={it.id}>{i ? ", " : ""}<ItemName item={it} rs={rs} qty={it.qty} /></span>)}</div>
            </div>
            <button className="primary big" disabled={!!taken(ch)} onClick={() => send({ t: "pc.claim", charId: ch.id })}>{ch.inParty ? "Take over" : "Choose"} {shortName(ch.name)}</button>
          </div>
        )}
        {onSkip && <button className="ghost small" onClick={onSkip}>Just look around for now</button>}
      </div>
    </div>
  );
}
