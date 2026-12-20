// What the app is connected to: a Parley for the voices and the storyteller, an
// Ollama for the storyteller alone, a ComfyUI for the pictures. Each does without the other, and whatever needs one
// that isn't there is left out of the pages (see gear() in lib/session.ts).
//
// With a server it's the server that talks to them. Where the app runs inside
// the page, the browser does: Parley and ComfyUI then have to allow this page,
// and the browser has to allow it the way into your network. None of them says
// which went wrong, so this tries to find out.

import { useEffect, useState, type ReactNode } from "react";
import { get, pickFile, post, put } from "../lib/api.ts";
import { backend } from "../lib/backend.ts";
import { brain, gear, refreshResources, refreshSession, resources } from "../lib/session.ts";
import { toast, toastError, useInterval, useLoad, useSignal } from "../lib/store.ts";
import type { ParleyModel, ResourceState } from "../lib/types.ts";
import { Busy, Dot, Field, Loading, Modal } from "./ui.tsx";

interface Connected {
  parley: { url: string; token: boolean; given: string; suggest: string };
  ollama: { url: string; model: string; given: string; suggest: string };
  comfy: { url: string; workflow: string | null; given: string; suggest: string; engine: boolean };
}

/** Addresses a secure page may call without encryption, where the browser allows it at all. */
const nearby = (host: string) => /^(localhost|\[?::1\]?|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(host) || host.endsWith(".local");

function readAddress(given: string, port: string): string {
  const text = given.trim(), full = /^\w+:\/\//.test(text) ? text : `http://${text}`;
  if (!URL.canParse(full) || !/^https?:/.test(full)) throw new Error(`That isn't an address. It looks like http://127.0.0.1:${port}`);
  const u = new URL(full);
  if (location.protocol === "https:" && u.protocol === "http:" && !nearby(u.hostname)) throw new Error(`Browsers only let a secure page call "${u.hostname}" by its number. Use the machine's address on your network, like http://192.168.1.20:${u.port || port}`);
  return full.replace(/\/+$/, "");
}

/** What tells a service apart from anything else at its address, and how it lets a page in. */
interface Known { name: string; path: string; is: (body: Record<string, unknown>) => boolean; letIn: string }
const PARLEY: Known = { name: "Parley", path: "/api/models", is: (b) => "current" in b && "status" in b, letIn: `PARLEY_ALLOWED_ORIGINS=${location.origin}` };
const OLLAMA: Known = { name: "Ollama", path: "/api/tags", is: (b) => Array.isArray(b.models), letIn: `OLLAMA_ORIGINS=${location.origin}` };
const COMFY: Known = { name: "ComfyUI", path: "/system_stats", is: (b) => Array.isArray(b.devices), letIn: `--enable-cors-header ${location.origin}` };

async function reach(url: string, it: Known, token = ""): Promise<void> {
  // the browser may stop here to ask for permission, so there's time to answer
  const ask = (init: RequestInit) => fetch(`${url}${it.path}`, { ...init, cache: "no-store", signal: AbortSignal.timeout(60_000) });
  const r = await ask(token ? { headers: { Authorization: `Bearer ${token}` } } : {}).catch(() => null);
  if (r) {
    const body = await r.json().catch(() => null) as Record<string, unknown> | null;
    if (r.ok && body && it.is(body)) return;
    if (r.status === 401) throw new Error(token ? `${it.name} doesn't accept that token` : `${it.name} asks for a token`);
    throw new Error(`Something answers at ${url}, but it isn't ${it.name}${typeof body?.error === "string" ? `: ${body.error.slice(0, 200)}` : ` (HTTP ${r.status})`}`);
  }
  // newer browsers ask for this machine and for the network apart
  const own = /^(localhost|\[::1\]|127\.)/.test(new URL(url).hostname), states = await Promise.all(["local-network-access", own ? "loopback-network" : "local-network"].map((name) => navigator.permissions?.query({ name: name as PermissionName }).then((p) => p.state, () => "")));
  if (states.includes("denied")) throw new Error("The browser doesn't let this page into your network. Allow \"Local network access\" in the site settings beside the address, then try again");
  if (await ask({ mode: "no-cors" }).then(() => true, () => false)) throw new Error(`${it.name} is there, but it doesn't let this page in. Start it with ${it.letIn}`);
  throw new Error(`Nothing answers at ${url}. Is ${it.name} running? Some browsers also block this kind of call without asking: Chrome and Edge allow it`);
}

function LetIn({ it, how }: { it: Known; how: string }) {
  return (
    <div className="col small" style={{ gap: 6 }}>
      <b>It has to let this page in</b>
      <span>{how}</span>
      <code style={{ userSelect: "all", overflowWrap: "anywhere" }}>{it.letIn}</code>
      <span className="muted">Chrome and Edge then ask once whether this page may reach your local network.</span>
    </div>
  );
}

/** In the top bar: what's connected, and the way to change it. */
export function ConnectChip({ state }: { state: ResourceState | null }) {
  const [open, setOpen] = useState(false), { voices, ollama, pictures } = gear(state);
  const busy = state?.mode === "forge" || !!state?.transition, nothing = !voices && !ollama && !pictures, mind = ollama && brain(state) === "none" ? "ready" : brain(state);
  if (!state) return null;
  return (
    <>
      <button className="small connect" onClick={() => setOpen(true)} title="Voices come from Parley, written answers from Ollama, pictures from ComfyUI. Click to connect any of them">
        {nothing ? "Connect voices or pictures" : <>
          <span title={mind === "none" ? "Parley has no language model loaded, so nobody can answer. Click to pick one" : undefined}>{mind === "loading" ? <span className="spinner" /> : <Dot tone={!voices && !ollama ? "off" : mind === "none" ? "warn" : "good"} />} {mind === "none" ? "Pick a model" : mind === "loading" ? "Loading model" : !voices && ollama ? "Dialog" : "Voices"}</span>
          <span>{state.transition ? <span className="spinner" /> : <Dot tone={!pictures ? "off" : busy ? "warn" : "good"} />} {busy ? "Painting" : "Pictures"}</span>
        </>}
      </button>
      {open && <ConnectDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const now = useLoad(() => get<Connected>("/api/connections"), []), res = useSignal(resources);
  // a table hears how things stand over its socket, this dialog doesn't
  useEffect(() => void refreshResources(), []);
  useInterval(() => void refreshResources(), brain(res) === "loading" ? 1500 : 10000);
  return (
    <Modal title="Connections" onClose={onClose} footer={<button onClick={onClose}>Done</button>}>
      {!now.data ? <Loading what="the connections" /> : (
        <div className="col" style={{ gap: 14 }}>
          <Voices now={now.data.parley} again={now.reload} />
          <Dialog now={now.data.ollama} again={now.reload} />
          <Pictures now={now.data.comfy} again={now.reload} />
        </div>
      )}
    </Modal>
  );
}

async function change(b: unknown, again: () => Promise<void>): Promise<void> {
  await put("/api/connections", b);
  await Promise.all([refreshSession(), refreshResources()]);
  await again();
}

function Service({ name, what, on, up, children }: { name: string; what: string; on: boolean; up: boolean; children: ReactNode }) {
  return (
    <section className="card flat col" aria-label={name}>
      <div className="row"><h3 className="grow" style={{ margin: 0 }}>{name}</h3><span className="small row nowrap" style={{ gap: 6 }}><Dot tone={!on ? "off" : up ? "good" : "bad"} /> {!on ? "Not connected" : up ? "Connected" : "Not answering"}</span></div>
      <p className="muted small" style={{ margin: 0 }}>{what}</p>
      {children}
    </section>
  );
}

function Voices({ now, again }: { now: Connected["parley"]; again: () => Promise<void> }) {
  const [url, setUrl] = useState(now.url || now.suggest), [token, setToken] = useState(""), res = useSignal(resources), { voices } = gear(res);
  const p = res?.services.parley, here = backend().here, mind = brain(res);
  return (
    <Service name="Parley" on={!!now.url} up={voices} what={here
      ? "Voices for the narrator and everybody you meet, who then answer in their own words. It's your own copy: this browser talks to it directly, and the address is only kept here. Having the storyteller draft things takes the app itself."
      : "Voices for the narrator and everybody you meet, and the storyteller, who answers for them and drafts people, lore, quests and triggers. Without it, people speak in the lines you wrote."}>
      {voices && !p?.voice.breeze && <p className="small" style={{ margin: 0, color: "var(--warn)" }}>{p?.voice.up ? "Its Breeze voices are switched off, so people only write. Switch them on in Parley's settings." : "Its voice service isn't answering, so people only write for now."}</p>}
      {mind && p?.model && <Model key={now.url} m={p.model} mind={mind} />}
      <Field label="Address"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:8770" spellCheck={false} inputMode="url" /></Field>
      <Field label="Token" hint="Only if your Parley was set up with one."><input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={now.token ? "The one you gave" : ""} /></Field>
      {here && <LetIn it={PARLEY} how="Put this line in Parley's .env and start it again:" />}
      <div className="row">
        {now.url && <Busy onClick={async () => { await change({ parley: { url: "" } }, again); toast("Parley is disconnected", "info"); }}>Disconnect</Busy>}
        {now.given && <Busy className="ghost" title={now.given} onClick={async () => { await change({ parley: null }, again); toast("Back to the server's own Parley", "good"); }}>Use the server's own</Busy>}
        <span className="grow" />
        <Busy className={voices ? "" : "primary"} disabled={!url.trim()} onClick={async () => {
          const to = here ? readAddress(url, "8770") : url;
          // the token given before isn't shown, so this page can't try it: Parley's own answer tells
          if (here && (token || !now.token || to !== now.url)) await reach(to, PARLEY, token);
          await change({ parley: { url: to, ...(token ? { token } : {}) } }, again); setToken(""); toast("Parley is connected", "good");
        }}>{now.url ? "Connect again" : "Connect Parley"}</Busy>
      </div>
    </Service>
  );
}

/** Answers without voices: a language model of your own. */
function Dialog({ now, again }: { now: Connected["ollama"]; again: () => Promise<void> }) {
  const [url, setUrl] = useState(now.url || now.suggest), res = useSignal(resources), { ollama, voices } = gear(res), here = backend().here;
  const items = res?.services.ollama?.items ?? [], chosen = items.find((i) => i.id === now.model);
  return (
    <Service name="Ollama" on={!!now.url} up={ollama} what="Dialog without voices: people answer in their own words, in writing, and the storyteller drafts people, lore, quests and triggers. If Parley is connected and has a model loaded, Parley answers instead.">
      {now.url && items.length > 0 && <Field label="Language model" hint={chosen?.hosted ? "This one runs online: what's said at the table is sent there." : "Bigger ones talk better and answer slower. It's loaded when somebody first speaks."}><select value={now.model} onChange={(e) => void change({ ollama: { url: now.url, model: e.target.value } }, again).catch(toastError)}>
        {!chosen && <option value={now.model}>{now.model} (not there)</option>}
        {items.map((i) => <option key={i.id} value={i.id}>{i.id}{i.hosted ? " · online" : i.size_gb ? ` · ${i.size_gb.toFixed(1)} GB` : ""}</option>)}
      </select></Field>}
      <Field label="Address"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:11434" spellCheck={false} inputMode="url" /></Field>
      {here && <LetIn it={OLLAMA} how="Start Ollama with this in its environment:" />}
      <div className="row">
        {now.url && <Busy onClick={async () => { await change({ ollama: { url: "" } }, again); toast("Ollama is disconnected", "info"); }}>Disconnect</Busy>}
        {now.given && <Busy className="ghost" title={now.given} onClick={async () => { await change({ ollama: null }, again); toast("Back to the server's own Ollama", "good"); }}>Use the server's own</Busy>}
        <span className="grow" />
        <Busy className={ollama || voices ? "" : "primary"} disabled={!url.trim()} onClick={async () => {
          const to = here ? readAddress(url, "11434") : url;
          if (here) await reach(to, OLLAMA);
          await change({ ollama: { url: to } }, again); toast("Ollama is connected", "good");
        }}>{now.url ? "Connect again" : "Connect Ollama"}</Busy>
      </div>
    </Service>
  );
}

/** Parley's language model. Whatever it has loaded is what's used; only with none loaded does somebody have to pick. */
function Model({ m, mind }: { m: ParleyModel; mind: "ready" | "loading" | "none" }) {
  const items = m.items ?? [], [pick, setPick] = useState(""), want = pick || (mind === "none" ? "" : m.current ?? "");
  useEffect(() => { if (m.status === "loaded" && m.current === pick) setPick(""); }, [m.status, m.current]);
  const other = !!want && mind !== "loading" && (mind === "none" || want !== m.current);
  const name = (i: (typeof items)[number]) => `${i.id}${i.size_gb ? ` · ${i.size_gb.toFixed(1)} GB` : ""}${i.hosted ? ` · online${i.provider ? `, ${i.provider}` : ""}` : i.status === "loaded" ? " · loaded" : i.status === "failed" ? " · didn't load" : ""}`;
  return (
    <div className="col" style={{ gap: 8 }}>
      {mind === "none" && <p className="small" style={{ margin: 0, color: "var(--warn)" }}>No language model is loaded, so nobody can answer.{items.length ? " Pick one to load." : " Parley has none to pick from: put one in its models folder."}</p>}
      {mind === "ready" && !!m.current && (items.find((i) => i.id === m.current)?.hosted ?? m.current.includes(":")) && <p className="small muted" style={{ margin: 0 }}>This one runs online: people answer with it, but drafts and Rewrite need one that runs in Parley itself.</p>}
      {mind === "none" && m.error && <p className="tiny muted" style={{ margin: 0, overflowWrap: "anywhere" }}>{m.error}</p>}
      {items.length > 0 && <div>
        <div className="row nowrap" style={{ alignItems: "flex-end" }}>
          <Field label="Language model" className="grow"><select value={want} disabled={mind === "loading"} onChange={(e) => setPick(e.target.value)}>
            {!want && <option value="">Choose a model…</option>}
            {want && !items.some((i) => i.id === want) && <option value={want}>{want}</option>}
            {items.map((i) => <option key={i.id} value={i.id}>{name(i)}</option>)}
          </select></Field>
          <Busy className={other ? "primary" : ""} disabled={!other} onClick={async () => { resources.set(await post<ResourceState>("/api/parley/model", { model: want })); }}>Load</Busy>
        </div>
        <small className="muted">{mind === "loading" ? <><span className="spinner" /> Loading{m.progress ? `, ${Math.round(m.progress * 100)}%` : "…"}</> : other ? "Everybody who uses this Parley gets it. Loading takes a moment." : mind === "ready" ? "What's loaded is what's used." : ""}</small>
      </div>}
    </div>
  );
}

function Pictures({ now, again }: { now: Connected["comfy"]; again: () => Promise<void> }) {
  const [url, setUrl] = useState(now.url || now.suggest), [flow, setFlow] = useState<{ name: string; text: string } | null>(null), [drop, setDrop] = useState(false);
  const { pictures } = gear(useSignal(resources)), here = backend().here, name = flow?.name ?? (drop ? null : now.workflow);
  return (
    <Service name="ComfyUI" on={!!now.url || now.engine} up={pictures} what={`Paints portraits, creatures, ground and covers from a description. ${here ? "It's your own copy: this browser talks to it directly, and the address is only kept here. " : ""}Without it you can still use your own pictures everywhere.`}>
      {now.engine && <p className="small" style={{ margin: 0 }}>Pictures come from the game asset engine on this server, which is started when there's something to paint. Connect an address to use another ComfyUI instead.</p>}
      <Field label="Address"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://127.0.0.1:8188" spellCheck={false} inputMode="url" /></Field>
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
      {here && <LetIn it={COMFY} how="Start ComfyUI with this added to its command:" />}
      <div className="row">
        {(now.url || now.engine) && <Busy onClick={async () => { await change({ comfy: { url: "" } }, again); toast("ComfyUI is disconnected", "info"); }}>Disconnect</Busy>}
        {now.given && <Busy className="ghost" title={now.given} onClick={async () => { await change({ comfy: null }, again); toast("Back to the server's own", "good"); }}>Use the server's own</Busy>}
        <span className="grow" />
        <Busy className={pictures ? "" : "primary"} disabled={!url.trim()} onClick={async () => {
          const to = here ? readAddress(url, "8188") : url;
          if (here) await reach(to, COMFY);
          await change({ comfy: { url: to, ...(flow ? { workflow: flow } : drop ? { workflow: null } : {}) } }, again);
          setFlow(null); setDrop(false);
          toast("ComfyUI is connected", "good");
        }}>{now.url ? "Connect again" : "Connect ComfyUI"}</Busy>
      </div>
    </Service>
  );
}
