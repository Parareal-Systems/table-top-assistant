// Before the story: who's ready, who's still at the mirror, and the button that
// starts it. Anyone who turns up later makes their hero then.

import { buildSheet } from "@tta/engine";
import { HeroCard } from "../../../components/HeroCard.tsx";
import { backend } from "../../../lib/backend.ts";
import { toast } from "../../../lib/store.ts";
import { inParty, myHero } from "../../../lib/play.ts";
import { gear } from "../../../lib/session.ts";
import type { Send, TableState } from "../../../lib/table.ts";

export function invite(s: TableState): void {
  const id = s.room!.id;
  void navigator.clipboard?.writeText(`${location.origin}/#/t/${id}`).then(() => toast(`Link copied. Or tell them the code: ${id}`, "good"), () => toast(`The code is ${id}`));
}

export function waitingFor(s: TableState): string[] {
  const set = new Set(inParty(s).map((c) => c.playedBy));
  return s.room!.members.filter((m) => m.online && m.role === "player" && !set.has(m.id)).map((m) => m.name);
}

export function Lobby({ s, send }: { s: TableState; send: Send }) {
  const r = s.room!, rs = s.ruleset!, party = inParty(s), mine = myHero(s), waiting = waitingFor(s), lead = !!r.lead;
  const { pictures } = gear(s.resources), onItsWay = (id: string) => pictures && ["queued", "running"].includes(s.painting[id]?.status ?? ""), painting = party.some((c) => onItsWay(c.id));
  return (
    <div className="hero-pick lobby">
      <div className="hp-inner">
        <div className="hp-head">
          <div><div className="muted small">{s.world?.tagline}</div><h1>{s.world?.name}</h1><p className="muted">{waiting.length ? `Still getting ready: ${waiting.join(", ")}.` : party.length ? "Everyone here is ready." : "Waiting for heroes."}{!backend().here && " Friends can join with the code, now or once the story is under way."}</p></div>
          {!backend().here && <button className="hp-own" onClick={() => invite(s)} title="Click to copy a link"><span className="mono">{r.id}</span><span><b>Invite friends</b><small>Copy a link to this table</small></span></button>}
        </div>
        <div className="hp-cards">
          {party.map((c) => <HeroCard key={c.id} ch={c} rs={rs} active={c.id === mine?.id} footer={<span className="small muted">{r.members.find((m) => m.id === c.playedBy)?.name ?? buildSheet(rs, c).className}{onItsWay(c.id) ? " · picture on its way" : " · ready"}</span>} />)}
          {waiting.map((n) => <div key={n} className="hero-card full waiting-card"><div className="hc-art"><div className="hc-none">…</div></div><div className="hc-sub">{n} is getting ready</div></div>)}
        </div>
        <div className="row" style={{ justifyContent: "center", gap: 12 }}>
          {mine && <button onClick={() => send({ t: "pc.unready", charId: mine.id })}>Change my hero</button>}
          {lead ? <button className="primary big" disabled={!party.length} onClick={() => send({ t: "lobby.begin" })}>{waiting.length ? "Begin without them" : "Begin the story"}</button> : <span className="muted">The story starts when the person running the table says so.</span>}
        </div>
        {lead && waiting.length > 0 && <p className="small muted" style={{ textAlign: "center" }}>Anyone who isn't ready can finish their hero while you play, and join when they're done.</p>}
        {painting && <p className="small muted" style={{ textAlign: "center" }}>A picture is still being painted. The voices wake up once it's done.</p>}
      </div>
    </div>
  );
}
