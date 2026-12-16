// Where the app runs inside the page there is no server to name a ComfyUI in
// its settings: you type in the address of your own. The browser is what talks
// to it, so ComfyUI has to allow this page, and the browser has to allow it the
// way into your network. Neither says which of the two went wrong, so this
// tries to find out.

import { useState } from "react";
import { get, pickFile, put } from "../lib/api.ts";
import { refreshResources, refreshSession, resources } from "../lib/session.ts";
import { toast, useLoad, useSignal } from "../lib/store.ts";
import { Busy, Dot, Field, Loading, Modal } from "./ui.tsx";

interface Painter { url: string; workflow: string | null }

/** Addresses a secure page may call without encryption, where the browser allows it at all. */
const nearby = (host: string) => /^(localhost|\[?::1\]?|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(host) || host.endsWith(".local");

function readAddress(given: string): string {
  const text = given.trim(), full = /^\w+:\/\//.test(text) ? text : `http://${text}`;
  if (!URL.canParse(full) || !/^https?:/.test(full)) throw new Error("That isn't an address. It looks like http://127.0.0.1:8188");
  const u = new URL(full);
  if (location.protocol === "https:" && u.protocol === "http:" && !nearby(u.hostname)) throw new Error(`Browsers only let a secure page call "${u.hostname}" by its number. Use the machine's address on your network, like http://192.168.1.20:${u.port || 8188}`);
  return full.replace(/\/+$/, "");
}

async function reach(url: string): Promise<void> {
  // the browser may stop here to ask for permission, so there's time to answer
  const ask = (init: RequestInit) => fetch(`${url}/system_stats`, { ...init, cache: "no-store", signal: AbortSignal.timeout(60_000) });
  let why: unknown;
  try {
    const r = await ask({});
    if (r.ok && Array.isArray((await r.json() as { devices?: unknown }).devices)) return;
    throw new Error(`Something answers at ${url}, but it isn't ComfyUI (HTTP ${r.status})`);
  } catch (e) { why = e; }
  if (why instanceof Error && /isn't ComfyUI/.test(why.message)) throw why;
  const state = await navigator.permissions?.query({ name: "local-network-access" as PermissionName }).then((p) => p.state, () => "");
  if (state === "denied") throw new Error("The browser doesn't let this page into your network. Allow \"Local network access\" in the site settings beside the address, then try again");
  if (await ask({ mode: "no-cors" }).then(() => true, () => false)) throw new Error(`ComfyUI is there, but it doesn't let this page in. Start it with --enable-cors-header ${location.origin}`);
  throw new Error(`Nothing answers at ${url}. Is ComfyUI running? Some browsers also block this kind of call without asking: Chrome and Edge allow it`);
}

export function PainterChip() {
  const res = useSignal(resources), [open, setOpen] = useState(false);
  const f = res?.services.forge, set = !!f && !f.problem, busy = res?.mode === "forge" || !!res?.transition;
  return (
    <>
      <button className="small" onClick={() => setOpen(true)} title="Paints pictures for the jobs on a world's Forge tab">
        {res?.transition ? <span className="spinner" /> : set && <Dot tone={busy ? "warn" : f.up ? "good" : "bad"} />} {!set ? "Connect ComfyUI" : busy ? "Painting" : f.up ? "ComfyUI is ready" : "ComfyUI isn't answering"}
      </button>
      {open && <PainterDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function PainterDialog({ onClose }: { onClose: () => void }) {
  const was = useLoad(() => get<Painter>("/api/painter"), []);
  return <Modal title="Your ComfyUI" onClose={onClose}>{was.data ? <Form was={was.data} onClose={onClose} /> : <Loading what="the address" />}</Modal>;
}

function Form({ was, onClose }: { was: Painter; onClose: () => void }) {
  const [url, setUrl] = useState(was.url), [flow, setFlow] = useState<{ name: string; text: string } | null>(null), [drop, setDrop] = useState(false);
  const name = flow?.name ?? (drop ? null : was.workflow);
  const save = async (to: string) => { await put("/api/painter", { url: to, ...(flow ? { workflow: flow } : drop ? { workflow: null } : {}) }); await refreshSession(); await refreshResources(); };
  return (
    <div className="col">
      <p className="muted small" style={{ margin: 0 }}>ComfyUI paints portraits, creatures, ground and covers from a description. It's your own copy: this browser talks to it directly, and the address is only kept here. Without one you can still use your own pictures everywhere.</p>
      <Field label="Address" hint="On this computer it's usually http://127.0.0.1:8188">
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:8188" autoFocus spellCheck={false} inputMode="url" />
      </Field>
      <div className="field"><span>Workflow</span>
        <div className="row">
          <span className="grow small">{name ?? "The one that comes along (Krea 2 Turbo)"}</span>
          <Busy className="small" onClick={async () => {
            const f = await pickFile(".json,application/json");
            if (!f) return;
            const g = JSON.parse(f.data) as Record<string, { class_type?: string; _meta?: { title?: string } }>;
            if (!Object.values(g).some((n) => n?.class_type === "CLIPTextEncode" && /^(positive|prompt)$/i.test(n._meta?.title ?? ""))) throw new Error("That workflow has no CLIPTextEncode node titled \"Prompt\" or \"Positive\". Export it from ComfyUI in API format");
            setFlow({ name: f.name, text: f.data }); setDrop(false);
          }}>Use another</Busy>
          {name && <button className="small ghost" onClick={() => { setFlow(null); setDrop(true); }}>Back to the first</button>}
        </div>
        <small>Only needed if your ComfyUI has other models. Text to image, exported in API format.</small>
      </div>
      <div className="card flat col small" style={{ gap: 6 }}>
        <b>It has to let this page in</b>
        <span>Start ComfyUI with this added to its command:</span>
        <code style={{ userSelect: "all", overflowWrap: "anywhere" }}>--enable-cors-header {location.origin}</code>
        <span className="muted">Chrome and Edge then ask once whether this page may reach your local network.</span>
      </div>
      <div className="row">
        {was.url && <Busy onClick={async () => { await save(""); toast("Disconnected", "info"); onClose(); }}>Disconnect</Busy>}
        <span className="grow" />
        <button onClick={onClose}>Cancel</button>
        <Busy className="primary" disabled={!url.trim()} onClick={async () => { const to = readAddress(url); await reach(to); await save(to); toast("ComfyUI is connected", "good"); onClose(); }}>Connect</Busy>
      </div>
    </div>
  );
}
