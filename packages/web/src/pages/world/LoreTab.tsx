// The lore codex: places, factions, history... Public entries are seen by
// players; DM entries only by the DM and the NPCs listed as knowing them.
// NPCs recall an entry when one of its keys comes up in conversation.

import { useEffect, useMemo, useState } from "react";
import type { LoreEntry, Npc, World } from "@tta/engine";
import { BringIn } from "../../components/BringIn.tsx";
import { Prose } from "../../components/Prose.tsx";
import { Busy, Empty, Field, ListInput, Loading, Modal, MultiPick, Seg } from "../../components/ui.tsx";
import { del, downloadJson, get, pickFile, post, put } from "../../lib/api.ts";
import { useGear } from "../../lib/session.ts";
import { go, toast, useLoad } from "../../lib/store.ts";
import { slug } from "../World.tsx";

export const LORE_CATEGORIES: LoreEntry["category"][] = ["place", "faction", "person", "history", "item", "creature", "religion", "custom"];

export function LoreTab({ world, selected, onWorld }: { world: World; selected?: string; onWorld: (w: World) => void }) {
  const lore = useLoad(() => get<LoreEntry[]>(`/api/worlds/${world.id}/lore`), [world.id]);
  const npcs = useLoad(() => get<Npc[]>(`/api/worlds/${world.id}/npcs`), [world.id]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("");
  const [drafting, setDrafting] = useState(false), [bringing, setBringing] = useState(false), { voices } = useGear();
  const list = useMemo(() => (lore.data ?? []).filter((l) => (!cat || l.category === cat) && (!q || `${l.title} ${l.keys.join(" ")} ${l.body}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => a.title.localeCompare(b.title)), [lore.data, q, cat]);
  const current = lore.data?.find((l) => l.id === selected);
  const open = (id: string) => go(`/w/${world.id}/lore/${id}`);
  if (!lore.data) return <Loading what="lore" />;
  return (
    <div className="split">
      <div className="col">
        <div className="row nowrap">
          <Busy className="primary grow" onClick={async () => { const l = await post<LoreEntry>(`/api/worlds/${world.id}/lore`, { title: "New entry" }); await lore.reload(); open(l.id); }}>New entry</Busy>
          {voices && <button onClick={() => setDrafting(true)} title="Have the storyteller write one">✨ Draft</button>}
        </div>
        <input placeholder="Search lore" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{LORE_CATEGORIES.map((c) => <option key={c} value={c}>{cap(c)}</option>)}</select>
        <div className="panel list" style={{ padding: 6, maxHeight: "60vh", overflow: "auto" }}>
          {list.map((l) => (
            <div key={l.id} className={`item${l.id === selected ? " active" : ""}`} onClick={() => open(l.id)}>
              <div className="grow"><div className="ellipsis">{l.title}</div><div className="meta">{cap(l.category)}</div></div>
              {l.visibility === "dm" && <span className="badge bad" title="Only the DM sees this">DM</span>}
            </div>
          ))}
          {!list.length && <div className="muted small" style={{ padding: 10 }}>Nothing matches.</div>}
        </div>
        <div className="row">
          <button className="small" onClick={() => downloadJson(`${slug(world.name)}.lore.json`, { entries: lore.data })}>Export</button>
          <Busy className="small" onClick={async () => {
            const f = await pickFile(".json,application/json");
            if (!f) return;
            const r = await post<{ imported: number }>(`/api/worlds/${world.id}/lore/import`, JSON.parse(f.data));
            toast(`Imported ${r.imported} entries`, "good");
            await lore.reload();
          }}>Import</Busy>
          <button className="small" title="From another world or a bundle" onClick={() => setBringing(true)}>Bring in…</button>
        </div>
      </div>
      {current ? <LoreEditor key={current.id} entry={current} npcs={npcs.data ?? []} all={lore.data} onSaved={() => void lore.reload()} onDeleted={async () => { await lore.reload(); go(`/w/${world.id}/lore`); }} />
        : <Empty>Pick an entry, or start a new one. Lore marked public is visible to players; NPCs remember entries when their key words come up.</Empty>}
      {bringing && <BringIn world={world} kind="lore" onClose={() => setBringing(false)} onDone={async (b) => { onWorld(b.world); await lore.reload(); if (b.made.lore) open(b.made.lore[0]!); }} />}
      {drafting && <DraftLore world={world} onClose={() => setDrafting(false)} onCreated={async (id) => { setDrafting(false); await lore.reload(); open(id); }} />}
    </div>
  );
}

function LoreEditor({ entry, npcs, all, onSaved, onDeleted }: { entry: LoreEntry; npcs: Npc[]; all: LoreEntry[]; onSaved: () => void; onDeleted: () => void }) {
  const [l, setL] = useState(entry);
  useEffect(() => setL(entry), [entry]);
  const dirty = JSON.stringify(l) !== JSON.stringify(entry);
  const up = (p: Partial<LoreEntry>) => setL({ ...l, ...p });
  const save = async () => { await put(`/api/lore/${l.id}`, l); onSaved(); toast("Saved", "good"); };
  // knowledge is stored on the NPC side too (npc.knows); keep both in step
  const knowers = npcs.filter((n) => n.knows.includes(l.id)).map((n) => n.id);
  return (
    <div className="card col">
      <div className="row nowrap">
        <Field label="Title" className="grow"><input value={l.title} onChange={(e) => up({ title: e.target.value })} /></Field>
        <Field label="Category"><select value={l.category} onChange={(e) => up({ category: e.target.value as LoreEntry["category"] })}>{LORE_CATEGORIES.map((c) => <option key={c} value={c}>{cap(c)}</option>)}</select></Field>
        <Field label="Who can see it"><Seg value={l.visibility} onChange={(v) => up({ visibility: v })} options={[{ key: "public", label: "Players" }, { key: "dm", label: "DM only" }]} /></Field>
      </div>
      <Field label="Key words" hint="When these come up in a conversation, NPCs who know this entry remember it."><ListInput value={l.keys} onChange={(v) => up({ keys: v })} placeholder="bell, drowned bell, temple" /></Field>
      <Prose kind="lore" label="Text" rows={12} value={l.body} onChange={(v) => up({ body: v })} about={() => `An entry called "${l.title}" (${l.category}). ${l.visibility === "dm" ? "Only the game master sees it." : "Players can read it."}`} />
      <div className="grid two">
        <Field label="Tags"><ListInput value={l.tags} onChange={(v) => up({ tags: v })} /></Field>
        <Field label="Related entries"><MultiPick options={all.filter((x) => x.id !== l.id).map((x) => ({ id: x.id, label: x.title }))} value={l.links ?? []} onChange={(v) => up({ links: v })} /></Field>
      </div>
      <Field label="NPCs who know this" hint={l.visibility === "public" ? "Public lore is common knowledge: every NPC knows it." : "Only these NPCs can talk about it."}>
        <MultiPick options={npcs.map((n) => ({ id: n.id, label: n.name }))} value={knowers} onChange={async (v) => {
          for (const n of npcs) {
            const has = n.knows.includes(l.id), want = v.includes(n.id);
            if (has !== want) await put(`/api/npcs/${n.id}`, { knows: want ? [...n.knows, l.id] : n.knows.filter((x) => x !== l.id) });
          }
          onSaved();
        }} />
      </Field>
      <div className="row">
        <Busy className="primary" disabled={!dirty} onClick={save}>Save</Busy>
        {dirty && <button onClick={() => setL(entry)}>Undo</button>}
        <span className="grow" />
        <Busy className="danger" onClick={async () => { if (!confirm(`Delete "${l.title}"?`)) return; await del(`/api/lore/${l.id}`); onDeleted(); }}>Delete</Busy>
      </div>
    </div>
  );
}

function DraftLore({ world, onClose, onCreated }: { world: World; onClose: () => void; onCreated: (id: string) => void }) {
  const [request, setRequest] = useState("");
  const [draft, setDraft] = useState<Partial<LoreEntry> | null>(null);
  return (
    <Modal title="Draft lore with the storyteller" onClose={onClose} wide footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy onClick={async () => setDraft(await post<Partial<LoreEntry>>(`/api/worlds/${world.id}/lore/draft`, { request }))}>{draft ? "Try again" : "Write it"}</Busy>
      {draft && <Busy className="primary" onClick={async () => onCreated((await post<LoreEntry>(`/api/worlds/${world.id}/lore`, draft)).id)}>Keep it</Busy>}
    </>}>
      <div className="col">
        <Field label="What should it be about?" hint="The storyteller knows the world's tone and existing lore. Writing takes 10 to 40 seconds, and needs table mode."><input autoFocus value={request} onChange={(e) => setRequest(e.target.value)} placeholder="a smugglers' guild that runs the harbour at night" /></Field>
        {draft && (
          <div className="card flat">
            <h3>{draft.title} <span className="badge">{draft.category}</span></h3>
            <p className="muted small">Keys: {draft.keys?.join(", ")}</p>
            <p style={{ whiteSpace: "pre-wrap" }}>{draft.body}</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function cap(s: string): string { return s.charAt(0).toUpperCase() + s.slice(1); }
