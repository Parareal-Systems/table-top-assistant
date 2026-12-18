// The studio: a player makes a hero their own before setting out. Words, scores,
// skills, and a picture repainted from what they've written. People who join
// late get the same room, and walk in when they're done.

import { useEffect, useMemo, useRef, useState } from "react";
import { buildSheet, canRebuild, choiceKey, editCharacter, optionsFor, type Character, type HeroEdit, type PlannedChoice, shortName } from "@tta/engine";
import { HeroCard } from "../../../components/HeroCard.tsx";
import { Tip } from "../../../components/Tip.tsx";
import { Field } from "../../../components/ui.tsx";
import { assetUrl } from "../../../lib/api.ts";
import { signed } from "../../../lib/play.ts";
import { gear, rests } from "../../../lib/session.ts";
import type { Send, TableState } from "../../../lib/table.ts";
import { EASE } from "./HeroPick.tsx";
import { Choice, usual } from "./LevelUp.tsx";

type Words = Required<Pick<HeroEdit, "name" | "ancestry" | "background" | "appearance" | "story">>;
const STEPS = { calling: "Calling", training: "Training", person: "Person" } as const;
type Step = keyof typeof STEPS;

export function Studio({ s, send, ch }: { s: TableState; send: Send; ch: Character }) {
  const rs = s.ruleset!, classes = rs.classes ?? [], open = canRebuild(ch), own = !ch.draft?.was;
  const steps: Step[] = open ? ["calling", "training", "person"] : ["person"];
  const [step, setStep] = useState<Step>(open && own ? "calling" : "person");
  const [who, setWho] = useState<Words>({ name: ch.name === "Nameless" ? "" : ch.name, ancestry: ch.ancestry, background: ch.background, appearance: ch.appearance, story: ch.story });
  const [key, setKey] = useState(ch.classKey);
  const [skills, setSkills] = useState<string[]>(ch.skills);
  const [picks, setPicks] = useState<Record<string, string[]>>(() => Object.fromEntries(Object.entries(ch.choices).map(([k, v]) => [k.replace(/^1:/, ""), v])));
  const [scores, setScores] = useState<Record<string, number>>(ch.abilities);
  const [swap, setSwap] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const cls = classes.find((c) => c.key === key)!;
  const trained = skills.length ? skills : cls.skills?.recommended.slice(0, cls.skills.pick) ?? [];

  const bare = useMemo(() => editCharacter(rs, ch, { classKey: key, skills: trained, abilities: scores }), [rs, ch, key, trained.join(), JSON.stringify(scores)]);
  const choices = useMemo(() => (open ? (cls.levels.find((l) => l.level === 1)?.choices ?? []).map((c): PlannedChoice => ({ ...c, options: optionsFor(rs, { ...bare, choices: {} }, c) })) : []), [rs, key, bare]);
  const val = (c: PlannedChoice) => { const v = (picks[c.key] ?? []).filter((k) => c.options.some((o) => o.key === k)); return picks[c.key] ? v : usual(c); };
  const edit: HeroEdit = { ...who, ...(open ? { classKey: key, skills: trained, abilities: scores, choices: Object.fromEntries(choices.map((c) => [c.key, val(c)])) } : {}) };
  const preview = editCharacter(rs, ch, edit);

  // every change goes to the table after a short pause, so nothing is lost if the page closes
  const wire = JSON.stringify(edit), sent = useRef(wire), latest = useRef(wire);
  latest.current = wire;
  const flush = () => { if (sent.current !== latest.current) { sent.current = latest.current; send({ t: "pc.edit", charId: ch.id, character: JSON.parse(latest.current) }); } };
  useEffect(() => { const t = setTimeout(flush, 600); return () => clearTimeout(t); }, [wire]);

  const { pictures } = gear(s.resources);
  // what still waits for a ComfyUI that has gone comes up again once there is one
  const last = s.painting[ch.id], painting = pictures || last?.status === "failed" ? last : undefined, busy = painting?.status === "queued" || painting?.status === "running", tr = s.resources?.transition;
  const forging = tr?.target === "forge" ? tr.steps.find((x) => x.state === "running") : undefined;
  const status = painting?.status === "running" ? "Painting. This takes a few seconds."
    : painting?.status === "queued" ? (forging ? `Lighting the forge: ${forging.label.toLowerCase()}` : s.resources?.mode === "forge" ? "Waiting for a turn at the easel." : s.room!.lobby ? "The forge is about to be lit." : "In the queue. It's painted the next time the forge is lit.")
    : painting?.status === "failed" ? `That one didn't work out: ${painting.error ?? "try again"}` : "";
  const lead = !!s.room!.lead, solo = s.room!.mode === "solo-player", late = !s.room!.lobby, fight = !!s.room!.fight;
  const at = steps.indexOf(step), ready = !!who.name.trim() && choices.every((c) => val(c).length === c.pick);
  const setOut = () => { flush(); send({ t: "pc.ready", charId: ch.id }); };
  const pickScore = (k: string) => {
    if (!swap || swap === k) { setSwap(swap === k ? null : k); return; }
    setScores({ ...scores, [swap]: scores[k]!, [k]: scores[swap]! });
    setSwap(null);
  };
  const sheet = buildSheet(rs, preview), looks = ch.looks ?? [];

  return (
    <div className="hero-pick">
      <div className="hp-inner">
        <div className="hp-head">
          <div><div className="muted small">{s.world?.name}{late && !solo ? " · the others have already set out" : ""}</div><h1>{step === "calling" ? "What do you do?" : step === "training" ? "What are you good at?" : own ? "Who are you?" : `Make ${shortName(who.name) || "them"} yours`}</h1>
            {step === "person" && !own && <p className="muted">Change whatever you like, or nothing at all. What you write here is how the others get to know them.</p>}</div>
          {steps.length > 1 && <div className="hp-steps">{steps.map((x, i) => <button key={x} className={x === step ? "on" : ""} onClick={() => setStep(x)}>{i + 1}. {STEPS[x]}{x === "person" && pictures ? " and picture" : ""}</button>)}</div>}
        </div>
        <div className="hp-build studio">
          <div className="hp-form">
            {step === "calling" && <div className="lu-grid wide">{classes.map((c) => (
              <button key={c.key} className={`lu-opt${c.key === key ? " on" : ""}`} aria-pressed={c.key === key} onClick={() => { if (c.key === key) return; setKey(c.key); setSkills([]); setPicks({}); setScores(c.base); setSwap(null); }}>
                <b>{c.icon} {c.name}</b><small>{c.summary}</small><small className="why">On your turn: {c.play}</small><em>{EASE[c.difficulty]}</em>
              </button>))}</div>}
            {step === "training" && <div className="level-up">
              {cls.skills && <section>
                <div className="row"><h4 className="grow" style={{ margin: 0 }}>Trained skills</h4><span className={`badge ${trained.length === cls.skills.pick ? "good" : "warn"}`}>{trained.length} of {cls.skills.pick} picked</span></div>
                <p className="small muted">You add a bonus to anything you're trained in. The marked ones suit a {cls.name.toLowerCase()}.</p>
                <div className="lu-grid">{cls.skills.from.map((k) => {
                  const d = rs.skills.find((x) => x.key === k), on = trained.includes(k), sum = sheet.skills.find((x) => x.key === k);
                  return <button key={k} className={`lu-opt${on ? " on" : ""}`} aria-pressed={on} onClick={() => setSkills(on ? trained.filter((x) => x !== k) : trained.length >= cls.skills!.pick ? [...trained.slice(1), k] : [...trained, k])}><b>{d?.name ?? k} {sum ? signed(sum.mod) : ""}</b><small>{sum?.summary}</small>{cls.skills!.recommended.includes(k) && <em>Recommended if you're new</em>}</button>;
                })}</div>
              </section>}
              {choices.map((c) => <Choice key={choiceKey(1, c)} c={c} value={val(c)} onChange={(v) => setPicks((p) => ({ ...p, [c.key]: v }))} />)}
              {sheet.abilities.length > 1 && <section>
                <div className="row"><h4 className="grow" style={{ margin: 0 }}>Scores</h4>{rs.abilities.some((a) => scores[a.key] !== cls.base[a.key]) && <button className="small ghost" onClick={() => { setScores(cls.base); setSwap(null); }}>Back to the suggestion</button>}</div>
                <p className="small muted">{swap ? `Now pick the one to swap with ${sheet.abilities.find((a) => a.key === swap)?.name ?? "it"}.` : `These suit a ${cls.name.toLowerCase()} as they are. To change them, pick two to swap.`}</p>
                <div className="scores">{sheet.abilities.map((a) => <Tip key={a.key} content={<><b>{a.name}</b><div>{rs.style === "rpg" ? `Adds ${signed(a.mod)} to anything that uses it.` : "Added to your rolls."}</div></>}><button className={`score${swap === a.key ? " on" : ""}`} aria-pressed={swap === a.key} onClick={() => pickScore(a.key)}><i>{a.abbr}</i><b>{a.score}</b>{rs.style === "rpg" && <small>{signed(a.mod)}</small>}</button></Tip>)}</div>
              </section>}
              {!cls.skills && !choices.length && sheet.abilities.length < 2 && <p className="muted">Nothing to choose here: a {cls.name.toLowerCase()} starts with everything they need.</p>}
            </div>}
            {step === "person" && <div className="col" style={{ gap: 12 }}>
              <div className="grid two"><Field label="Name"><input autoFocus={own} value={who.name} maxLength={60} onChange={(e) => setWho({ ...who, name: e.target.value })} placeholder="What do people call you?" /></Field><Field label={rs.style === "rpg" ? "Ancestry" : "Where you come from"}><input value={who.ancestry} maxLength={80} onChange={(e) => setWho({ ...who, ancestry: e.target.value })} placeholder={rs.style === "rpg" ? "Human, elf, dwarf…" : "Your home, your people"} /></Field></div>
              <Field label="What you look like" hint={pictures ? "The painter works from this: face, hair, clothes, anything you carry." : "Face, hair, clothes, anything you carry."}><textarea rows={3} value={who.appearance} maxLength={1000} onChange={(e) => setWho({ ...who, appearance: e.target.value })} placeholder="Short grey hair, a crooked nose, a patched blue coat…" /></Field>
              <Field label="What you did before" hint="One line is plenty."><input value={who.background} maxLength={200} onChange={(e) => setWho({ ...who, background: e.target.value })} /></Field>
              <Field label="Your story" hint="Why you're here, or what you're hoping nobody asks about."><textarea rows={3} value={who.story} maxLength={2000} onChange={(e) => setWho({ ...who, story: e.target.value })} /></Field>
              {!open && <p className="small muted">{shortName(who.name)} has adventures behind them already, so their calling and skills stay as they are. They change at the next level.</p>}
            </div>}
            <div className="row" style={{ marginTop: 18 }}>
              <button className="ghost" onClick={() => send({ t: "pc.release", charId: ch.id })}>Pick someone else</button><span className="grow" />
              {at > 0 && <button onClick={() => setStep(steps[at - 1]!)}>Back</button>}
              {at < steps.length - 1 && <button className={own ? "primary" : ""} onClick={() => setStep(steps[at + 1]!)}>Next</button>}
              {(step === "person" || !own) && <button className="primary big" disabled={!ready || (late && fight)} title={late && fight ? "They can join once the fight is over" : !who.name.trim() ? "Give them a name first" : undefined} onClick={setOut}>{solo ? "Begin the story" : late ? (fight ? "Wait for the fight to end" : "Join the party") : "I'm ready"}</button>}
            </div>
          </div>
          <div className="hp-preview">
            <HeroCard rs={rs} ch={{ ...preview, sprite: ch.sprite, name: who.name || "Nameless" }} sheet={sheet} />
            {busy && <div className="easel"><span className="spinner" /></div>}
            <div className="col" style={{ gap: 8, marginTop: 12 }}>
              {pictures && <><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Anything else for the painter?" aria-label="Anything else for the painter?" />
              <button className="primary" disabled={busy} onClick={() => { flush(); send({ t: "pc.paint", charId: ch.id, note }); }}>🎨 {looks.length ? "Paint a new picture" : "Paint my picture"}</button></>}
              {status && <div className={`small ${painting?.status === "failed" ? "bad" : "muted"}`} role="status">{status}</div>}
              {busy && late && lead && s.resources?.mode !== "forge" && !tr && <button className="small" onClick={() => send({ t: "jobs.run" })} title={rests(s.resources) ? `${rests(s.resources)} while the forge burns, and come back after` : "Paints it now"}>Paint it now</button>}
              {looks.length > 1 && <div className="looks" aria-label="Earlier pictures">{looks.map((l, i) => <button key={l.sprite} className={`look${l.sprite === ch.sprite ? " on" : ""}`} aria-pressed={l.sprite === ch.sprite} onClick={() => send({ t: "pc.look", charId: ch.id, sprite: l.sprite })} aria-label={`Picture ${i + 1}`}><img src={assetUrl(l.token ?? l.sprite)} alt="" /></button>)}</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
