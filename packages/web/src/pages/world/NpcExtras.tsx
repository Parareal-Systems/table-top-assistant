// What makes an NPC part of a campaign: things to ask about, things they sell,
// and the need that has to be found out and met before they join the party.

import type { Npc, RecruitDef, Ruleset } from "@tta/engine";
import { Field, Fold, ListInput } from "../../components/ui.tsx";
import { FlagInput, Num, Pick, itemOpts } from "./stage.tsx";

type P = { n: Npc; rs: Ruleset; flags: string[]; up: (p: Partial<Npc>) => void };
const keyOf = (text: string, taken: string[]) => { const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").split("-").slice(0, 3).join("-") || "topic"; let k = base; for (let i = 2; taken.includes(k); i++) k = `${base}-${i}`; return k; };
const cut = <T,>(l: T[]) => (l.length ? l : undefined);

export function Topics({ n, flags, up }: P) {
  const list = n.topics ?? [];
  const set = (i: number, p: Partial<(typeof list)[number]>) => up({ topics: list.map((t, k) => (k === i ? { ...t, ...p } : t)) });
  return (
    <div className="card col">
      <div className="row"><h3 className="grow" style={{ margin: 0 }}>Things to ask them</h3><button className="small" onClick={() => up({ topics: [...list, { key: keyOf("topic", list.map((t) => t.key)), ask: "", reply: "" }] })}>＋ Topic</button></div>
      <p className="muted small" style={{ margin: 0 }}>Offered as questions when someone talks to them. The answer is what they say word for word when the storyteller is resting, and what it goes by when it isn't.</p>
      {list.map((t, i) => (
        <div key={i} className="tstep">
          <div className="row nowrap"><input className="grow" value={t.ask} placeholder="Where is your brother?" aria-label="The question" onChange={(e) => set(i, { ask: e.target.value })} onBlur={() => { if (/^topic(-\d+)?$/.test(t.key) && t.ask.trim()) set(i, { key: keyOf(t.ask, list.filter((_, k) => k !== i).map((x) => x.key)) }); }} /><button className="small ghost" aria-label="Remove" onClick={() => up({ topics: cut(list.filter((_, k) => k !== i)) })}>✕</button></div>
          <textarea rows={2} value={t.reply} placeholder="Their answer" aria-label="Their answer" onChange={(e) => set(i, { reply: e.target.value })} />
          <div className="row" style={{ gap: 14 }}>
            {n.recruit && <label className="check small" title="The question that brings their need into the open"><input type="checkbox" checked={!!t.reveals} onChange={(e) => up({ topics: list.map((x, k) => ({ ...x, reveals: k === i ? e.target.checked || undefined : e.target.checked ? undefined : x.reveals })) })} /> Reveals what they need</label>}
            {n.recruit && <label className="row nowrap small" style={{ gap: 4 }} title="Trust needed before it's offered">Needs trust <Num width={52} min={0} value={t.needs} onChange={(v) => set(i, { needs: v || undefined })} /></label>}
            {n.recruit && <label className="row nowrap small" style={{ gap: 4 }} title="Trust gained the first time">Earns <Num width={52} min={0} value={t.trust} onChange={(v) => set(i, { trust: v })} /></label>}
          </div>
          <Fold open={!!t.when || !!t.setFlags?.length} title={<span className="tiny muted">Story flags</span>}><div className="grid two" style={{ marginTop: 6 }}>
            <Field label="Only offered when"><FlagInput value={t.when ?? ""} flags={flags} onChange={(v) => set(i, { when: v || undefined })} /></Field>
            <Field label="Asking it sets"><ListInput value={t.setFlags} onChange={(v) => set(i, { setFlags: cut(v) })} placeholder="knows_the_way" /></Field>
          </div></Fold>
        </div>
      ))}
    </div>
  );
}

export function Shop({ n, rs, up }: P) {
  const list = n.shop ?? [];
  return (
    <div className="card col">
      <div className="row"><h3 className="grow" style={{ margin: 0 }}>Things they sell</h3><button className="small" onClick={() => up({ shop: [...list, { item: rs.items[0]?.key ?? "", price: 1, currency: rs.currency[0]?.key ?? "gp" }] })}>＋ Item</button></div>
      {!list.length && <span className="muted small">Not a shopkeeper.</span>}
      {list.map((x, i) => {
        const set = (p: Partial<typeof x>) => up({ shop: list.map((y, k) => (k === i ? { ...y, ...p } : y)) });
        return <div key={i} className="row nowrap" style={{ gap: 6 }}><Pick className="grow" value={x.item} options={itemOpts(rs)} onChange={(v) => set({ item: v })} /><Num width={70} min={0} value={x.price} onChange={(v) => set({ price: v ?? 0 })} /><select aria-label="Money" value={x.currency} onChange={(e) => set({ currency: e.target.value })} style={{ width: 90 }}>{rs.currency.map((c) => <option key={c.key} value={c.key}>{c.name ?? c.key}</option>)}</select><button className="small ghost" aria-label="Remove" onClick={() => up({ shop: cut(list.filter((_, k) => k !== i)) })}>✕</button></div>;
      })}
    </div>
  );
}

export function Recruit({ n, rs, flags, up }: P) {
  const r = n.recruit, classes = rs.classes ?? [];
  if (!classes.length) return null;
  const blank: RecruitDef = { classKey: classes[0]!.key, level: 1, character: {}, need: "", task: "", hints: [], trust: 3, revealWords: [], met: "", give: "", joinLine: "", thanks: "" };
  const set = (p: Partial<RecruitDef>) => up({ recruit: { ...r!, ...p } });
  return (
    <div className="card col">
      <label className="check"><input type="checkbox" checked={!!r} onChange={(e) => { if (e.target.checked) up({ recruit: blank }); else if (!r?.need || confirm("Forget what they need, and how they join?")) up({ recruit: undefined, topics: n.topics?.map(({ reveals: _r, ...t }) => t) }); }} /> <b>Can join the party</b></label>
      {!r ? <span className="muted small">Players win their trust by talking, find out what they need, see to it, and gain a companion they can play.</span> : (
        <>
          <div className="row nowrap">
            <Field label="Fights as" className="grow"><Pick value={r.classKey} options={classes.map((c) => ({ key: c.key, label: c.name }))} onChange={(v) => set({ classKey: v })} /></Field>
            <Field label="Level"><Num width={64} min={1} max={20} value={r.level} onChange={(v) => set({ level: v ?? 1 })} /></Field>
            <Field label="Trust it takes"><Num width={72} min={0} max={12} value={r.trust} onChange={(v) => set({ trust: v ?? 0 })} /></Field>
          </div>
          <Field label="What they need, and why" hint="Secret. Players only see it once they've found it out."><textarea rows={2} value={r.need} onChange={(e) => set({ need: e.target.value })} placeholder="Her brother drowned last winter, and his whistle was never found." /></Field>
          <Field label="The task, once they've told"><input value={r.task} onChange={(e) => set({ task: e.target.value })} placeholder="Find the whistle. It went down in the sea caves." /></Field>
          <Field label="What they let slip before that" hint="One hint to a line."><textarea rows={3} value={r.hints.join("\n")} onChange={(e) => set({ hints: e.target.value.split("\n") })} onBlur={() => set({ hints: r.hints.map((h) => h.trim()).filter(Boolean) })} /></Field>
          <Field label="Giveaway words" hint="Only used once the need is out, so nobody finds it by guessing."><ListInput value={r.revealWords} onChange={(v) => set({ revealWords: v })} placeholder="brother, whistle" /></Field>
          <div className="grid two">
            <Field label="Met by handing over"><Pick value={r.item} empty="Nothing: a story flag does it" options={itemOpts(rs)} onChange={(v) => set({ item: v || undefined })} /></Field>
            {!r.item && <Field label="Met when"><FlagInput value={r.met} flags={flags} onChange={(v) => set({ met: v })} /></Field>}
            <Field label="Button for doing it"><input value={r.give} onChange={(e) => set({ give: e.target.value })} placeholder="Give her the whistle" /></Field>
          </div>
          <Field label="What they say to that"><textarea rows={2} value={r.thanks} onChange={(e) => set({ thanks: e.target.value })} /></Field>
          <Field label="What they say when they join"><textarea rows={2} value={r.joinLine} onChange={(e) => set({ joinLine: e.target.value })} /></Field>
          {!n.topics?.some((t) => t.reveals) && <div className="small" style={{ color: "var(--warn)" }}>⚠ No topic reveals the need yet. Tick “Reveals what they need” on one of the things to ask them.</div>}
        </>
      )}
    </div>
  );
}
