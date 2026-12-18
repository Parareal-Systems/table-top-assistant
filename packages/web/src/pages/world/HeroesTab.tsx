// Player cards: ready-made heroes people pick from when they sit down. Players
// can still change everything about them before the story begins.

import { useState } from "react";
import { knowsCalling, type Character, type Ruleset, type World } from "@tta/engine";
import { HeroCard } from "../../components/HeroCard.tsx";
import { Prose, aboutThem } from "../../components/Prose.tsx";
import { SaveOne, Share } from "../../components/Share.tsx";
import { Busy, Empty, Field, Loading, Modal } from "../../components/ui.tsx";
import { del, get, pickFile, post, put } from "../../lib/api.ts";
import { useGear } from "../../lib/session.ts";
import { toast, useLoad } from "../../lib/store.ts";
import { Num, Pick } from "./stage.tsx";

export function HeroesTab({ world, onWorld }: { world: World; onWorld: (w: World) => void }) {
  const all = useLoad(() => get<Character[]>(`/api/worlds/${world.id}/characters`), [world.id]), rs = useLoad(() => get<Ruleset>(`/api/rulesets/${world.rulesetId}`), [world.rulesetId]);
  const [open, setOpen] = useState<Character | "new" | null>(null);
  if (!all.data || !rs.data) return <Loading what="heroes" />;
  const rules = rs.data, heroes = all.data.filter((c) => c.kind === "pc" && !c.draft).sort((a, b) => a.created - b.created);
  if (!rules.classes?.length) return <Empty>{rules.name} has no callings, so there are no hero sheets for it. Use 5E-compatible rules, the grim future or the story game to play with heroes.</Empty>;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <button className="primary" onClick={() => setOpen("new")}>New hero</button>
        <Share world={world} kind="heroes" onDone={async (b) => { onWorld(b.world); await all.reload(); }} />
        <span className="muted small grow">Players choose from these when they sit down, change them, or make their own. In a file they keep every level, skill and item.</span>
      </div>
      {!heroes.length && <Empty>No ready-made heroes yet. Without any, everybody makes their own at the table.</Empty>}
      <div className="row" style={{ gap: 16, alignItems: "stretch" }}>{heroes.map((c) => <div key={c.id} style={{ width: 230 }}><HeroCard ch={c} rs={rules} onClick={() => setOpen(c)} /></div>)}</div>
      {open && <HeroForm key={open === "new" ? "new" : open.id} world={world} rs={rules} hero={open === "new" ? null : open} onClose={() => setOpen(null)} onChanged={async (c) => { await all.reload(); setOpen(c); }} />}
    </div>
  );
}

function HeroForm({ world, rs, hero, onClose, onChanged }: { world: World; rs: Ruleset; hero: Character | null; onClose: () => void; onChanged: (c: Character | null) => Promise<void> }) {
  const classes = rs.classes ?? [], [h, setH] = useState({ name: hero?.name ?? "", classKey: hero?.classKey ?? classes[0]!.key, level: hero?.level ?? 1, ancestry: hero?.ancestry ?? "", background: hero?.background ?? "", appearance: hero?.appearance ?? "", story: hero?.story ?? "", color: hero?.color ?? "#4c8fa8" }), { pictures } = useGear();
  const up = (p: Partial<typeof h>) => setH({ ...h, ...p }), cls = classes.find((c) => c.key === h.classKey), dirty = hero && (["name", "ancestry", "background", "appearance", "story", "color", "classKey"] as const).some((k) => h[k] !== (hero[k] ?? (k === "color" ? "#4c8fa8" : ""))), lost = !!hero && !knowsCalling(rs, hero);
  return (
    <Modal title={hero ? hero.name : "A new hero"} wide onClose={onClose} footer={<>
      {hero && <Busy className="danger" onClick={async () => { if (!confirm(`Delete ${hero.name}, with everything they carry?`)) return; await del(`/api/characters/${hero.id}`); await onChanged(null); }}>Delete</Busy>}
      {hero && <SaveOne world={world} kind="heroes" ids={[hero.id]} dirty={!!dirty && "Save them first"} />}
      <span className="grow" /><button onClick={onClose}>Close</button>
      <Busy className="primary" disabled={!h.name.trim() || (!!hero && !dirty)} onClick={async () => { const c = hero ? await put<Character>(`/api/characters/${hero.id}`, h) : await post<Character>(`/api/worlds/${world.id}/characters`, h); toast(hero ? "Saved" : `${c.name} is ready`, "good"); await onChanged(c); }}>{hero ? "Save" : "Make them"}</Busy>
    </>}>
      <div className="grid" style={{ gridTemplateColumns: hero ? "230px 1fr" : "1fr", gap: 18, alignItems: "start" }}>
        {hero && (
          <div className="col">
            <HeroCard ch={hero} rs={rs} />
            {pictures && <Busy className="small" disabled={!!dirty} title={dirty ? "Save first" : ""} onClick={async () => { await post(`/api/characters/${hero.id}/forge`); toast(`${hero.name} is queued. Light the forge in the Forge tab to paint them.`, "good"); }}>{hero.sprite ? "Paint again" : "Paint them"}</Busy>}
            <Busy className="small" title="PNG, WebP or JPEG. The backdrop is cut away." onClick={async () => { const f = await pickFile("image/png,image/webp,image/jpeg", "dataUrl"); if (f) await onChanged(await post<Character>(`/api/characters/${hero.id}/picture`, { data: f.data })); }}>Use my own picture</Busy>
          </div>
        )}
        <div className="col">
          <div className="row nowrap"><Field label="Name" className="grow"><input autoFocus value={h.name} onChange={(e) => up({ name: e.target.value })} /></Field><Field label="Colour"><input type="color" value={h.color} onChange={(e) => up({ color: e.target.value })} /></Field></div>
          {lost && <Field label="Calling" hint="The one they had isn't in these rules. With another they start over as the same person: their scores, skills and gear are new."><Pick value={cls ? h.classKey : undefined} empty={`${hero.classKey}, not in these rules`} options={classes.map((c) => ({ key: c.key, label: c.name }))} onChange={(v) => up({ classKey: v || hero.classKey })} /></Field>}
          {!hero && <><div className="row nowrap"><Field label="Calling" className="grow"><Pick value={h.classKey} options={classes.map((c) => ({ key: c.key, label: c.name }))} onChange={(v) => v && up({ classKey: v })} /></Field><Field label="Level"><Num width={72} min={1} max={rs.progression?.xp.length ?? 20} value={h.level} onChange={(v) => up({ level: v ?? 1 })} /></Field></div>
            {cls && <p className="muted small" style={{ margin: 0 }}>{cls.summary} Scores, skills and gear start as recommended, and the player can change them.</p>}</>}
          <div className="row nowrap"><Field label="People" className="grow"><input value={h.ancestry} onChange={(e) => up({ ancestry: e.target.value })} placeholder="dwarf" /></Field><Field label="Background" className="grow"><input value={h.background} onChange={(e) => up({ background: e.target.value })} placeholder="ferry pilot" /></Field></div>
          <Prose kind="looks" label="Looks" hint={pictures ? "Their picture is painted from this." : undefined} value={h.appearance} onChange={(v) => up({ appearance: v })} about={() => aboutThem({ ...h, role: cls?.name, appearance: "" })} />
          <Prose kind="story" label="Story" rows={4} value={h.story} onChange={(v) => up({ story: v })} about={() => aboutThem({ ...h, role: cls?.name, story: "" })} />
        </div>
      </div>
    </Modal>
  );
}
