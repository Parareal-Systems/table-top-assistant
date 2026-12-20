// NPC cards. Each NPC becomes a Parley character (with its own voice and the
// lore it knows) the first time someone talks to it, and the forge can paint
// its portrait and build a 3D mesh from that portrait.

import { useEffect, useState } from "react";
import type { LoreEntry, Npc, QuestLine, Ruleset, World } from "@tta/engine";
import { SaveOne, Share } from "../../components/Share.tsx";
import { MeshViewer } from "../../components/MeshViewer.tsx";
import { Prose, aboutThem } from "../../components/Prose.tsx";
import { Avatar, Busy, Empty, Field, ListInput, Loading, Modal, MultiPick, Seg } from "../../components/ui.tsx";
import { api, assetUrl, del, get, pickFile, post, put } from "../../lib/api.ts";
import { audio } from "../../lib/audio.ts";
import { session, useGear } from "../../lib/session.ts";
import { go, toast, useLoad, useSignal } from "../../lib/store.ts";
import type { Job } from "../../lib/types.ts";
import { voiceName } from "../../lib/voices.ts";
import { Recruit, Shop, Topics } from "./NpcExtras.tsx";
import { flagsOf } from "./stage.tsx";

type Voice = { voice: string; hint: string; builtin: boolean };
type Voices = { voices: Voice[]; shared: Voice[]; effects: { id: string; label: string }[]; narrator: string };

export function NpcsTab({ world, selected, onWorld }: { world: World; selected?: string; onWorld: (w: World) => void }) {
  const npcs = useLoad(() => get<Npc[]>(`/api/worlds/${world.id}/npcs`), [world.id]);
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState(""), { voices, drafts } = useGear();
  if (!npcs.data) return <Loading what="NPCs" />;
  const current = npcs.data.find((n) => n.id === selected);
  if (current) return <NpcEditor key={current.id} world={world} npc={current} onChanged={() => void npcs.reload()} onBack={() => go(`/w/${world.id}/npcs`)} />;
  const shown = npcs.data.filter((n) => !q || `${n.name} ${n.role} ${n.location ?? ""} ${n.faction ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <input placeholder="Search NPCs" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
        <span className="grow" />
        <Share world={world} kind="people" onDone={async (b) => { onWorld(b.world); await npcs.reload(); }} />
        <button className="primary" onClick={() => setCreating(true)}>New NPC</button>
      </div>
      {!npcs.data.length && <Empty>No NPCs yet. {drafts ? "The storyteller can draft one from a few words, or roll one from the tables instantly." : "Roll one from the tables to start with, then make them yours."}</Empty>}
      <div className="grid cards">
        {shown.map((n) => (
          <a key={n.id} className="card hover row nowrap" href={`#/w/${world.id}/npcs/${n.id}`} style={{ color: "inherit", textDecoration: "none", alignItems: "flex-start" }}>
            <Avatar name={n.name} src={n.portrait ? assetUrl(n.portrait) : undefined} size={64} />
            <div className="grow" style={{ minWidth: 0 }}>
              <h3 className="ellipsis" style={{ margin: 0 }}>{n.name}</h3>
              <div className="muted small ellipsis">{[n.role, n.ancestry, n.location].filter(Boolean).join(" · ")}</div>
              <div className="row" style={{ gap: 4, marginTop: 6 }}>
                {voices && n.voice && <span className="badge" title="Voice">🎙 {voiceName(n.voice, n.fx)}</span>}
                {n.mesh && <span className="badge info">3D</span>}
                {n.recruit && <span className="badge accent" title="Can join the party">joins</span>}
                {!!n.shop?.length && <span className="badge">shop</span>}
                {n.known ? <span className="badge good">met</span> : <span className="badge">unmet</span>}
                <span className={`badge ${n.disposition === "hostile" ? "bad" : n.disposition === "friendly" ? "good" : ""}`}>{n.disposition}</span>
              </div>
            </div>
          </a>
        ))}
      </div>
      {creating && <NewNpc world={world} onClose={() => setCreating(false)} onCreated={async (id) => { setCreating(false); await npcs.reload(); go(`/w/${world.id}/npcs/${id}`); }} />}
    </div>
  );
}

