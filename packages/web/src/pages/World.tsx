import { useEffect, useRef, useState } from "react";
import { TERRAIN, type Ruleset, type World } from "@tta/engine";
import { HostKeyPrompt, TopBar, WorkshopMode } from "../components/Chrome.tsx";
import { Prose, WritingFor } from "../components/Prose.tsx";
import { Share } from "../components/Share.tsx";
import { Busy, ErrorBox, Field, Loading, Modal, Seg, Tabs } from "../components/ui.tsx";
import { api, assetUrl, del, downloadJson, errorText, get, pickFile, post, put, saveBlob } from "../lib/api.ts";
import { backend } from "../lib/backend.ts";
import { addressOf, handOver, PLAY_AT } from "../lib/handover.ts";
import { otherHalf, session, useGear } from "../lib/session.ts";
import { go, toast, useLoad, useSignal } from "../lib/store.ts";
import type { Job, RoomListing } from "../lib/types.ts";
import { modeName, openAsDm } from "./Home.tsx";
import { RulesTab } from "./world/RulesTab.tsx";
import { LoreTab } from "./world/LoreTab.tsx";
import { NpcsTab } from "./world/NpcsTab.tsx";
import { MapsTab } from "./world/MapsTab.tsx";
import { QuestsTab } from "./world/QuestsTab.tsx";
import { ForgeTab } from "./world/ForgeTab.tsx";
import { TriggersTab } from "./world/TriggersTab.tsx";
import { HeroesTab } from "./world/HeroesTab.tsx";
import { CampaignTab } from "./world/CampaignTab.tsx";

