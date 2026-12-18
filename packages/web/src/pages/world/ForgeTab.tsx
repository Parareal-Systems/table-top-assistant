// The forge queue and the world's asset library. Jobs wait until the GPU is in
// forge mode; then every picture is made first and every mesh after, so each
// model loads only once.

import type { World } from "@tta/engine";
import { Share } from "../../components/Share.tsx";
import { MeshViewer } from "../../components/MeshViewer.tsx";
import { Busy, Empty, Field, Loading } from "../../components/ui.tsx";
import { assetUrl, del, get, post } from "../../lib/api.ts";
import { ConnectDialog } from "../../components/Connections.tsx";
import { backend } from "../../lib/backend.ts";
import { gear, rests, refreshResources, resources, session } from "../../lib/session.ts";
import { timeAgo, toast, useInterval, useLoad, useSignal } from "../../lib/store.ts";
import type { AssetDoc, Job } from "../../lib/types.ts";
import { useState } from "react";

export function ForgeTab({ world, onWorld }: { world: World; onWorld: (w: World) => void }) {
  const jobs = useLoad(() => get<Job[]>("/api/jobs"), []);
  const assets = useLoad(() => get<AssetDoc[]>(`/api/worlds/${world.id}/assets`), [world.id]);
  const res = useSignal(resources);
  const [kind, setKind] = useState<"creature" | "prop">("creature");
  const [subject, setSubject] = useState("");
  const [shown, setShown] = useState<string | null>(null), [connecting, setConnecting] = useState(false);
  const { meshes } = useSignal(session), { voices, pictures } = gear(res);
  const active = (jobs.data ?? []).some((j) => j.status === "running" || j.status === "queued");
  useInterval(() => { void jobs.reload(); if (active) void assets.reload(); }, active || res?.mode === "forge" ? 3000 : 15000);
  if (!jobs.data || !assets.data) return <Loading what="the forge" />;
  const list = jobs.data.filter((j) => j.worldId === world.id).sort((a, b) => b.created - a.created);
  const waiting = list.filter((j) => j.status === "queued").length;
  return (
    <div className={pictures || waiting ? "grid two" : "col"} style={{ alignItems: pictures || waiting ? "start" : undefined }}>
      {!pictures && !waiting && <div className="row small"><span className="muted grow">Pictures you add anywhere in this world are kept here. With a ComfyUI of your own, they can also be painted from a description.</span><button className="small" onClick={() => setConnecting(true)}>Connect ComfyUI</button></div>}
      {(pictures || waiting > 0) && <div className="col">
        <div className="card col">
          <div className="row">
            <h3 className="grow" style={{ margin: 0 }}>Forge queue</h3>
            {res?.mode === "forge"
              ? <span className="badge warn">The forge is lit</span>
              : !pictures ? <button className="primary small" onClick={() => setConnecting(true)}>Connect ComfyUI</button>
              : <Busy className="primary small" disabled={!waiting || !!res?.transition} onClick={async () => { await post("/api/forge/run"); toast("Lighting the forge", "good"); await refreshResources(); }}>Light the forge ({waiting})</Busy>}
            <Busy className="small ghost" onClick={async () => { await post("/api/jobs/clear"); await jobs.reload(); }}>Clear finished</Busy>
          </div>
          <p className="muted small" style={{ margin: 0 }}>{!voices || !pictures ? `${pictures ? "Light the forge" : "Connect your ComfyUI, then light the forge"} to paint everything that's waiting, one picture after another.${backend().here ? " Keep this page open meanwhile; what isn't finished waits for you." : ""}` : !rests(res) ? "ComfyUI is on a machine of its own, so lighting the forge takes nothing from the voices or the storyteller." : `Lighting the forge lends the GPU to the asset engine: ${rests(res).toLowerCase()} until it's done, then the table comes back on its own. Everyone at a table sees the loading screen meanwhile.`}</p>
          {!list.length && <div className="muted small">Nothing queued. Queue textures on the World tab and portraits{meshes ? " or meshes" : ""} on each NPC.</div>}
          {list.map((j) => (
            <div key={j.id} className="col" style={{ gap: 2, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
              <div className="row nowrap">
                <span className={`badge ${j.status === "done" ? "good" : j.status === "failed" ? "bad" : j.status === "running" ? "warn" : ""}`}>{j.status === "running" ? <span className="spinner" style={{ width: 10, height: 10 }} /> : null}{j.status}</span>
                <span className="grow ellipsis">{j.title}</span>
                <span className="muted tiny">{timeAgo(j.updated)}</span>
                {(j.status === "queued" || j.status === "running") && <Busy className="small ghost" onClick={async () => { await post(`/api/jobs/${j.id}/cancel`); await jobs.reload(); }}>Cancel</Busy>}
                {(j.status === "failed" || j.status === "cancelled") && <Busy className="small" onClick={async () => { await post(`/api/jobs/${j.id}/retry`); await jobs.reload(); }}>Retry</Busy>}
              </div>
              {j.error && <div className="small" style={{ color: "var(--danger)" }}>{j.error}</div>}
              {j.status === "running" && j.log.length > 0 && <div className="mono tiny muted ellipsis">{j.log[j.log.length - 1]}</div>}
            </div>
          ))}
        </div>
        {pictures && <div className="card col">
          <h3 style={{ margin: 0 }}>Make something else</h3>
          <div className="row nowrap">
            <select value={kind} onChange={(e) => setKind(e.target.value as "creature" | "prop")} style={{ width: 140 }}><option value="creature">Creature</option><option value="prop">Prop</option></select>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={kind === "creature" ? "a drowned bell-ringer, barnacled and grey" : "a green bronze temple bell"} />
            <Busy className="small" disabled={!subject.trim()} onClick={async () => { await post("/api/jobs", { worldId: world.id, kind, title: `${kind === "creature" ? "Creature" : "Prop"}: ${subject.slice(0, 60)}`, input: { subject } }); setSubject(""); await jobs.reload(); }}>Queue</Busy>
          </div>
          <span className="muted tiny">Concept art in the world's art direction.{meshes && " Build a 3D mesh from any picture in the library."}</span>
        </div>}
      </div>}
      <div className="card col">
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>Library</h3><Share small world={world} kind="ground" onDone={async (b) => { onWorld(b.world); await assets.reload(); }} /></div>
        {!assets.data.length && <Empty>{pictures ? "Nothing forged yet." : "No pictures yet."}</Empty>}
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: 10 }}>
          {assets.data.sort((a, b) => b.updated - a.updated).map((a) => (
            <div key={a.id} className="col" style={{ gap: 4 }}>
              {a.kind === "mesh"
                ? <button style={{ height: 110 }} onClick={() => setShown(shown === a.id ? null : a.id)}>🧊 3D</button>
                : a.mime.startsWith("image/") ? <img src={assetUrl(a.id)} alt={a.title} style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }} loading="lazy" /> : <div className="muted small">{a.kind}</div>}
              <div className="tiny ellipsis" title={a.prompt ?? a.title}>{a.title}</div>
              <div className="row nowrap" style={{ gap: 4 }}>
                <span className="badge" style={{ fontSize: 10 }}>{a.source === "mock" ? "placeholder" : a.kind}</span>
                <span className="grow" />
                {pictures && meshes && a.mime.startsWith("image/") && a.kind !== "texture" && <Busy className="small ghost" title="Build a 3D mesh from this picture" onClick={async () => { await post("/api/jobs", { worldId: world.id, kind: "mesh", title: `Mesh: ${a.title}`, input: { imageAssetId: a.id } }); await jobs.reload(); toast("Mesh queued", "good"); }}>3D</Busy>}
                <Busy className="small ghost" title="Delete" onClick={async () => { if (!confirm(`Delete ${a.title}?`)) return; await del(`/api/assets/${a.id}`); await assets.reload(); }}>✕</Busy>
              </div>
            </div>
          ))}
        </div>
        {shown && <Field label="Mesh preview"><MeshViewer url={assetUrl(shown)} height={300} /></Field>}
      </div>
      {connecting && <ConnectDialog onClose={() => setConnecting(false)} />}
    </div>
  );
}
