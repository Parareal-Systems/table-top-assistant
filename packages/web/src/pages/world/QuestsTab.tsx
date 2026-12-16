// Quest lines as branching graphs: scenes joined by choices. Choices can need
// story flags ("has_key & !alarm"); scenes can set flags, reveal lore, hand out
// loot from a table and have the narrator read a line aloud.

import { useEffect, useMemo, useRef, useState } from "react";
import { checkExpr, checkQuest, type LoreEntry, type MapDoc, type Npc, type QuestEdge, type QuestLine, type QuestNode, type QuestNodeType, type Ruleset, type World } from "@tta/engine";
import { BringIn } from "../../components/BringIn.tsx";
import { Prose } from "../../components/Prose.tsx";
import { Busy, Empty, Field, ListInput, Loading, Modal, MultiPick } from "../../components/ui.tsx";
import { del, downloadJson, get, pickFile, post, put } from "../../lib/api.ts";
import { useGear } from "../../lib/session.ts";
import { go, toast, useLoad } from "../../lib/store.ts";
import type { MapSummary } from "../../lib/types.ts";
import { slug } from "../World.tsx";
import { SceneExtras } from "./SceneExtras.tsx";
import { flagsOf } from "./stage.tsx";

const TYPES: QuestNodeType[] = ["start", "scene", "choice", "combat", "social", "explore", "reward", "ending"];
export const NODE_COLORS: Record<QuestNodeType, string> = {
  start: "#5fb3a3", scene: "#998a79", choice: "#e0a84f", combat: "#e06a5a", social: "#b48ad8", explore: "#7aa7e0", reward: "#e7c25a", ending: "#79c27a",
};
const NODE_W = 200, NODE_H = 74;

export function QuestsTab({ world, selected, onWorld }: { world: World; selected?: string; onWorld: (w: World) => void }) {
  const quests = useLoad(() => get<QuestLine[]>(`/api/worlds/${world.id}/quests`), [world.id]);
  const [drafting, setDrafting] = useState(false), [bringing, setBringing] = useState(false), [unsaved, setUnsaved] = useState(false), { voices } = useGear();
  useEffect(() => { if (!selected && quests.data?.length) go(`/w/${world.id}/quests/${quests.data[0].id}`); }, [selected, quests.data]);
  if (!quests.data) return <Loading what="quests" />;
  const q = quests.data.find((x) => x.id === selected);
  return (
    <div className="grid" style={{ gridTemplateColumns: "240px 1fr", gap: 14 }}>
      <div className="col">
        <div className="row nowrap">
          <Busy className="primary grow" onClick={async () => { const nq = await post<QuestLine>(`/api/worlds/${world.id}/quests`, { title: "New quest line" }); await quests.reload(); go(`/w/${world.id}/quests/${nq.id}`); }}>New quest</Busy>
          {voices && <button onClick={() => setDrafting(true)} title="Have the storyteller draft a branching quest">✨ Draft</button>}
        </div>
        <div className="panel list" style={{ padding: 6 }}>
          {quests.data.map((x) => (
            <div key={x.id} className={`item${x.id === selected ? " active" : ""}`} onClick={() => go(`/w/${world.id}/quests/${x.id}`)}>
              <div className="grow"><div className="ellipsis">{x.title}</div><div className="meta">{x.nodes.length} scenes · {x.state.status}</div></div>
            </div>
          ))}
        </div>
        <Busy className="small" onClick={async () => {
          const f = await pickFile(".json,application/json");
          if (!f) return;
          const nq = await post<QuestLine>(`/api/worlds/${world.id}/quests`, JSON.parse(f.data));
          await quests.reload();
          go(`/w/${world.id}/quests/${nq.id}`);
        }}>Import</Busy>
        <button className="small" disabled={unsaved} title={unsaved ? "Save the quest first" : "Scenes from another world or a bundle"} onClick={() => setBringing(true)}>Bring in scenes…</button>
      </div>
      {q ? <QuestEditor key={q.id} world={world} quest={q} onDirty={setUnsaved} onSaved={() => void quests.reload()} /> : <Empty>No quest lines yet.</Empty>}
      {bringing && <BringIn world={world} kind="scenes" onClose={() => setBringing(false)} onDone={async (b) => { onWorld(b.world); await quests.reload(); if (b.questId) go(`/w/${world.id}/quests/${b.questId}`); }} />}
      {drafting && <DraftQuest world={world} onClose={() => setDrafting(false)} onCreated={async (id) => { setDrafting(false); await quests.reload(); go(`/w/${world.id}/quests/${id}`); }} />}
    </div>
  );
}

