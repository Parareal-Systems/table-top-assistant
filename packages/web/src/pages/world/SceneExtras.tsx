// The playable parts of a scene: where the party stands, the fight that waits
// there, and the rolls it offers.

import type { Encounter, MapDoc, NodeCheck, QuestNode, Ruleset } from "@tta/engine";
import { Prose } from "../../components/Prose.tsx";
import { Field, Fold, ListInput } from "../../components/ui.tsx";
import { get } from "../../lib/api.ts";
import { useLoad } from "../../lib/store.ts";
import { CreatureList, FlagInput, ItemList, Num, Pick, StockInput, areaOpts } from "./stage.tsx";

const cut = <T,>(l: T[]) => (l.length ? l : undefined);

export function SceneExtras({ node, rs, flags, onChange }: { node: QuestNode; rs: Ruleset; flags: string[]; onChange: (n: QuestNode) => void }) {
  const map = useLoad(() => (node.mapId ? get<MapDoc>(`/api/maps/${node.mapId}`) : Promise.resolve(null)), [node.mapId]);
  const places = areaOpts(map.data ?? undefined), e = node.encounter, checks = node.checks ?? [];
  const up = (p: Partial<QuestNode>) => onChange({ ...node, ...p });
  const fight = (p: Partial<Encounter>) => up({ encounter: { ...e!, ...p } });
  const check = (i: number, p: Partial<NodeCheck>) => up({ checks: checks.map((c, k) => (k === i ? { ...c, ...p } : c)) });
  const about = () => `Scene: ${node.title}. ${node.text}`, foes = (x: Encounter) => x.monsters.map((m) => `${m.count} ${rs.bestiary?.find((b) => b.key === m.key)?.name ?? m.key}`).join(", ");
  const skills = [...rs.skills.map((s) => ({ key: s.key, label: s.name })), ...rs.abilities.map((a) => ({ key: a.key, label: a.name, group: "Plain ability" }))];
  return (
    <>
      <div className="row nowrap">
        {node.mapId && <Field label="The party stands at" className="grow"><Pick value={node.arriveAt} empty="The entrance" options={places} onChange={(v) => up({ arriveAt: v || undefined })} /></Field>}
        <label className="check small" style={{ alignSelf: "flex-end", paddingBottom: 6 }}><input type="checkbox" checked={!!node.safe} onChange={(x) => up({ safe: x.target.checked || undefined })} /> Safe to rest</label>
      </div>
      <Field label="Found here (once)"><ItemList value={node.onEnter.items} rs={rs} onChange={(v) => up({ onEnter: { ...node.onEnter, items: v } })} /></Field>
      {rs.survival && <>
        <Field label="Getting here is a journey of so many days" hint="0 is a short one: no day goes by, but the weather may turn. Empty: it's just round the corner."><Num width={72} min={0} max={30} value={node.onEnter.journey} onChange={(v) => up({ onEnter: { ...node.onEnter, journey: v } })} /></Field>
        <Field label="Changes at the camp (once)"><StockInput value={node.onEnter.stock} rs={rs} onChange={(v) => up({ onEnter: { ...node.onEnter, stock: v } })} /></Field>
      </>}

      {!!rs.bestiary?.length && <Fold className="tstep" open={!!e} title={<><b>Fight</b> <span className="muted small">{e ? e.title : "none"}</span></>}>
        {!e ? <div style={{ marginTop: 6 }}><button className="small" onClick={() => up({ encounter: { title: node.title, intro: "", monsters: [{ key: rs.bestiary![0]!.key, count: 2, perCompanion: 1 }], xp: 50, victory: "" } })}>＋ Add a fight</button></div> : (
          <div className="col" style={{ marginTop: 8 }}>
            <Field label="Name"><input value={e.title} onChange={(x) => fight({ title: x.target.value })} /></Field>
            <Prose kind="narration" label="How it starts" rows={2} value={e.intro} onChange={(v) => fight({ intro: v })} about={() => `${about()}\nA fight breaks out: ${e.title}, against ${foes(e)}.`} />
            <Field label="Against"><CreatureList value={e.monsters} rs={rs} onChange={(v) => fight({ monsters: v ?? [] })} /></Field>
            <div className="row nowrap"><Field label="They wait at" className="grow"><Pick value={e.at} empty="Near the party" options={places} onChange={(v) => fight({ at: v || undefined })} /></Field><Field label="XP each"><Num width={72} min={0} value={e.xp} onChange={(v) => fight({ xp: v })} /></Field></div>
            <Field label="Won here"><ItemList value={e.items} rs={rs} onChange={(v) => fight({ items: v })} /></Field>
            <Field label="Winning sets"><ListInput value={e.setFlags} onChange={(v) => fight({ setFlags: cut(v) })} placeholder="cellar_clear" /></Field>
            <Prose kind="narration" label="When it's won" rows={2} value={e.victory} onChange={(v) => fight({ victory: v })} about={() => `${about()}\nThe party has just won a fight: ${e.title}, against ${foes(e)}.`} />
            <div><button className="small danger" onClick={() => up({ encounter: undefined })}>Remove the fight</button></div>
          </div>
        )}
      </Fold>}

      {checks.map((c, i) => (
        <Fold key={c.id} className="tstep" open={!c.label} title={<><b>Roll</b> <span className="muted small">{c.label || "new"}</span></>}>
          <div className="col" style={{ marginTop: 8 }}>
            <Field label="What they try"><input value={c.label} onChange={(x) => check(i, { label: x.target.value })} placeholder="Search the shelves" /></Field>
            <div className="row nowrap"><Field label="With" className="grow"><Pick value={c.skill} options={skills} onChange={(v) => check(i, { skill: v })} /></Field><Field label="Difficulty"><Num width={72} min={1} max={40} value={c.dc} onChange={(v) => check(i, { dc: v ?? 10 })} /></Field></div>
            <Field label="Hint before rolling"><input value={c.hint ?? ""} onChange={(x) => check(i, { hint: x.target.value || undefined })} /></Field>
            <Prose kind="narration" label="If it works" rows={2} value={c.success.text} onChange={(v) => check(i, { success: { ...c.success, text: v } })} about={() => `${about()}\nSomebody tried this, and it worked: ${c.label}`} />
            <div className="row nowrap"><Field label="Sets" className="grow"><ListInput value={c.success.setFlags} onChange={(v) => check(i, { success: { ...c.success, setFlags: cut(v) } })} /></Field><Field label="XP"><Num width={64} min={0} value={c.success.xp} onChange={(v) => check(i, { success: { ...c.success, xp: v } })} /></Field></div>
            <Field label="They find"><ItemList value={c.success.items} rs={rs} onChange={(v) => check(i, { success: { ...c.success, items: v } })} /></Field>
            {rs.survival && <Field label="Changes at the camp"><StockInput value={c.success.stock} rs={rs} onChange={(v) => check(i, { success: { ...c.success, stock: v } })} /></Field>}
            <Prose kind="narration" label="If it doesn't" rows={2} value={c.failure.text} onChange={(v) => check(i, { failure: { ...c.failure, text: v } })} about={() => `${about()}\nSomebody tried this, and it didn't work: ${c.label}`} />
            <div className="row nowrap"><Field label="Sets" className="grow"><ListInput value={c.failure.setFlags} onChange={(v) => check(i, { failure: { ...c.failure, setFlags: cut(v) } })} /></Field><Field label="Hurts"><input className="mono" style={{ width: 96 }} value={c.failure.damage ?? ""} placeholder="1d4" onChange={(x) => check(i, { failure: { ...c.failure, damage: x.target.value || undefined } })} /></Field></div>
            {rs.survival && <>
              <div className="row nowrap"><Field label="Whoever tried is now" className="grow"><Pick value={c.failure.conditions?.[0]} empty="As before" options={rs.conditions.map((x) => ({ key: x.key, label: x.name }))} onChange={(v) => check(i, { failure: { ...c.failure, conditions: v ? [v] : undefined } })} /></Field><Field label="Days lost"><Num width={72} min={0} max={30} value={c.failure.days} onChange={(v) => check(i, { failure: { ...c.failure, days: v || undefined } })} /></Field></div>
              <Field label="Changes at the camp"><StockInput value={c.failure.stock} rs={rs} onChange={(v) => check(i, { failure: { ...c.failure, stock: v } })} /></Field>
            </>}
            <Field label="Only offered when"><FlagInput value={c.when ?? ""} flags={flags} onChange={(v) => check(i, { when: v || undefined })} /></Field>
            <div><button className="small danger" onClick={() => up({ checks: cut(checks.filter((_, k) => k !== i)) })}>Remove the roll</button></div>
          </div>
        </Fold>
      ))}
      <div><button className="small" onClick={() => up({ checks: [...checks, { id: `ck${Date.now().toString(36)}`, label: "", skill: rs.skills[0]?.key ?? rs.abilities[0]?.key ?? "", dc: 12, success: { text: "" }, failure: { text: "" } }] })}>＋ Add a roll</button></div>
    </>
  );
}
