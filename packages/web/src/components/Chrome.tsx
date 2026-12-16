// Page frame pieces shared by the workshop: top bar, GPU status, host key.

import { useState, type ReactNode } from "react";
import { hostKey, post } from "../lib/api.ts";
import { audio } from "../lib/audio.ts";
import { backend } from "../lib/backend.ts";
import { refreshResources, refreshSession, resources, session } from "../lib/session.ts";
import { toast, toastError, useSignal } from "../lib/store.ts";
import type { ResourceState } from "../lib/types.ts";
import { PainterChip } from "./Painter.tsx";
import { Busy, Dot, Modal } from "./ui.tsx";

export function TopBar({ children, right }: { children?: ReactNode; right?: ReactNode }) {
  return (
    <header className="topbar">
      <a className="brand" href="#/"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" /> <span>Table Top Assistant</span></a>
      <div className="crumbs">{children}</div>
      <div className="spacer" />
      {right}
    </header>
  );
}

export function ModeChip({ state, canSwitch, onSwitch, painting }: { state: ResourceState | null; canSwitch: boolean; onSwitch?: (mode: "table" | "forge") => Promise<void> | void; /** Where nobody plays, it's only about the painter. */ painting?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!state) return null;
  const p = state.services.parley;
  const f = state.services.forge;
  const forge = state.mode === "forge";
  const label = state.transition ? (state.transition.target === "forge" ? "Lighting the forge…" : "Setting the table…") : forge ? "Forge mode" : "Table mode";
  if (painting) return (
    <span className="badge" title={f?.problem ?? "Paints pictures for the jobs on a world's Forge tab"}>
      {state.transition ? <span className="spinner" /> : <Dot tone={forge ? "warn" : f?.up ? "good" : "bad"} />} {forge || state.transition ? "Painting" : f?.up ? "ComfyUI is ready" : "ComfyUI isn't answering"}
    </span>
  );
  return (
    <>
      <button className="small" onClick={() => setOpen(true)} title="What the GPU is doing">
        {state.transition ? <span className="spinner" /> : <Dot tone={forge ? "warn" : p?.up ? "good" : "bad"} />} {label}
      </button>
      {open && (
        <Modal title="The GPU" onClose={() => setOpen(false)} footer={canSwitch && !state.transition && (
          <>
            <button onClick={() => setOpen(false)}>Close</button>
            {forge
              ? <Busy className="primary" onClick={async () => { await onSwitch?.("table"); setOpen(false); }}>Back to the table</Busy>
              : <Busy className="primary" onClick={async () => { await onSwitch?.("forge"); setOpen(false); }}>Light the forge</Busy>}
          </>
        )}>
          <p className="muted">One graphics card runs one thing at a time. <b>Table mode</b> runs the storyteller and the voices (Parley). <b>Forge mode</b> runs the game asset engine, which paints textures and portraits and builds 3D meshes. Switching takes a minute or two, and everyone at the table sees a loading screen.</p>
          <dl className="kv">
            <dt>Mode</dt><dd>{forge ? "Forge" : "Table"}{state.transition ? ` → ${state.transition.target}` : ""}</dd>
            <dt>Parley</dt><dd>{p ? (p.up ? `up · ${p.model?.current ?? "no model"} (${p.model?.status ?? "?"})${p.hold?.held ? ` · lent to ${p.hold.by}` : ""}` : `down${p.error ? ` · ${p.error}` : ""}`) : "unknown"}</dd>
            <dt>Voices</dt><dd>{p?.voice?.up ? (p.voice.held ? "resting" : p.voice.breeze ? "ready" : "Breeze is off in Parley, so people only write") : "not reachable"}</dd>
            <dt>Forge</dt><dd>{f ? (f.mock ? "mock (placeholder art)" : f.up ? `running${f.busy ? ` · ${f.busy} jobs in ComfyUI` : ""}` : `stopped${f.problem ? ` · ${f.problem}` : ""}`) : "unknown"}</dd>
          </dl>
          {state.error && <p style={{ color: "var(--danger)" }}>{state.error}</p>}
        </Modal>
      )}
    </>
  );
}

/** Mode chip wired to the REST API, for workshop pages. */
export function WorkshopMode() {
  const s = useSignal(session);
  const r = useSignal(resources);
  if (backend().here) return <PainterChip />;
  if (!s.host || s.quiet) return null;
  return <ModeChip state={r} canSwitch painting={s.only === "create"} onSwitch={async (mode) => {
    try { resources.set(await post<ResourceState>("/api/resources/mode", { mode })); } catch (e) { toastError(e); }
    setTimeout(() => void refreshResources(), 800);
  }} />;
}

export function SoundToggle() {
  const a = useSignal(audio.state);
  return (
    <button className="small" onClick={() => audio.setMuted(!a.muted)} title={a.muted ? "Turn voices on" : "Mute voices"}>
      {a.muted ? "🔇" : a.playing ? "🔊" : "🔈"}{a.blocked ? " Click to hear" : ""}
    </button>
  );
}

export function HostKeyPrompt() {
  const s = useSignal(session);
  const [key, setKey] = useState(hostKey.get());
  if (!s.checked || s.host) return null;
  return (
    <div className="card" style={{ borderColor: "var(--accent)" }}>
      <h3>{s.only === "play" ? "Starting a game" : "World building"} needs the host key</h3>
      <p className="muted small">You're on another device, or the server runs in a container, so this page asks for the key the server printed when it started. Players joining a table don't need it.</p>
      <div className="row nowrap">
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="Host key" type="password" autoComplete="off" />
        <Busy className="primary" onClick={async () => {
          hostKey.set(key);
          await refreshSession();
          if (session.get().host) { toast("Welcome, host", "good"); await refreshResources(); } else toast("That key didn't work", "error");
        }}>Unlock</Busy>
      </div>
    </div>
  );
}