function NewNpc({ world, onClose, onCreated }: { world: World; onClose: () => void; onCreated: (id: string) => void }) {
  const [hints, setHints] = useState("");
  const [draft, setDraft] = useState<Partial<Npc> | null>(null);
  const [source, setSource] = useState(""), { voices, drafts } = useGear();
  const make = async (useLlm: boolean) => {
    const r = await post<{ npc: Partial<Npc>; source: string; note?: string }>(`/api/worlds/${world.id}/npcs/draft`, { hints, useLlm });
    setDraft(r.npc);
    setSource(r.source === "llm" ? "Written by the storyteller" : `Rolled from the tables${r.note ? ` (${r.note})` : ""}`);
  };
  return (
    <Modal title="A new NPC" onClose={onClose} wide footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy onClick={() => make(false)}>Roll from tables</Busy>
      {drafts && <Busy onClick={() => make(true)}>✨ Draft with the storyteller</Busy>}
      {draft && <Busy className="primary" onClick={async () => onCreated((await post<Npc>(`/api/worlds/${world.id}/npcs`, draft)).id)}>Keep</Busy>}
    </>}>
      <div className="col">
        {drafts ? <Field label="A few words about them" hint="Optional. The storyteller takes 15 to 40 seconds and needs table mode; the tables are instant.">
          <input autoFocus value={hints} onChange={(e) => setHints(e.target.value)} placeholder="a lighthouse keeper who has seen something in the fog" />
        </Field> : !draft && <p className="muted small" style={{ margin: 0 }}>Rolls a name, a trade, looks, a manner and a secret. Roll again until you like somebody; you can change everything after.</p>}
        {draft && (
          <div className="card flat col" style={{ gap: 6 }}>
            <div className="muted tiny">{source}</div>
            <h3 style={{ margin: 0 }}>{draft.name} <span className="muted small">{draft.role}{draft.ancestry ? `, ${draft.ancestry}` : ""}</span></h3>
            <div className="small"><b>Looks:</b> {draft.appearance}</div>
            <div className="small"><b>Manner:</b> {draft.personality}</div>
            <div className="small"><b>Speaks:</b> {draft.voiceStyle} {voices && draft.voice && <span className="badge">🎙 {voiceName(draft.voice, draft.fx)}</span>}</div>
            <div className="small"><b>Wants:</b> {draft.motivation}</div>
            <div className="small"><b>Secret:</b> {draft.secrets}</div>
            <div className="small"><b>Greeting:</b> “{draft.greeting}”</div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function NpcEditor({ world, npc, onChanged, onBack }: { world: World; npc: Npc; onChanged: () => void; onBack: () => void }) {
  const [n, setN] = useState(npc);
  useEffect(() => setN(npc), [npc]);
  const { voices: talks, pictures } = useGear();
  const voices = useLoad(() => get<Voices>("/api/parley/voices"), [talks]);
  const lore = useLoad(() => get<LoreEntry[]>(`/api/worlds/${world.id}/lore`), [world.id]);
  const jobs = useLoad(() => get<Job[]>("/api/jobs"), []), { meshes } = useSignal(session);
  const rs = useLoad(() => get<Ruleset>(`/api/rulesets/${world.rulesetId}`), [world.rulesetId]);
  const quests = useLoad(() => get<QuestLine[]>(`/api/worlds/${world.id}/quests`), [world.id]);
  const flags = flagsOf(quests.data ?? []);
  const [stats, setStats] = useState(JSON.stringify(npc.stats ?? {}, null, 2));
  const [preview, setPreview] = useState("");
  const dirty = JSON.stringify(n) !== JSON.stringify(npc);
  const up = (p: Partial<Npc>) => setN({ ...n, ...p });
  const mine = (jobs.data ?? []).filter((j) => j.input.npcId === npc.id && (j.status === "queued" || j.status === "running"));
  const save = async () => { await put(`/api/npcs/${n.id}`, n); onChanged(); toast("Saved", "good"); };
  const here = voices.data?.voices ?? [], v = here.length ? here : voices.data?.shared ?? [], effects = voices.data?.effects ?? [];
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <button className="ghost" onClick={onBack}>‹ All NPCs</button>
        <h2 style={{ margin: 0 }}>{npc.name}</h2>
        <span className="grow" />
        <Busy className="primary" disabled={!dirty} onClick={save}>Save</Busy>
        {dirty && <button onClick={() => setN(npc)}>Undo</button>}
        <SaveOne world={world} kind="people" ids={[npc.id]} dirty={dirty && "Save them first"} />
      </div>
      <div className="grid" style={{ gridTemplateColumns: "minmax(260px, 340px) 1fr", gap: 16, alignItems: "start" }}>
        <div className="col">
          <div className="card col">
            {npc.portrait ? <img className="portrait" src={assetUrl(npc.portrait)} alt={`Portrait of ${npc.name}`} /> : <div className="portrait" style={{ display: "grid", placeItems: "center" }}><Avatar name={npc.name} size={96} /></div>}
            <div className="row">
              {pictures && <Busy className="grow" onClick={async () => { await post(`/api/npcs/${npc.id}/forge`, { portrait: true }); await jobs.reload(); toast("Portrait queued for the forge", "good"); }}>{npc.portrait ? "Paint again" : "Paint portrait"}</Busy>}
              {pictures && meshes && <Busy className="grow" disabled={!npc.portrait} title={npc.portrait ? "" : "Needs a portrait first"} onClick={async () => { await post(`/api/npcs/${npc.id}/forge`, { portrait: false, mesh: true }); await jobs.reload(); toast("Mesh queued for the forge", "good"); }}>{npc.mesh ? "Rebuild 3D" : "Build 3D mesh"}</Busy>}
            </div>
            <Busy className="small" title="PNG, WebP or JPEG. The backdrop is cut away, so they can step up to talk." onClick={async () => { const f = await pickFile("image/png,image/webp,image/jpeg", "dataUrl"); if (!f) return; await post(`/api/npcs/${npc.id}/picture`, { data: f.data }); onChanged(); }}>Use my own picture</Busy>
            {mine.length > 0 && <div className="small muted">{mine.map((j) => `${j.title}: ${j.status}`).join(" · ")}. Jobs run when the forge is lit (Forge tab).</div>}
          </div>
          {npc.mesh && <MeshViewer url={assetUrl(npc.mesh)} height={340} />}
          <div className="card col">
            <h3 style={{ margin: 0 }}>Voice</h3>
            <select aria-label="Voice" value={n.voice ?? ""} onChange={(e) => up({ voice: e.target.value })}>
              <option value="">Pick for me</option>
              {v.filter((x) => x.builtin).map((x) => <option key={x.voice} value={x.voice}>{voiceName(x.voice)} ({x.hint}){x.voice === voices.data?.narrator ? ", the narrator's" : ""}</option>)}
              {v.some((x) => !x.builtin) && <optgroup label="Your recorded voices">{v.filter((x) => !x.builtin).map((x) => <option key={x.voice} value={x.voice}>{voiceName(x.voice)}</option>)}</optgroup>}
              {n.voice && !v.some((x) => x.voice === n.voice) && <option value={n.voice}>{voiceName(n.voice)} ({here.length ? "not here" : "only some tables have it"})</option>}
            </select>
            <select aria-label="Voice effect" title="Makes one voice into many: a rat, a giant, somebody on a radio" value={n.fx ?? ""} onChange={(e) => up({ fx: e.target.value })}>
              <option value="">Effect: whatever suits what they are</option>
              <option value="none">No effect</option>
              {effects.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              {n.fx && n.fx !== "none" && !effects.some((x) => x.id === n.fx) && <option value={n.fx}>{n.fx}</option>}
            </select>
            {!talks && <div className="muted tiny">No Parley is connected, so nobody speaks out loud here. Your choice is saved and goes along when you pack the campaign.</div>}
            {talks && voices.data && !here.length && <div className="small" style={{ color: "var(--warn)" }}>Parley has no Breeze voices right now, so people here only write. Switch them on in Parley's settings.</div>}
            {talks && <><div className="row nowrap">
              <input value={preview} onChange={(e) => setPreview(e.target.value)} placeholder={n.greeting || "Say something…"} />
              <Busy className="small" disabled={dirty} title={dirty ? "Save first" : "Hear this NPC"} onClick={async () => {
                const res = await api<Response>("/api/parley/preview", { method: "POST", body: { npcId: n.id, text: preview || n.greeting }, raw: true });
                const url = URL.createObjectURL(await res.blob());
                audio.play(url, n.name);
                onChanged();
              }}>▶ Hear</Busy>
            </div>
            <div className="muted tiny">{npc.parleyId ? `Parley knows them as character #${npc.parleyId}. Send them again after you change who they are.` : "Parley makes a character of them, with a voice, a manner and the lore they know. It happens by itself the first time someone talks to them, or now:"}</div>
            <Busy className={`small${npc.parleyId ? "" : " primary"}`} disabled={dirty} title={dirty ? "Save first" : ""} onClick={async () => { await post(`/api/npcs/${npc.id}/sync`); onChanged(); toast(npc.parleyId ? "Parley is up to date" : `${npc.name} is a Parley character now`, "good"); }}>{npc.parleyId ? "Send to Parley again" : "Send to Parley"}</Busy></>}
          </div>
        </div>
        <div className="col">
        <div className="card col">
          <div className="grid three">
            <Field label="Name"><input value={n.name} onChange={(e) => up({ name: e.target.value })} /></Field>
            <Field label="Role"><input value={n.role} onChange={(e) => up({ role: e.target.value })} /></Field>
            <Field label="People"><input value={n.ancestry} onChange={(e) => up({ ancestry: e.target.value })} /></Field>
            <Field label="Where they're found"><input value={n.location ?? ""} onChange={(e) => up({ location: e.target.value })} /></Field>
            <Field label="Faction"><input value={n.faction ?? ""} onChange={(e) => up({ faction: e.target.value })} /></Field>
            <Field label="Towards the party"><Seg value={n.disposition} onChange={(d) => up({ disposition: d })} options={[{ key: "friendly", label: "Friendly" }, { key: "neutral", label: "Neutral" }, { key: "hostile", label: "Hostile" }]} /></Field>
          </div>
          <Prose kind="looks" label="Appearance" hint={pictures ? "Also the prompt for the portrait." : undefined} value={n.appearance} onChange={(v) => up({ appearance: v })} about={() => aboutThem({ ...n, appearance: "" })} />
          <div className="grid two">
            <Prose kind="manner" label="Personality" value={n.personality} onChange={(v) => up({ personality: v })} about={() => aboutThem({ ...n, personality: "" })} />
            <Prose kind="talk" label="How they talk" value={n.voiceStyle} onChange={(v) => up({ voiceStyle: v })} about={() => aboutThem({ ...n, voiceStyle: "" })} />
            <Prose kind="wants" label="What they want" value={n.motivation} onChange={(v) => up({ motivation: v })} about={() => aboutThem({ ...n, motivation: "" })} />
            <Prose kind="secret" label="Secrets" hint="Only the DM and the NPC know these." value={n.secrets} onChange={(v) => up({ secrets: v })} about={() => aboutThem({ ...n, secrets: "" })} />
          </div>
          <Prose kind="line" line label="First words" value={n.greeting} onChange={(v) => up({ greeting: v })} about={() => `${aboutThem({ ...n, greeting: "" })}\nThis is what they say to strangers who walk up to them.`} />
          <Field label="Lore they know" hint="Besides everything public. They bring it up when its key words are mentioned.">
            <MultiPick options={(lore.data ?? []).filter((l) => l.visibility === "dm" || n.knows.includes(l.id)).map((l) => ({ id: l.id, label: l.title }))} value={n.knows} onChange={(k) => up({ knows: k })} placeholder="Only common knowledge" />
          </Field>
          <div className="grid two">
            <Field label="Tags"><ListInput value={n.tags} onChange={(t) => up({ tags: t })} /></Field>
            <Field label="The players have met them"><label className="check"><input type="checkbox" checked={!!n.known} onChange={(e) => up({ known: e.target.checked })} /> Show their card at the table</label></Field>
          </div>
          <Field label="Game stats" hint="Free-form, for the DM: AC, HP, toughness, weapons…">
            <textarea className="code" style={{ minHeight: 120 }} value={stats} onChange={(e) => { setStats(e.target.value); try { up({ stats: JSON.parse(e.target.value || "{}") }); } catch { /* keep typing */ } }} />
          </Field>
          <div className="row">
            <span className="grow" />
            <Busy className="danger" onClick={async () => { if (!confirm(`Delete ${npc.name}?${npc.parleyId ? " Their Parley character goes too." : ""}`)) return; await del(`/api/npcs/${npc.id}`); onChanged(); onBack(); }}>Delete NPC</Busy>
          </div>
        </div>
        {rs.data && <><Topics n={n} rs={rs.data} flags={flags} up={up} /><Recruit n={n} rs={rs.data} flags={flags} up={up} /><Shop n={n} rs={rs.data} flags={flags} up={up} /></>}
        </div>
      </div>
    </div>
  );
}
