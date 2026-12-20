// Page frame pieces shared by the workshop: top bar, GPU status, host key.

import { useState, type ReactNode } from "react";
import { hostKey, post } from "../lib/api.ts";
import { audio } from "../lib/audio.ts";
import { backend } from "../lib/backend.ts";
import { addressOf, PLAY_AT } from "../lib/handover.ts";
import { gear, otherHalf, quiets, refreshResources, refreshSession, resources, session } from "../lib/session.ts";
import { toast, toastError, useLoad, useSignal } from "../lib/store.ts";
import type { ResourceState } from "../lib/types.ts";
import { ConnectChip } from "./Connections.tsx";
import { Busy, Dot, Modal } from "./ui.tsx";

export const REPO = "https://github.com/Parareal-Systems/table-top-assistant";
/** The workshop that runs in a browser page (packages/browser). */
const WORKSHOP = "https://parareal-systems.github.io/table-top-assistant/";

export function TopBar({ children, right }: { children?: ReactNode; right?: ReactNode }) {
  return (
    <header className="topbar">
      <a className="brand" href="#/"><img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" /> <span>Table Top Assistant</span></a>
      <div className="crumbs">{children}</div>
      <div className="spacer" />
      {right}
      <a className="gh" href={REPO} target="_blank" rel="noreferrer" title="The project on GitHub" aria-label="The project on GitHub">
        <svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" /></svg>
      </a>
    </header>
  );
}

/** From playing to building, and back, where each is an app of its own. If the
 *  other one isn't running, the workshop on GitHub Pages is always there to build,
 *  and to play there's how to start it. */
export function OtherHalf() {
  const { only, other } = useSignal(session), here = backend().here, play = only === "play";
  const at = addressOf(here ? localStorage.getItem(PLAY_AT) ?? "" : otherHalf(other))?.href ?? "";
  // a page on GitHub would have to ask for the way into the network first, only to look
  const up = useLoad(async () => !!at && (here || await fetch(`${at}api/health`, { mode: "no-cors", signal: AbortSignal.timeout(4000) }).then(() => true, () => false)), [at, here]);
  if (!only || up.data === undefined) return null;
  const title = play ? (up.data ? "Make campaigns, in the workshop" : "Make campaigns, in the workshop on GitHub Pages") : up.data ? "Play campaigns, alone or with friends" : "How to start your own table, to play with friends";
  return <a className="btn small" href={up.data ? at : play ? WORKSHOP : `${REPO}#start-it`} {...(up.data ? {} : { target: "_blank", rel: "noreferrer" })} title={title}>{play ? "🔧 Build" : "▶ Play"}</a>;
}

/** Whose turn it is on the GPU. With only voices or only pictures, or the two on different machines, there are no turns to take. */
export function ModeChip({ state, canSwitch, onSwitch }: { state: ResourceState | null; canSwitch: boolean; onSwitch?: (mode: "table" | "forge") => Promise<void> | void }) {
  const [open, setOpen] = useState(false);
  const { voices, ollama, pictures } = gear(state);
  if (!state || !(voices || ollama) || !pictures || !quiets(state)) return null;
  const p = state.services.parley;
  const f = state.services.forge;
  const forge = state.mode === "forge";
  const label = state.transition ? (state.transition.target === "forge" ? "Lighting the forge…" : "Setting the table…") : forge ? "Forge mode" : "Table mode";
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
          <p className="muted">One graphics card runs one thing at a time. <b>Table mode</b> runs the storyteller and the voices (Parley, or Ollama for the storyteller alone). <b>Forge mode</b> runs the game asset engine, which paints textures and portraits and builds 3D meshes. Switching takes a minute or two, and everyone at the table sees a loading screen.</p>
          <dl className="kv">
            <dt>Mode</dt><dd>{forge ? "Forge" : "Table"}{state.transition ? ` → ${state.transition.target}` : ""}</dd>
            <dt>Parley</dt><dd>{p ? (p.up ? `up · ${p.model?.current ?? "no model"} (${p.model?.status ?? "?"})${p.hold?.held ? ` · lent to ${p.hold.by}` : ""}` : `down${p.error ? ` · ${p.error}` : ""}`) : "unknown"}</dd>
            <dt>Voices</dt><dd>{p?.voice?.up ? (p.voice.held ? "resting" : p.voice.breeze ? "ready" : "Breeze is off in Parley, so people only write") : "not reachable"}</dd>
            {state.services.ollama && <><dt>Ollama</dt><dd>{state.services.ollama.up ? `up · ${state.services.ollama.model}` : "not reachable"}</dd></>}
            <dt>Forge</dt><dd>{f ? (f.mock ? "mock (placeholder art)" : f.up ? `running${f.busy ? ` · ${f.busy} jobs in ComfyUI` : ""}` : `stopped${f.problem ? ` · ${f.problem}` : ""}`) : "unknown"}</dd>
          </dl>
          {state.error && <p style={{ color: "var(--danger)" }}>{state.error}</p>}
        </Modal>
      )}
    </>
  );
}

/** Both chips wired to the REST API, for workshop pages. */
export function WorkshopMode() {
  const s = useSignal(session);
  const r = useSignal(resources);
  if (!s.host) return null;
  return <>
    <ModeChip state={r} canSwitch onSwitch={async (mode) => {
      try { resources.set(await post<ResourceState>("/api/resources/mode", { mode })); } catch (e) { toastError(e); }
      setTimeout(() => void refreshResources(), 800);
    }} />
    <ConnectChip state={r} />
  </>;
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
