import { shortName } from "@tta/engine";
// Talking to NPCs. Each NPC is a Parley character: replies stream in sentence
// by sentence, voiced, and every player hears them.

import { useEffect, useRef, useState } from "react";
import { Avatar } from "../../components/ui.tsx";
import { assetUrl } from "../../lib/api.ts";
import type { Send, TableState } from "../../lib/table.ts";
import { hushed } from "../../lib/session.ts";
import { voiceName } from "../../lib/voices.ts";

export function NpcPanel({ s, send, dm, solo, talkTo, setTalkTo }: { s: TableState; send: Send; dm: boolean; solo: boolean; talkTo: string | null; setTalkTo: (id: string | null) => void }) {
  const npc = s.npcs.find((n) => n.id === talkTo);
  const [text, setText] = useState("");
  const [topic, setTopic] = useState("");
  const end = useRef<HTMLDivElement>(null);
  // talking needs the storyteller; without the voices people still write
  const resting = hushed(s.resources);
  const lines = npc ? s.log.filter((e) => e.data?.npcId === npc.id).slice(-40) : [];
  const active = s.room?.activeNpcId === npc?.id;
  const live = s.live && s.live.npcId === npc?.id && !s.live.done ? s.live : null;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines.length, live?.chunks.length]);

  if (!npc) {
    const list = [...s.npcs].sort((a, b) => Number(!!b.known) - Number(!!a.known) || a.name.localeCompare(b.name));
    return (
      <div className="col" style={{ gap: 6 }}>
        {!list.length && <div className="muted small">{dm ? "This world has no NPCs yet. Make some in the workshop." : "You haven't met anyone yet."}</div>}
        {list.map((n) => (
          <div key={n.id} className="item" onClick={() => setTalkTo(n.id)}>
            <Avatar name={n.name} src={n.portrait ? assetUrl(n.portrait) : undefined} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="ellipsis">{n.name} {s.room?.activeNpcId === n.id && <span className="badge good">talking</span>}</div>
              <div className="meta ellipsis">{[n.role, n.location].filter(Boolean).join(" · ")}</div>
            </div>
            {dm && !n.known && <span className="badge" title="Players can't see this NPC yet">unmet</span>}
          </div>
        ))}
      </div>
    );
  }

  const canOpen = dm || solo;
  return (
    <div className="col" style={{ gap: 10, height: "100%" }}>
      <div className="row nowrap">
        <button className="small ghost" onClick={() => setTalkTo(null)}>‹</button>
        <Avatar name={npc.name} src={npc.portrait ? assetUrl(npc.portrait) : undefined} size={48} />
        <div className="grow" style={{ minWidth: 0 }}>
          <b className="ellipsis">{npc.name}</b>
          <div className="muted small ellipsis">{[npc.role, npc.ancestry, npc.location].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      {npc.appearance && <div className="small muted">{npc.appearance}</div>}
      {dm && (npc.secrets || npc.motivation) && (
        <details className="small"><summary className="muted">DM notes</summary>
          {npc.motivation && <div><b>Wants:</b> {npc.motivation}</div>}
          {npc.secrets && <div><b>Secret:</b> {npc.secrets}</div>}
          {npc.voice && <div><b>Voice:</b> {voiceName(npc.voice, npc.fx)}</div>}
        </details>
      )}
      {resting && <div className="card small" style={{ borderColor: "var(--warn)" }}>{s.resources?.transition ? "The table is switching modes. Conversations come back in a moment." : "The storyteller rests while the forge burns. Conversations come back with table mode."}</div>}
      <div className="col" style={{ gap: 6, flex: 1, minHeight: 120, overflow: "auto" }}>
        {lines.map((e) => (
          <div key={e.id} className={`log-entry ${e.type === "npc" ? "npc" : e.type === "narration" ? "narration" : ""}`}>
            <div className="who" style={{ color: e.type === "npc" ? "var(--teal)" : e.data?.color }}>{e.by}</div>
            <div className="small">{e.type === "chat" ? e.text.replace(/^\(to [^)]*\)\s*/, "") : e.text}</div>
          </div>
        ))}
        {live && <div className="log-entry npc"><div className="who" style={{ color: "var(--teal)" }}>{live.speaker || npc.name}</div><div className="small">{live.chunks.join(" ")} <span className="pulse">…</span></div></div>}
        {s.thinking?.npcId === npc.id && !live && <div className="muted small pulse">{npc.name} is thinking…</div>}
        <div ref={end} />
      </div>
      <form className="row nowrap" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { send({ t: "npc.say", npcId: npc.id, text }); setText(""); } }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={`Say something to ${shortName(npc.name)}…`} disabled={resting} />
        <button className="primary" type="submit" disabled={resting || !text.trim()}>Say</button>
      </form>
      <div className="row" style={{ gap: 6 }}>
        {!active && canOpen && <button className="small" disabled={resting} onClick={() => send({ t: "npc.open", npcId: npc.id })}>Greet them</button>}
        {(live || s.thinking?.npcId === npc.id) && <button className="small" onClick={() => send({ t: "npc.interrupt" })}>Interrupt</button>}
        {active && canOpen && <button className="small ghost" onClick={() => send({ t: "npc.close", npcId: npc.id })}>End conversation</button>}
        {dm && <button className="small ghost" onClick={() => send({ t: "npc.reveal", npcId: npc.id, known: !npc.known })}>{npc.known ? "Hide from players" : "Show to players"}</button>}
      </div>
      {dm && (
        <form className="row nowrap" onSubmit={(e) => { e.preventDefault(); if (topic.trim()) { send({ t: "npc.topic", npcId: npc.id, topic }); setTopic(""); } }}>
          <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Nudge them to bring up…" disabled={resting} />
          <button type="submit" className="small" disabled={resting || !topic.trim()}>Nudge</button>
        </form>
      )}
    </div>
  );
}
