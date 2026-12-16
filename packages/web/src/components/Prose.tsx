// A field to write in. With a Parley connected, its storyteller can say the text
// another way, or write it while there's none. You see what it wrote first, and
// nothing changes until you take it.

import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { post } from "../lib/api.ts";
import { useGear } from "../lib/session.ts";
import { Busy } from "./ui.tsx";

export type TextKind = "looks" | "manner" | "talk" | "wants" | "secret" | "line" | "hints" | "narration" | "scene" | "notes" | "lore" | "blurb" | "tone" | "story" | "summary";
/** The world the fields on a page belong to: the storyteller keeps to its tone and lore. */
export const WritingFor = createContext("");

const WAYS: [string, string][] = [["Shorter", "Shorter: about half as long."], ["Plainer", "Plainer: simple, everyday words."], ["More vivid", "More vivid: one or two sharp details you can see, hear or smell."]];
const SPOKEN: [string, string][] = [["Shorter", "Shorter: as few words as a real person would use."], ["More natural", "More natural: the way people really talk."], ["More like them", "More like this person: their manner and their habits of speech."]];

export interface ProseProps { kind: TextKind; value: string; onChange: (v: string) => void; label?: ReactNode; /** For a field without a label of its own. */ name?: string; hint?: ReactNode; /** What else there is to know: whose words they are, what the scene is. */ about?: () => string; rows?: number; /** One line only. */ line?: boolean; placeholder?: string; className?: string; onBlur?: () => void }
export function Prose({ kind, value, onChange, label, name, hint, about, rows = 3, line, placeholder, className, onBlur }: ProseProps) {
  const id = useId(), world = useContext(WritingFor), { voices } = useGear(), [open, setOpen] = useState(false);
  const help = voices && !!world, text = value ?? "";
  const common = { id, value: text, placeholder, onBlur, "aria-label": name };
  const button = help && <button type="button" className={`prose-ask${open ? " on" : ""}`} aria-expanded={open} title="The storyteller says it another way. Nothing changes until you take it" onClick={() => setOpen(!open)}>✨ {text.trim() ? "Rewrite" : "Write it"}</button>;
  return (
    <div className={`field prose ${className ?? ""}`}>
      {label ? <span><label htmlFor={id}>{label}</label>{button}</span> : null}
      {line ? <input {...common} onChange={(e) => onChange(e.target.value)} /> : <textarea {...common} rows={rows} onChange={(e) => onChange(e.target.value)} />}
      {hint && <small>{hint}</small>}
      {!label && button}
      {help && open && <Rewrite kind={kind} text={text} world={world} about={about} onTake={(t) => { onChange(line ? t.replace(/\s*\n\s*/g, " ") : t); setOpen(false); }} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Rewrite({ kind, text, world, about, onTake, onClose }: { kind: TextKind; text: string; world: string; about?: () => string; onTake: (t: string) => void; onClose: () => void }) {
  const [how, setHow] = useState(""), [made, setMade] = useState<string | null>(null), has = !!text.trim();
  const go = async (way: string) => setMade((await post<{ text: string }>(`/api/worlds/${world}/rewrite`, { kind, text, how: way, about: about?.() })).text);
  return (
    <div className="prose-box col" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="row nowrap">
        <input autoFocus className="grow" value={how} onChange={(e) => setHow(e.target.value)} placeholder={has ? "How? Or leave it empty" : "What should it say? Or leave it empty"} aria-label="How should it be written?" />
        <Busy className="small primary" onClick={() => go(how)}>{made !== null ? "Again" : has ? "Rewrite" : "Write it"}</Busy>
        <button type="button" className="small ghost" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      {has && <div className="row" style={{ gap: 6 }}>{(kind === "line" || kind === "hints" ? SPOKEN : WAYS).map(([l, way]) => <Busy key={l} className="small" onClick={() => go(way)}>{l}</Busy>)}</div>}
      {made !== null && <><div className="prose-made" role="status">{made}</div><div className="row"><button type="button" className="small primary" onClick={() => onTake(made)}>Use this</button><span className="muted tiny">{has ? "It takes the place of what's there." : ""}</span></div></>}
    </div>
  );
}

/** What there is to know about somebody, for the fields on their card. */
export function aboutThem(x: { name: string; role?: string; ancestry?: string; appearance?: string; personality?: string; voiceStyle?: string; motivation?: string; secrets?: string; greeting?: string; story?: string; background?: string }): string {
  const rows: [string, string | undefined][] = [["Name", x.name], ["What they do", x.role], ["People", x.ancestry], ["Looks", x.appearance], ["Manner", x.personality], ["How they talk", x.voiceStyle], ["Want", x.motivation], ["Secret, which they don't tell", x.secrets], ["They greet strangers with", x.greeting], ["Before this", x.background], ["Story", x.story]];
  return rows.filter(([, v]) => v?.trim()).map(([k, v]) => `${k}: ${v!.slice(0, 400)}`).join("\n");
}
