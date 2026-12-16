import { buildSheet } from "@tta/engine";
import { Avatar, Dot } from "../../components/ui.tsx";
import { assetUrl, pickFile } from "../../lib/api.ts";
import { inParty } from "../../lib/play.ts";
import { toast } from "../../lib/store.ts";
import type { Send, TableState } from "../../lib/table.ts";

export function PartyPanel({ s, send, dm }: { s: TableState; send: Send; dm: boolean }) {
  const r = s.room!;
  const init = r.initiative;
  const party = inParty(s);
  return (
    <div className="col" style={{ gap: 14 }}>
      {!!s.ruleset?.classes?.length && (
        <div className="card col" style={{ gap: 8 }}>
          <h4 style={{ margin: 0 }}>The party</h4>
          {!party.length && <div className="muted small">Nobody has picked a hero yet.</div>}
          {party.map((c) => { const sheet = buildSheet(s.ruleset!, c); return (
            <div key={c.id} className="row nowrap"><Avatar name={c.name} src={c.token ? assetUrl(c.token) : undefined} size={38} /><div className="grow" style={{ minWidth: 0 }}><b className="ellipsis">{c.name}</b><div className="tiny muted">{sheet.subtitle} · {sheet.hp}/{sheet.maxHp} {sheet.hpName.toLowerCase()} · {c.inventory.length} things</div></div><span className="muted tiny">{c.kind === "companion" ? "companion" : r.members.find((m) => m.id === c.playedBy)?.name ?? ""}</span></div>
          ); })}
          <div className="row" style={{ gap: 6 }}>
            <button className="small" disabled={!party.length} onClick={() => send({ t: "party.export" })} title="One JSON file with every player: level, skills, features, items and coin">⬇ Save party file</button>
            <button className="small" disabled={!!r.fight} onClick={() => void pickFile(".json,application/json").then((f) => { if (!f) return; try { send({ t: "party.import", file: JSON.parse(f.data) }); } catch { toast("That isn't a party file", "error"); } })}>⬆ Load party file</button>
          </div>
          <div className="tiny muted">Levels, skills and items are kept in the app as you play. The file is a readable copy you can edit, share or bring to another table.</div>
        </div>
      )}
      <div className="card col" style={{ gap: 6 }}>
        <h4 style={{ margin: 0 }}>At the table</h4>
        {r.members.map((m) => (
          <div key={m.id} className="row nowrap">
            <Dot tone={m.online ? "good" : "off"} />
            <span className="swatch" style={{ background: m.color, borderRadius: "50%", width: 12, height: 12 }} />
            <span className="grow ellipsis">{m.name}{m.id === s.you?.id ? " (you)" : ""}</span>
            <span className="muted small">{m.role === "dm" ? "DM" : m.role === "spectator" ? "screen" : ""}</span>
            {dm && m.id !== s.you?.id && <button className="small ghost" title="Remove from the table" onClick={() => { if (confirm(`Remove ${m.name} from the table?`)) send({ t: "members.kick", memberId: m.id }); }}>✕</button>}
          </div>
        ))}
      </div>
      <div className="card col" style={{ gap: 6 }}>
        <div className="row"><h4 className="grow" style={{ margin: 0 }}>Initiative {init.entries.length ? `· round ${init.round}` : ""}</h4>
          {dm && <button className="small" onClick={() => send({ t: "init.roll" })} disabled={!s.map?.tokens.length} title="Rolls for every token on the map">Roll for all</button>}
        </div>
        {!init.entries.length && <div className="muted small">No fight right now.{dm ? " Put tokens on the map and roll initiative." : ""}</div>}
        {init.entries.map((e, i) => (
          <div key={e.id} className="row nowrap" style={{ padding: "4px 6px", borderRadius: 6, background: i === init.turn ? "color-mix(in oklab, var(--teal) 22%, transparent)" : undefined }}>
            <span className="mono" style={{ width: 28, textAlign: "right" }}>{e.value}</span>
            <span className="grow ellipsis">{i === init.turn ? "▶ " : ""}{e.name}</span>
            {dm && <input type="number" value={e.value} style={{ width: 60, height: 26 }} onChange={(ev) => {
              const entries = init.entries.map((x) => (x.id === e.id ? { ...x, value: Number(ev.target.value) } : x)).sort((a, b) => b.value - a.value);
              send({ t: "init.set", entries });
            }} />}
            {dm && <button className="small ghost" onClick={() => send({ t: "init.set", entries: init.entries.filter((x) => x.id !== e.id) })}>✕</button>}
          </div>
        ))}
        {dm && init.entries.length > 0 && (
          <div className="row">
            <button className="small" onClick={() => send({ t: "init.prev" })}>‹ Back</button>
            <button className="small primary" onClick={() => send({ t: "init.next" })}>Next turn ›</button>
            <span className="grow" />
            <button className="small ghost" onClick={() => send({ t: "init.clear" })}>End the fight</button>
          </div>
        )}
      </div>
    </div>
  );
}
