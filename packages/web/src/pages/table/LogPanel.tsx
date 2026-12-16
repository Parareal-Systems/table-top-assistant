import { useEffect, useRef, useState, type ReactNode } from "react";
import { RollView, Steps } from "../../components/Resolve.tsx";
import { audio } from "../../lib/audio.ts";
import type { Send, TableState } from "../../lib/table.ts";
import type { LogEntry } from "../../lib/types.ts";
import { LootView } from "../world/RulesTab.tsx";

export function LogPanel({ s, send, solo, dm, top }: { s: TableState; send: Send; solo: boolean; dm: boolean; top?: ReactNode }) {
  const [text, setText] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [s.log.length, !!s.thinking]);
  const lastOptions = [...s.log].reverse().find((e) => e.type === "narration" && e.data?.options?.length)?.data?.options ?? [];
  const lastIsNarration = s.log[s.log.length - 1]?.type === "narration";
  const askDm = solo;
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    const m = /^\/(r|roll)\s+(.+)$/i.exec(t);
    if (m) send({ t: "roll", notation: m[2], label: m[2] });
    else if (/^\/(w|whisper|dm)\s+/i.test(t)) send({ t: "roll", notation: "0", label: t.replace(/^\/\w+\s+/, ""), visibility: "dm" });
    else if (askDm) send({ t: "dm.ask", text: t });
    else send({ t: "chat", text: t });
    setText("");
  };
  return (
    <>
      {top && <div className="scene-wrap">{top}</div>}
      <div className="log" ref={list} style={{ flex: 1, overflow: "auto", padding: 12 }}>
        {s.log.length === 0 && <div className="muted small">{solo ? "Your adventure starts here. Tell the game master what you do." : "Rolls, chat, loot and everything the NPCs say show up here."}</div>}
        {s.log.map((e) => <Entry key={e.id} e={e} s={s} />)}
        {solo && lastIsNarration && lastOptions.length > 0 && !s.thinking && (
          <div className="col" style={{ gap: 6 }}>
            {lastOptions.map((o) => <button key={o} className="small" style={{ justifyContent: "flex-start", whiteSpace: "normal", height: "auto", padding: "6px 10px", textAlign: "left" }} onClick={() => send({ t: "dm.ask", text: o })}>{o}</button>)}
          </div>
        )}
        {s.thinking && <div className="muted small pulse">{s.thinking.npcId === "dm" ? "The game master" : s.thinking.speaker ?? "Someone"} is thinking…</div>}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={askDm ? "What do you do?" : dm ? "Say something, or /r 2d6+3" : "Chat, or /r 1d20+5 to roll"} aria-label="Message" />
        <button className="primary" type="submit">{askDm ? "Act" : "Send"}</button>
      </form>
    </>
  );
}

function Entry({ e, s }: { e: LogEntry; s: TableState }) {
  const [open, setOpen] = useState(false);
  const time = new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const color = e.data?.color;
  const replay = e.audio?.length ? <button className="small ghost" title="Hear it again" onClick={() => { for (const a of e.audio!) audio.play(a.url, e.by); }}>▶</button> : null;
  // the scene itself is written out above the log already
  const shown = e.type === "quest" ? s.quests.flatMap((q) => q.nodes.filter((n) => q.state.current.includes(n.id))).find((n) => n.text && e.text.includes(n.text)) : undefined;
  const cls = `log-entry ${e.type}${e.private ? " private" : ""}${e.data?.tone ? ` tone-${e.data.tone}` : ""}${e.data?.need ? " need" : ""}`;
  switch (e.type) {
    case "roll":
      return (
        <div className={cls}>
          <div className="row nowrap"><span className="who" style={{ color }}>{e.by}</span><span className="when">{time}</span>{e.private && <span className="badge bad">private</span>}</div>
          <div className="small">{e.text}</div>
          {e.data?.result && e.data.result.terms.length > 0 && <RollView r={e.data.result} />}
        </div>
      );
    case "resolution":
      return (
        <div className={cls}>
          <div className="row nowrap"><span className="who" style={{ color }}>{e.by}</span><span className="when">{time}</span><span className="grow" />{!!e.data?.steps?.length && <button className="small ghost" onClick={() => setOpen(!open)}>{open ? "Less" : "How?"}</button>}</div>
          <div>{e.text}</div>
          {open && e.data?.steps && <div style={{ marginTop: 6 }}><Steps steps={e.data.steps} /></div>}
        </div>
      );
    case "loot":
      return (
        <div className={cls}>
          <div className="row nowrap"><span className="who">💰 {e.by || "Loot"}</span><span className="when">{time}</span>{e.private && <span className="badge bad">DM</span>}</div>
          {e.data?.lines ? <LootView loot={{ lines: e.data.lines, coins: e.data.coins ?? {}, seed: "", log: [] }} rs={s.ruleset ?? undefined} /> : <div>{e.text}</div>}
        </div>
      );
    case "npc":
      return (
        <div className={cls}>
          <div className="row nowrap"><span className="who" style={{ color: "var(--teal)" }}>{e.by}</span><span className="when">{time}</span><span className="grow" />{replay}</div>
          <div>{e.text}</div>
        </div>
      );
    case "narration":
      return (
        <div className={cls}>
          <div className="row nowrap"><span className="who" style={{ color: "var(--accent-2)", fontStyle: "normal", fontFamily: "var(--font)" }}>{e.by || "Narrator"}</span><span className="when" style={{ fontStyle: "normal" }}>{time}</span><span className="grow" />{replay}</div>
          <div>{e.text}</div>
          {e.data?.roll && <div className="small" style={{ fontStyle: "normal", fontFamily: "var(--font)", marginTop: 4 }}>🎲 Roll for <b>{e.data.roll.what}</b>{e.data.roll.dc ? ` (DC ${e.data.roll.dc})` : ""}: use the Dice tab.</div>}
        </div>
      );
    case "quest":
      return <div className={cls}><div className="row nowrap"><span className="who" style={{ color: "var(--info)" }}>Quest</span><span className="when">{time}</span></div><div>{shown ? `${shown.title}.` : e.text}</div></div>;
    case "system":
      return <div className={cls}>{e.text}</div>;
    default:
      return (
        <div className={cls}>
          <div className="row nowrap"><span className="who" style={{ color }}>{e.by}</span><span className="when">{time}</span></div>
          <div style={{ whiteSpace: "pre-wrap" }}>{e.text}</div>
        </div>
      );
  }
}
