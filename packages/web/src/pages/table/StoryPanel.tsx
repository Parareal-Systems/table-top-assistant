// Quests, lore and rules reference at the table.

import { useState } from "react";
import { availableEdges } from "@tta/engine";
import { Seg } from "../../components/ui.tsx";
import type { Send, TableState } from "../../lib/table.ts";
import { NODE_COLORS } from "../world/QuestsTab.tsx";

export function StoryPanel({ s, send, dm, solo }: { s: TableState; send: Send; dm: boolean; solo: boolean }) {
  const [view, setView] = useState<"quests" | "lore" | "rules">("quests");
  const [q, setQ] = useState("");
  const flags = s.world?.flags ?? [];
  const canSteer = dm || solo;
  return (
    <div className="col" style={{ gap: 12 }}>
      <Seg value={view} onChange={setView} options={[{ key: "quests", label: "Quests" }, { key: "lore", label: "Lore" }, { key: "rules", label: "Rules" }]} />
      {view === "quests" && (
        <>
          {!s.quests.length && <div className="muted small">No quests yet.</div>}
          {s.quests.map((quest) => {
            const here = quest.nodes.filter((n) => quest.state.current.includes(n.id));
            const choices = dm && quest.state.status === "active" ? availableEdges(quest, flags) : [];
            return (
              <div key={quest.id} className="card col" style={{ gap: 6 }}>
                <div className="row"><b className="grow">{quest.title}</b><span className={`badge ${quest.state.status === "active" ? "good" : ""}`}>{quest.state.status}</span></div>
                {quest.summary && dm && <div className="muted small">{quest.summary}</div>}
                {quest.state.status === "draft" && canSteer && <button className="small primary" onClick={() => send({ t: "quest.start", questId: quest.id })}>Begin this quest</button>}
                {here.map((n) => (
                  <div key={n.id} className="col" style={{ gap: 2, borderLeft: `3px solid ${NODE_COLORS[n.type]}`, paddingLeft: 8 }}>
                    <div><b>{n.title}</b></div>
                    {n.text && <div className="small">{n.text}</div>}
                    {dm && n.dmNotes && <div className="small muted">DM: {n.dmNotes}</div>}
                  </div>
                ))}
                {choices.map(({ edge, open, error }) => {
                  const to = quest.nodes.find((n) => n.id === edge.to);
                  if (!open && !dm) return null;
                  return (
                    <button key={edge.id} className="small" disabled={!open && !dm} style={{ justifyContent: "flex-start", height: "auto", padding: "6px 10px", whiteSpace: "normal", textAlign: "left", opacity: open ? 1 : 0.6 }}
                      title={!open ? `Needs ${edge.condition}${error ? ` (${error})` : ""}. As DM you can force it.` : ""}
                      onClick={() => send({ t: "quest.advance", questId: quest.id, to: edge.to, from: edge.from, force: !open })}>
                      → {edge.label || to?.title}{!open ? ` 🔒 ${edge.condition}` : ""}
                    </button>
                  );
                })}
                {!dm && quest.state.status !== "draft" && quest.nodes.filter((n) => quest.state.visited.includes(n.id) && !quest.state.current.includes(n.id)).length > 0 && (
                  <details className="small"><summary className="muted">So far</summary>{quest.nodes.filter((n) => quest.state.visited.includes(n.id) && !quest.state.current.includes(n.id)).map((n) => <div key={n.id}>· {n.title}</div>)}</details>
                )}
              </div>
            );
          })}
          {dm && (
            <div className="card col" style={{ gap: 6 }}>
              <h4 style={{ margin: 0 }}>Story flags</h4>
              <div className="row" style={{ gap: 4 }}>
                {flags.map((f) => <span key={f} className="chip mono">{f}<button onClick={() => send({ t: "flags.set", flags: flags.filter((x) => x !== f) })}>✕</button></span>)}
                {!flags.length && <span className="muted small">None set.</span>}
              </div>
              <form className="row nowrap" onSubmit={(e) => { e.preventDefault(); const v = (new FormData(e.currentTarget).get("flag") as string).trim().replace(/[^\w.]/g, "_"); if (v) send({ t: "flags.set", flags: [...flags, v] }); e.currentTarget.reset(); }}>
                <input name="flag" className="mono" placeholder="met_the_priest" /><button className="small" type="submit">Set</button>
              </form>
            </div>
          )}
        </>
      )}
      {view === "lore" && (
        <>
          <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          {s.lore.filter((l) => !q || `${l.title} ${l.body}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.title.localeCompare(b.title)).map((l) => (
            <details key={l.id} className="card" style={{ padding: "8px 12px" }}>
              <summary><b>{l.title}</b> <span className="muted small">{l.category}</span> {l.visibility === "dm" && <span className="badge bad">DM</span>}</summary>
              <p className="small" style={{ whiteSpace: "pre-wrap", marginTop: 8 }}>{l.body}</p>
              {dm && <button className="small" onClick={() => send({ t: "lore.reveal", loreId: l.id, reveal: l.visibility === "dm" })}>{l.visibility === "dm" ? "Reveal to players" : "Make DM-only"}</button>}
            </details>
          ))}
        </>
      )}
      {view === "rules" && s.ruleset && (
        <>
          <input placeholder="Search the rules" value={q} onChange={(e) => setQ(e.target.value)} />
          {s.ruleset.rules.filter((r) => !q || `${r.title} ${r.body}`.toLowerCase().includes(q.toLowerCase())).map((r) => (
            <details key={r.id} className="card" style={{ padding: "8px 12px" }}>
              <summary><b>{r.title}</b> <span className="muted small">{r.category}</span></summary>
              <p className="small" style={{ whiteSpace: "pre-wrap", marginTop: 8 }}>{r.body}</p>
            </details>
          ))}
          {s.ruleset.conditions.filter((c) => !q || `${c.name} ${c.summary}`.toLowerCase().includes(q.toLowerCase())).map((c) => (
            <details key={c.key} className="card" style={{ padding: "8px 12px" }}>
              <summary><b>{c.name}</b> <span className="muted small">condition</span></summary>
              <p className="small" style={{ marginTop: 8 }}>{c.summary}</p>
            </details>
          ))}
        </>
      )}
    </div>
  );
}