function QuestEditor({ world, quest, onSaved, onDirty }: { world: World; quest: QuestLine; onSaved: () => void; onDirty: (d: boolean) => void }) {
  const [q, setQ] = useState(quest);
  const [sel, setSel] = useState<{ kind: "node" | "edge"; id: string } | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const lore = useLoad(() => get<LoreEntry[]>(`/api/worlds/${world.id}/lore`), [world.id]);
  const npcs = useLoad(() => get<Npc[]>(`/api/worlds/${world.id}/npcs`), [world.id]);
  const maps = useLoad(() => get<MapSummary[]>(`/api/worlds/${world.id}/maps`), [world.id]);
  const rs = useLoad(() => get<Ruleset>(`/api/rulesets/${world.rulesetId}`), [world.rulesetId]);
  useEffect(() => setQ(quest), [quest]);
  const dirty = JSON.stringify(q) !== JSON.stringify(quest);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty]);
  const problems = useMemo(() => checkQuest(q), [q]);
  const node = sel?.kind === "node" ? q.nodes.find((n) => n.id === sel.id) : undefined;
  const edge = sel?.kind === "edge" ? q.edges.find((e) => e.id === sel.id) : undefined;
  const setNode = (n: QuestNode) => setQ({ ...q, nodes: q.nodes.map((x) => (x.id === n.id ? n : x)) });
  const setEdge = (e: QuestEdge) => setQ({ ...q, edges: q.edges.map((x) => (x.id === e.id ? e : x)) });

  const addNode = () => {
    const id = `qn${Date.now().toString(36)}`;
    const maxX = Math.max(0, ...q.nodes.map((n) => n.x));
    setQ({ ...q, nodes: [...q.nodes, { id, type: "scene", title: "New scene", text: "", dmNotes: "", npcIds: [], onEnter: {}, x: maxX + 260, y: 120 }] });
    setSel({ kind: "node", id });
  };
  const onNodeClick = (id: string) => {
    if (linking && linking !== id) {
      if (!q.edges.some((e) => e.from === linking && e.to === id)) {
        const eid = `qe${Date.now().toString(36)}`;
        setQ({ ...q, edges: [...q.edges, { id: eid, from: linking, to: id, label: "", condition: "" }] });
        setSel({ kind: "edge", id: eid });
      }
      setLinking(null);
      return;
    }
    setSel({ kind: "node", id });
  };

  /** What a scene is about, for rewriting one part of it. */
  const aboutScene = (but: "text" | "dmNotes" | "narrate") => [`Quest: ${q.title}. ${q.summary}`, `Scene: ${node!.title} (${node!.type})`, but !== "text" && node!.text && `What the players find: ${node!.text}`, but !== "dmNotes" && node!.dmNotes && `For the game master only, never to be given away: ${node!.dmNotes}`, but !== "narrate" && node!.onEnter.narrate && `Read aloud at the start: ${node!.onEnter.narrate}`].filter(Boolean).join("\n");
  return (
    <div className="col" style={{ gap: 10, minWidth: 0 }}>
      <div className="row">
        <input value={q.title} onChange={(e) => setQ({ ...q, title: e.target.value })} style={{ maxWidth: 360, fontWeight: 600 }} aria-label="Quest title" />
        <span className={`badge ${q.state.status === "active" ? "good" : ""}`}>{q.state.status}</span>
        <span className="grow" />
        <button onClick={addNode}>Add scene</button>
        <Busy className="primary" disabled={!dirty} onClick={async () => { await put(`/api/quests/${q.id}`, q); onSaved(); toast("Quest saved", "good"); }}>Save</Busy>
        {dirty && <button onClick={() => setQ(quest)}>Undo</button>}
        <button onClick={() => downloadJson(`${slug(q.title)}.quest.json`, q)}>Export</button>
        {q.state.status !== "draft" && <button onClick={() => setQ({ ...q, state: { current: [], visited: [], status: "draft" } })} title="Forget the party's progress">Reset progress</button>}
        <Busy className="danger" onClick={async () => { if (!confirm(`Delete "${q.title}"?`)) return; await del(`/api/quests/${q.id}`); onSaved(); go(`/w/${world.id}/quests`); }}>Delete</Busy>
      </div>
      <input value={q.summary} onChange={(e) => setQ({ ...q, summary: e.target.value })} placeholder="One-line summary for the DM" />
      {problems.length > 0 && <div className="small" style={{ color: "var(--warn)" }}>{problems.map((p) => <div key={p}>⚠ {p}</div>)}</div>}
      <div className="grid" style={{ gridTemplateColumns: "1fr 380px", gap: 12 }}>
        <Graph q={q} sel={sel} linking={linking} onNodeClick={onNodeClick} onEdgeClick={(id) => setSel({ kind: "edge", id })} onMove={(id, x, y) => setQ((cur) => ({ ...cur, nodes: cur.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) }))} onBackground={() => { setSel(null); setLinking(null); }} />
        <div className="col">
          {linking && <div className="card small" style={{ borderColor: "var(--accent)" }}>Click the scene this choice leads to. <button className="small" onClick={() => setLinking(null)}>Cancel</button></div>}
          {node && (
            <div className="card col">
              <div className="row nowrap">
                <Field label="Title" className="grow"><input value={node.title} onChange={(e) => setNode({ ...node, title: e.target.value })} /></Field>
                <Field label="Kind"><select value={node.type} onChange={(e) => setNode({ ...node, type: e.target.value as QuestNodeType })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
              </div>
              <Prose kind="scene" label="What the players experience" rows={4} value={node.text} onChange={(v) => setNode({ ...node, text: v })} about={() => aboutScene("text")} />
              <Prose kind="notes" label="DM notes" value={node.dmNotes} onChange={(v) => setNode({ ...node, dmNotes: v })} about={() => aboutScene("dmNotes")} />
              <h4 style={{ margin: "4px 0 0" }}>When the party gets here</h4>
              <Prose kind="narration" label="Narrator reads aloud" rows={2} value={node.onEnter.narrate ?? ""} onChange={(v) => setNode({ ...node, onEnter: { ...node.onEnter, narrate: v || undefined } })} about={() => aboutScene("narrate")} />
              <div className="grid two">
                <Field label="Set flags"><ListInput value={node.onEnter.setFlags} onChange={(v) => setNode({ ...node, onEnter: { ...node.onEnter, setFlags: v } })} placeholder="has_key" /></Field>
                <Field label="Clear flags"><ListInput value={node.onEnter.clearFlags} onChange={(v) => setNode({ ...node, onEnter: { ...node.onEnter, clearFlags: v } })} /></Field>
                <Field label="Loot"><select value={node.onEnter.lootTable ?? ""} onChange={(e) => setNode({ ...node, onEnter: { ...node.onEnter, lootTable: e.target.value || undefined } })}><option value="">None</option>{rs.data?.lootTables.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field>
                <Field label="XP"><input type="number" value={node.onEnter.xp ?? ""} onChange={(e) => setNode({ ...node, onEnter: { ...node.onEnter, xp: e.target.value ? Number(e.target.value) : undefined } })} /></Field>
              </div>
              <Field label="Reveal lore"><MultiPick options={(lore.data ?? []).filter((l) => l.visibility === "dm").map((l) => ({ id: l.id, label: l.title }))} value={node.onEnter.revealLore ?? []} onChange={(v) => setNode({ ...node, onEnter: { ...node.onEnter, revealLore: v } })} /></Field>
              <Field label="NPCs in this scene"><MultiPick options={(npcs.data ?? []).map((n) => ({ id: n.id, label: n.name }))} value={node.npcIds} onChange={(v) => setNode({ ...node, npcIds: v })} /></Field>
              <Field label="Map"><select value={node.mapId ?? ""} onChange={(e) => setNode({ ...node, mapId: e.target.value || undefined })}><option value="">—</option>{(maps.data ?? []).map((m: Pick<MapDoc, "id" | "name">) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
              {rs.data && <SceneExtras key={node.id} node={node} rs={rs.data} flags={flagsOf([q])} onChange={setNode} />}
              <div className="row">
                <button className="small" onClick={() => setLinking(node.id)}>＋ Add a choice from here</button>
                <span className="grow" />
                <button className="small danger" onClick={() => { setQ({ ...q, nodes: q.nodes.filter((n) => n.id !== node.id), edges: q.edges.filter((e) => e.from !== node.id && e.to !== node.id) }); setSel(null); }}>Delete scene</button>
              </div>
            </div>
          )}
          {edge && (
            <div className="card col">
              <b>Choice: {q.nodes.find((n) => n.id === edge.from)?.title} → {q.nodes.find((n) => n.id === edge.to)?.title}</b>
              <Field label="What the players choose"><input value={edge.label} onChange={(e) => setEdge({ ...edge, label: e.target.value })} /></Field>
              <Field label="Needs (flags)" hint={checkExpr(edge.condition || "1") ?? "e.g. has_key & !alarm_raised. Empty means always open."}>
                <input className="mono" value={edge.condition} onChange={(e) => setEdge({ ...edge, condition: e.target.value })} style={checkExpr(edge.condition || "1") ? { borderColor: "var(--danger)" } : undefined} />
              </Field>
              <div><button className="small danger" onClick={() => { setQ({ ...q, edges: q.edges.filter((e) => e.id !== edge.id) }); setSel(null); }}>Delete choice</button></div>
            </div>
          )}
          {!node && !edge && !linking && <div className="card small muted">Drag scenes to arrange them. Click a scene to edit it, then “Add a choice” and click another scene to link them. Click an arrow to set what the choice needs.</div>}
        </div>
      </div>
    </div>
  );
}

function Graph({ q, sel, linking, onNodeClick, onEdgeClick, onMove, onBackground }: {
  q: QuestLine; sel: { kind: string; id: string } | null; linking: string | null;
  onNodeClick: (id: string) => void; onEdgeClick: (id: string) => void; onMove: (id: string, x: number, y: number) => void; onBackground: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ id: string | null; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const byId = new Map(q.nodes.map((n) => [n.id, n]));
  const current = new Set(q.state.current), visited = new Set(q.state.visited);
  const down = (ev: React.PointerEvent, id: string | null) => {
    ev.stopPropagation();
    (ev.target as Element).setPointerCapture?.(ev.pointerId);
    const n = id ? byId.get(id) : null;
    drag.current = { id, sx: ev.clientX, sy: ev.clientY, ox: n ? n.x : pan.x, oy: n ? n.y : pan.y, moved: false };
  };
  const move = (ev: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = ev.clientX - d.sx, dy = ev.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.id) onMove(d.id, Math.round((d.ox + dx) / 10) * 10, Math.round((d.oy + dy) / 10) * 10);
    else setPan({ x: d.ox + dx, y: d.oy + dy });
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    if (d.id) onNodeClick(d.id); else onBackground();
  };
  return (
    <div ref={box} className="graph" onPointerDown={(e) => down(e, null)} onPointerMove={move} onPointerUp={up} style={{ cursor: linking ? "crosshair" : "grab", touchAction: "none" }}>
      <svg>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#998a79" /></marker>
          <marker id="arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#e0a84f" /></marker>
        </defs>
        <g transform={`translate(${pan.x},${pan.y})`}>
          {q.edges.map((e) => {
            const a = byId.get(e.from), b = byId.get(e.to);
            if (!a || !b) return null;
            const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
            const back = x2 < x1;
            const c = Math.max(60, Math.abs(x2 - x1) / 2);
            const path = back ? `M${x1},${y1} C${x1 + 80},${y1 + 120} ${x2 - 80},${y2 + 120} ${x2},${y2}` : `M${x1},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2},${y2}`;
            const isSel = sel?.kind === "edge" && sel.id === e.id;
            const mx = (x1 + x2) / 2, my = back ? Math.max(y1, y2) + 90 : (y1 + y2) / 2;
            return (
              <g key={e.id} onPointerDown={(ev) => { ev.stopPropagation(); onEdgeClick(e.id); }} style={{ cursor: "pointer" }}>
                <path d={path} fill="none" stroke="transparent" strokeWidth={14} />
                <path d={path} fill="none" stroke={isSel ? "#e0a84f" : "#998a79"} strokeWidth={isSel ? 2.5 : 1.6} strokeDasharray={e.condition ? "6 4" : undefined} markerEnd={`url(#${isSel ? "arrow-sel" : "arrow"})`} />
                {(e.label || e.condition) && (
                  <text x={mx} y={my - 6} textAnchor="middle" fontSize="11.5" fill={isSel ? "#f3cf8a" : "#c9bba9"} style={{ paintOrder: "stroke", stroke: "#1a1613", strokeWidth: 4 }}>
                    {e.label}{e.condition ? ` [${e.condition}]` : ""}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      <div style={{ position: "absolute", left: pan.x, top: pan.y }}>
        {q.nodes.map((n) => {
          const isSel = sel?.kind === "node" && sel.id === n.id;
          return (
            <div key={n.id} onPointerDown={(e) => down(e, n.id)}
              style={{
                position: "absolute", left: n.x, top: n.y, width: NODE_W, height: NODE_H, borderRadius: 10, padding: "8px 10px",
                background: current.has(n.id) ? "#2d2a1c" : "var(--panel-2)", border: `1.5px solid ${isSel ? "var(--accent)" : linking === n.id ? "var(--teal)" : "var(--line-2)"}`,
                borderLeft: `5px solid ${NODE_COLORS[n.type]}`, boxShadow: isSel ? "0 0 0 3px rgba(224,168,79,.25)" : "0 4px 10px rgba(0,0,0,.3)",
                cursor: "pointer", userSelect: "none", opacity: q.state.status !== "draft" && !visited.has(n.id) ? 0.75 : 1,
              }}>
              <div className="tiny" style={{ color: NODE_COLORS[n.type], textTransform: "uppercase", letterSpacing: ".08em", fontWeight: 700 }}>{n.type}{current.has(n.id) ? " · the party is here" : visited.has(n.id) ? " · visited" : ""}</div>
              <div className="ellipsis" style={{ fontWeight: 600 }}>{n.title}</div>
              <div className="muted tiny ellipsis">{n.text}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DraftQuest({ world, onClose, onCreated }: { world: World; onClose: () => void; onCreated: (id: string) => void }) {
  const [request, setRequest] = useState("");
  const [draft, setDraft] = useState<{ quest: QuestLine; problems: string[] } | null>(null);
  return (
    <Modal title="Draft a quest line" onClose={onClose} wide footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy onClick={async () => setDraft(await post<{ quest: QuestLine; problems: string[] }>(`/api/worlds/${world.id}/quests/draft`, { request }))}>{draft ? "Try again" : "Write it"}</Busy>
      {draft && <Busy className="primary" onClick={async () => onCreated((await post<QuestLine>(`/api/worlds/${world.id}/quests`, draft.quest)).id)}>Keep it</Busy>}
    </>}>
      <div className="col">
        <Field label="What is it about?" hint="The storyteller uses the world's lore, NPCs and maps. A branching quest takes up to a minute to write, and needs table mode.">
          <input autoFocus value={request} onChange={(e) => setRequest(e.target.value)} placeholder="the smugglers want the party to steal the lighthouse lens" />
        </Field>
        {draft && (
          <div className="card flat col" style={{ gap: 6 }}>
            <h3 style={{ margin: 0 }}>{draft.quest.title}</h3>
            <div className="muted small">{draft.quest.summary}</div>
            {draft.quest.nodes.map((n) => (
              <div key={n.id} className="small"><span style={{ color: NODE_COLORS[n.type], fontWeight: 700 }}>{n.type}</span> <b>{n.title}</b> — {n.text}
                {draft.quest.edges.filter((e) => e.from === n.id).map((e) => <div key={e.id} className="muted" style={{ marginLeft: 16 }}>→ {e.label || "then"}{e.condition ? ` [${e.condition}]` : ""}: {draft.quest.nodes.find((x) => x.id === e.to)?.title}</div>)}
              </div>
            ))}
            {draft.problems.map((p) => <div key={p} className="small" style={{ color: "var(--warn)" }}>⚠ {p}</div>)}
          </div>
        )}
      </div>
    </Modal>
  );
}