const TABS = [
  { key: "overview", label: "World" },
  { key: "maps", label: "Maps" },
  { key: "npcs", label: "NPCs" },
  { key: "heroes", label: "Heroes" },
  { key: "quests", label: "Quests" },
  { key: "triggers", label: "Triggers" },
  { key: "lore", label: "Lore" },
  { key: "rules", label: "Rules" },
  { key: "forge", label: "Forge" },
  { key: "campaign", label: "Try & pack" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export function WorldPage({ id, tab, sub }: { id: string; tab: string; sub?: string }) {
  const s = useSignal(session);
  const world = useLoad(() => get<World>(`/api/worlds/${id}`), [id, s.host]);
  const [playing, setPlaying] = useState(false);
  const w = world.data, { pictures } = useGear();
  return (
    <div className="app">
      <TopBar right={<><WorkshopMode />{w && <button className="primary small" onClick={() => setPlaying(true)}>▶ Play</button>}</>}>
        <span>/</span><b>{w?.name ?? "…"}</b>
      </TopBar>
      <main className="page">
        <div className="container" style={{ maxWidth: ["maps", "quests", "triggers"].includes(tab) ? 1500 : undefined }}>
          <HostKeyPrompt />
          {world.error && <ErrorBox error={world.error} retry={world.reload} />}
          {!w && !world.error && <Loading what="world" />}
          {w && (
            <WritingFor value={w.id}>
              <Tabs tabs={TABS.map((t) => ({ key: t.key, label: t.key === "forge" && !pictures ? "Pictures" : t.label }))} value={(TABS.some((t) => t.key === tab) ? tab : "overview") as TabKey} onChange={(k) => go(`/w/${id}/${k}`)} />
              {tab === "overview" && <Overview world={w} onSaved={(nw) => world.setData(nw)} />}
              {tab === "rules" && <RulesTab world={w} onWorld={(nw) => world.setData(nw)} />}
              {tab === "lore" && <LoreTab world={w} selected={sub} onWorld={(nw) => world.setData(nw)} />}
              {tab === "npcs" && <NpcsTab world={w} selected={sub} onWorld={(nw) => world.setData(nw)} />}
              {tab === "heroes" && <HeroesTab world={w} onWorld={(nw) => world.setData(nw)} />}
              {tab === "maps" && <MapsTab world={w} selected={sub} onWorld={(nw) => world.setData(nw)} />}
              {tab === "quests" && <QuestsTab world={w} selected={sub} onWorld={(nw) => world.setData(nw)} />}
              {tab === "triggers" && <TriggersTab world={w} sub={sub} onWorld={(nw) => world.setData(nw)} />}
              {tab === "campaign" && <CampaignTab world={w} />}
              {tab === "forge" && <ForgeTab world={w} onWorld={(nw) => world.setData(nw)} />}
            </WritingFor>
          )}
        </div>
      </main>
      {playing && w && <PlayDialog world={w} onClose={() => setPlaying(false)} />}
    </div>
  );
}

/** A workshop isn't where a game with friends is at home, so it asks first. */
function PlayDialog({ world, onClose }: { world: World; onClose: () => void }) {
  const workshop = backend().here || session.get().only === "create";
  const [where, setWhere] = useState<"here" | "there" | null>(workshop ? null : "here"), back = workshop ? () => setWhere(null) : undefined;
  if (where === "here") return <PlayHere world={world} onClose={onClose} onBack={back} />;
  if (where === "there") return <PlayThere world={world} onClose={onClose} onBack={() => setWhere(null)} />;
  return (
    <Modal title="Where do you want to play?" onClose={onClose}>
      <div className="col" style={{ paddingBottom: 10 }}>
        <button className="play-where" autoFocus onClick={() => setWhere("there")}><span>🏠</span><span><b>On another Table Top Assistant</b><small>One that's running on your computer or network. Friends can join, and with Parley connected people speak. It opens in a new tab and takes this world along.</small></span></button>
        <button className="play-where" onClick={() => setWhere("here")}><span>{backend().here ? "🌐" : "🔧"}</span><span><b>{backend().here ? "Here, in this browser" : "Here, in the workshop"}</b><small>{backend().here ? "Nothing to install. Just you: nobody can join. People answer in writing, or out loud with a Parley connected." : "The table opens on the server you're building on."}</small></span></button>
      </div>
    </Modal>
  );
}

function PlayThere({ world, onClose, onBack }: { world: World; onClose: () => void; onBack: () => void }) {
  const [at, setAt] = useState(localStorage.getItem(PLAY_AT) ?? (backend().here ? "http://127.0.0.1:8800" : otherHalf(session.get().other || ":8800")));
  const [state, setState] = useState<"" | "waiting" | "late" | "asked" | "taken">(""), stop = useRef<(() => void) | undefined>(undefined);
  // packed before the click, because only a click may open a tab
  const bundle = useLoad(async () => (await api<Response>(`/api/worlds/${world.id}/bundle`, { raw: true })).arrayBuffer(), [world.id]);
  useEffect(() => () => stop.current?.(), []);
  useEffect(() => { if (state !== "waiting") return; const t = setTimeout(() => setState("late"), 8000); return () => clearTimeout(t); }, [state]);
  const to = addressOf(at), own = !!to && to.href === new URL("./", location.href).href;
  const open = () => {
    stop.current?.();
    localStorage.setItem(PLAY_AT, at.trim());
    try { stop.current = handOver(to!, { title: world.name, bytes: bundle.data! }, { asked: () => setState("asked"), taken: () => setState("taken") }); setState("waiting"); } catch (e) { toast(errorText(e), "error", 8000); }
  };
  const keep = <button className="small" disabled={!bundle.data} onClick={() => saveBlob(`${slug(world.name) || "world"}.campaign`, new Blob([bundle.data!]))}>Download the bundle</button>;
  return (
    <Modal title="Play on another Table Top Assistant" onClose={onClose} footer={<>
      <button onClick={onBack}>Back</button>
      {state === "taken" ? <button className="primary" onClick={onClose}>Done</button> : <button className="primary" disabled={!bundle.data || !to || own} onClick={open}>{bundle.loading && !bundle.data ? <><span className="spinner" /> Packing…</> : state ? "Open it again" : "Open it there"}</button>}
    </>}>
      <div className="col">
        <Field label="Its address" hint="The one you type in to open it. It has to be up to date."><input autoFocus value={at} onChange={(e) => { setAt(e.target.value); setState(""); }} onKeyDown={(e) => { if (e.key === "Enter" && bundle.data && to && !own) open(); }} placeholder="http://192.168.1.20:8800" spellCheck={false} /></Field>
        {own && <p className="small" style={{ margin: 0, color: "var(--warn)" }}>That's this workshop. Enter the address of the other one, or go back and play here.</p>}
        {bundle.error && <p className="small" style={{ margin: 0, color: "var(--danger)" }}>{bundle.error}. “Try &amp; pack” shows what to fix.</p>}
        {state === "" && <p className="muted small" style={{ margin: 0 }}>It opens in a new tab and asks you there before it adds anything. This world stays here as it is; changes you make later have to be sent again.</p>}
        {state === "waiting" && <p className="small" style={{ margin: 0 }} role="status"><span className="spinner" /> Waiting for the other tab…</p>}
        {state === "late" && <div className="col small" role="status" style={{ gap: 8 }}><span>Nothing has answered yet. Is it running at that address? An older version can't take a world in this way: update it, or download the bundle and add it on its start page.</span><div>{keep}</div></div>}
        {state === "asked" && <p className="small" style={{ margin: 0 }} role="status">It's there. Go on in the other tab.</p>}
        {state === "taken" && <p className="small" style={{ margin: 0, color: "var(--good)" }} role="status">✓ Added. Have a good game!</p>}
      </div>
    </Modal>
  );
}

function PlayHere({ world, onClose, onBack }: { world: World; onClose: () => void; onBack?: () => void }) {
  const rooms = useLoad(() => get<RoomListing[]>("/api/rooms"), []);
  const [mode, setMode] = useState<"party" | "solo-dm" | "solo-player">(backend().here ? "solo-dm" : "party");
  const [pin, setPin] = useState("");
  const [name, setName] = useState(`${world.name} session`);
  const mine = rooms.data?.filter((r) => r.worldId === world.id) ?? [];
  return (
    <Modal title="Play" onClose={onClose} footer={<>
      <button onClick={onBack ?? onClose}>{onBack ? "Back" : "Cancel"}</button>
      <Busy className="primary" onClick={async () => {
        const r = await post<RoomListing>("/api/rooms", { worldId: world.id, name, mode, pin });
        openAsDm(r);
      }}>Open a new table</Busy>
    </>}>
      <div className="col">
        {mine.length > 0 && (
          <div className="panel">
            {mine.map((r) => (
              <div key={r.id} className="item" onClick={() => openAsDm(r)}>
                <span className="badge accent mono">{r.id}</span>
                <div className="grow"><div>{r.name}</div><div className="meta">{modeName(r.mode)} · {r.members.filter((m) => m.online).length} online</div></div>
                <span className="muted small">Rejoin ›</span>
              </div>
            ))}
          </div>
        )}
        <Field label="How will you play?">
          <Seg value={mode} onChange={setMode} options={[...(backend().here ? [] : [{ key: "party" as const, label: "Party" }]), { key: "solo-dm", label: "Solo DM" }, { key: "solo-player", label: "Solo player" }]} />
        </Field>
        <p className="muted small" style={{ margin: 0 }}>
          {mode === "party" && "You are the DM. Friends join with the table code on their own devices, or everyone gathers around this screen."}
          {mode === "solo-dm" && "You run the world alone: test encounters, talk to your NPCs, prepare a session."}
          {mode === "solo-player" && "You are the player. The storyteller is your game master: it narrates, asks for rolls and moves the quest along."}
        </p>
        <Field label="Table name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {mode === "party" && <Field label="PIN (optional)" hint="Players need it to join. You can leave it empty on a home network."><input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" /></Field>}
      </div>
    </Modal>
  );
}

function Overview({ world, onSaved }: { world: World; onSaved: (w: World) => void }) {
  const [w, setW] = useState(world);
  const rulesets = useLoad(() => get<Pick<Ruleset, "id" | "name">[]>("/api/rulesets"), []);
  const dirty = JSON.stringify(w) !== JSON.stringify(world), { drafts, pictures } = useGear();
  const set = <K extends keyof World>(k: K, v: World[K]) => setW({ ...w, [k]: v });
  /** Something else about the world was saved: take that, and keep what's being written here. */
  const keep = (nw: World) => { const mine = Object.entries(w).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(world[k as keyof World])); onSaved(nw); setW({ ...nw, ...Object.fromEntries(mine) }); };
  return (
    <div className="grid two" style={{ alignItems: "start" }}>
      <div className="card col">
        <h3>About this world</h3>
        <Field label="Name"><input value={w.name} onChange={(e) => set("name", e.target.value)} /></Field>
        <Field label="Tagline"><input value={w.tagline} onChange={(e) => set("tagline", e.target.value)} /></Field>
        <Field label="Rules">
          <select value={w.rulesetId} onChange={(e) => set("rulesetId", e.target.value)}>
            {rulesets.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>
        <Prose kind="tone" label="Tone and setting" hint={drafts ? "The storyteller reads this before writing NPCs, lore, quests and narration." : "What it feels like to be there."} value={w.tone} onChange={(v) => set("tone", v)} rows={4} about={() => `World: ${w.name}. ${w.tagline}`} />
        {pictures && <Field label="Art direction" hint="Added to every texture and portrait prompt in the forge. Say how things are painted, not where: scenery in here ends up on people's clothes."><input value={w.artDirection} onChange={(e) => set("artDirection", e.target.value)} /></Field>}
        <Field label="World seed" hint="Maps, chests and NPC tables roll from this, so the same seed gives the same world."><input className="mono" value={w.seed} onChange={(e) => set("seed", e.target.value)} /></Field>
        <div className="row">
          <Busy className="primary" disabled={!dirty} onClick={async () => { const nw = await put<World>(`/api/worlds/${w.id}`, w); onSaved(nw); setW(nw); toast("Saved", "good"); }}>Save</Busy>
          {dirty && <button onClick={() => setW(world)}>Undo changes</button>}
          <span className="grow" />
          <Busy title="The whole world as one file, for “Import world” on the start page. Pictures stay here: pack a bundle to send those too" onClick={async () => downloadJson(`${slug(world.name)}.world.json`, await get(`/api/worlds/${world.id}/export`))}>Export all</Busy>
          <Busy className="danger" onClick={async () => {
            if (prompt(`This deletes ${world.name} with all its maps, NPCs, lore and quests. Type the world's name to confirm.`) !== world.name) return;
            await del(`/api/worlds/${world.id}`);
            go("/");
          }}>Delete</Busy>
        </div>
        <div className="row" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
          <span className="muted small grow">Take parts of it along, or get some from elsewhere:</span>
          <Share small world={world} kind="people" dirty={dirty && "Save the world first"} onDone={(b) => { onSaved(b.world); setW(b.world); }} />
        </div>
      </div>
      <div className="col">
        <Textures world={world} dirty={dirty && "Save the world first"} onWorld={keep} />
        <Tales world={world} onWorld={keep} />
      </div>
    </div>
  );
}

function Textures({ world, dirty, onWorld }: { world: World; dirty?: string | false; onWorld: (w: World) => void }) {
  const jobs = useLoad(() => get<Job[]>("/api/jobs"), []), { pictures } = useGear();
  const queued = (key: string) => jobs.data?.some((j) => j.worldId === world.id && j.input.terrainKey === key && (j.status === "queued" || j.status === "running"));
  const [open, setOpen] = useState(false);
  const list = TERRAIN.filter((t) => t.code !== 0);
  const shown = open ? list : list.filter((t) => world.textures[t.key]).concat(list.filter((t) => !world.textures[t.key]).slice(0, 8 - Math.min(8, Object.keys(world.textures).length)));
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 8 }}>
        <h3 className="grow" style={{ margin: 0 }}>Terrain textures</h3>
        <Share small world={world} kind="ground" dirty={dirty} onDone={(b) => onWorld(b.world)} />
        {pictures && <Busy className="small" onClick={async () => { const j = await post<Job[]>(`/api/worlds/${world.id}/textures`, { all: true }); toast(j.length ? `${j.length} textures queued for the forge` : "Every terrain on your maps already has a texture", "good"); await jobs.reload(); }}>Forge all missing</Busy>}
      </div>
      <p className="muted small">{pictures ? "Maps use the colour patterns until the forge paints a seamless texture for a terrain. Textures follow the art direction." : "Maps use colour patterns. Upload a picture that tiles to use that instead."}</p>
      <div className="col" style={{ gap: 4 }}>
        {shown.map((t) => {
          const id = world.textures[t.key];
          return (
            <div key={t.key} className="row nowrap" style={{ gap: 10 }}>
              <span className="swatch" style={{ width: 34, height: 34, background: id ? `url(${assetUrl(id)}) center/cover` : t.color }} />
              <div className="grow"><div>{t.name}</div>{pictures && <div className="muted tiny ellipsis">{t.texturePrompt}</div>}</div>
              {queued(t.key) ? <span className="badge warn">queued</span> : pictures && <Busy className="small" onClick={async () => { await post(`/api/worlds/${world.id}/textures`, { terrainKeys: [t.key] }); await jobs.reload(); toast(`${t.name} queued`, "good"); }}>Forge</Busy>}
              <Busy className="small ghost" title="Upload your own" onClick={async () => {
                const f = await pickFile("image/*", "dataUrl");
                if (!f) return;
                await post(`/api/worlds/${world.id}/assets`, { name: f.name, data: f.data, kind: "texture", ref: t.key });
                onWorld(await get<World>(`/api/worlds/${world.id}`));
              }}>⬆</Busy>
              {id && <Busy className="small ghost" title="Back to the colour pattern" onClick={async () => onWorld(await del<World>(`/api/worlds/${world.id}/textures/${t.key}`))}>✕</Busy>}
            </div>
          );
        })}
      </div>
      <button className="small ghost" style={{ marginTop: 8 }} onClick={() => setOpen(!open)}>{open ? "Show fewer" : `All ${list.length} terrains`}</button>
    </div>
  );
}

function Tales({ world, onWorld }: { world: World; onWorld: (w: World) => void }) {
  const [text, setText] = useState(world.tales.join("\n")), { drafts, pictures } = useGear();
  return (
    <div className="card col">
      <div className="row"><h3 className="grow" style={{ margin: 0 }}>Loading-screen tales</h3>
        {drafts && <Busy className="small" onClick={async () => { const nw = await post<World>(`/api/worlds/${world.id}/tales`); onWorld(nw); setText(nw.tales.join("\n")); }}>Write more</Busy>}
      </div>
      <p className="muted small" style={{ margin: 0 }}>Rumours and sayings shown while everybody waits. One per line.{drafts && pictures && " The storyteller writes new ones before every switch to the forge."}</p>
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} />
      <div><Busy className="small" disabled={text === world.tales.join("\n")} onClick={async () => onWorld(await put<World>(`/api/worlds/${world.id}`, { tales: text.split("\n").map((t) => t.trim()).filter(Boolean) }))}>Save tales</Busy></div>
    </div>
  );
}

export function slug(s: string): string { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "world"; }
