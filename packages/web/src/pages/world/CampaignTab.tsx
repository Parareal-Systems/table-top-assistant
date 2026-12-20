// From world to campaign: what still needs fixing, trying it out on a copy,
// and packing it into one file for the start page and for friends.

import { useEffect, useState } from "react";
import type { QuestLine, World } from "@tta/engine";
import { ConnectDialog } from "../../components/Connections.tsx";
import { Prose } from "../../components/Prose.tsx";
import { Busy, Field, Loading } from "../../components/ui.tsx";
import { ApiError, assetUrl, get, pickFile, post, saveBundle } from "../../lib/api.ts";
import { backend } from "../../lib/backend.ts";
import { useGear } from "../../lib/session.ts";
import { go, toast, useLoad } from "../../lib/store.ts";
import { openAsDm, type Campaign } from "../Home.tsx";
import { slug } from "../World.tsx";
import { Pick } from "./stage.tsx";

/** Where in the workshop a problem is fixed. */
const tabFor = (m: string) => (/^trigger/.test(m) ? "triggers" : /^(map|unit|location)/.test(m) ? "maps" : /^player/.test(m) ? "heroes" : /^person|recruit|topic|has a voice that only some tables have/.test(m) ? "npcs" : /^(scene|link|story|quest|there's no quest|a campaign has)/i.test(m) ? "quests" : /^(item|creature|rules|loot)/.test(m) ? "rules" : /^lore/.test(m) ? "lore" : "");

export function CampaignTab({ world }: { world: World }) {
  const check = useLoad(() => get<{ key: string; errors: string[]; warnings: string[] }>(`/api/worlds/${world.id}/check`), [world.id]);
  const quests = useLoad(() => get<QuestLine[]>(`/api/worlds/${world.id}/quests`), [world.id]);
  const [scene, setScene] = useState(""), [connecting, setConnecting] = useState(false), { voices, ollama, pictures } = useGear();
  const [about, setAbout] = useState({ title: world.name, tagline: world.tagline, blurb: "", genre: "", length: "" });
  const [done, setDone] = useState<{ key: string; file: string; bytes: number } | null>(null);
  // packed before, or opened from a bundle: the front page says what it said
  const was = useLoad(() => (world.bundle ? get<Campaign[]>("/api/campaigns").then((l) => l.find((x) => x.key === world.bundle!.key)) : Promise.resolve(undefined)), [world.id]);
  useEffect(() => { const w = was.data; if (w && !w.problem) setAbout((a) => ({ ...a, blurb: a.blurb || w.blurb, genre: a.genre || w.genre, length: a.length || w.length })); }, [was.data]);
  const key = world.bundle && was.data?.title === about.title ? world.bundle.key : slug(about.title);
  const set = (k: keyof typeof about) => (e: { target: { value: string } }) => setAbout({ ...about, [k]: e.target.value });
  const attempt = async (as: "dm" | "player") => { const r = await post<{ room: string; dmKey: string }>(`/api/worlds/${world.id}/try`, { as, ...(scene && as === "dm" ? { scene } : {}) }); if (as === "dm") openAsDm({ id: r.room, dmKey: r.dmKey }); else go(`/t/${r.room}?seat=1`); };
  const pack = async () => {
    const send = (replace: boolean) => post<{ key: string; file: string; bytes: number }>(`/api/worlds/${world.id}/pack`, { ...about, key, replace });
    let r;
    try { r = await send(false); } catch (e) { if (!(e instanceof ApiError) || e.status !== 409) throw e; if (!confirm(`There is already a campaign called "${key}". Replace it? Games that were started from it go on as they are.`)) return; r = await send(true); }
    setDone(r); toast("Packed. It's on the start page now.", "good");
  };
  const c = check.data;
  return (
    <div className="grid two" style={{ alignItems: "start" }}>
      <div className="col">
        <div className="card col">
          <div className="row"><h3 className="grow" style={{ margin: 0 }}>1. Does it hold together?</h3><Busy className="small" onClick={() => check.reload()}>Check again</Busy></div>
          {!c ? (check.error ? <div style={{ color: "var(--danger)" }}>{check.error}</div> : <Loading what="the check" />) : (
            <>
              {!c.errors.length && <div style={{ color: "var(--good)" }}>✓ Everything points somewhere. It can be packed.</div>}
              {c.errors.map((m) => <Line key={m} m={m} world={world} tone="var(--danger)" mark="✕" />)}
              {c.warnings.map((m) => <Line key={m} m={m} world={world} tone="var(--warn)" mark="⚠" />)}
            </>
          )}
        </div>
        <div className="card col">
          <h3 style={{ margin: 0 }}>2. Try it out</h3>
          <p className="muted small" style={{ margin: 0 }}>Opens a table on a copy, with one of your heroes. Nothing that happens there changes this world. Each new try replaces the last one.</p>
          <div className="row">
            <Busy className="primary" onClick={() => attempt("player")}>▶ As a player</Busy>
            <Busy onClick={() => attempt("dm")}>▶ As the DM</Busy>
            <div className="row nowrap small" style={{ gap: 6 }}>from <Pick value={scene} empty="the start" options={(quests.data ?? []).flatMap((q) => q.nodes.map((n) => ({ key: n.id, label: n.title, group: (quests.data?.length ?? 0) > 1 ? q.title : undefined })))} onChange={setScene} /></div>
          </div>
          <span className="muted tiny">As the DM you see every trigger go off in the log, and can set any of them off yourself from the DM tab. Starting at a later scene works for the DM.</span>
          {(!voices || !pictures) && <div className="row small"><span className="grow muted">{voices ? "People speak out loud." : ollama ? "People answer in writing, in their own words." : "People answer in writing, with the lines you wrote."} {pictures ? "Players can have their hero painted." : "Heroes keep the pictures they come with."}</span><button className="small" onClick={() => setConnecting(true)}>{voices ? "Connect ComfyUI" : pictures ? "Connect Parley" : "Connect voices or pictures"}</button></div>}
          {connecting && <ConnectDialog onClose={() => setConnecting(false)} />}
        </div>
      </div>
      <div className="card col">
        <h3 style={{ margin: 0 }}>3. Pack it</h3>
        <p className="muted small" style={{ margin: 0 }}>One file with the maps, people, rules, triggers, player cards and pictures. It shows up on the start page, and friends add it to theirs with “Add a campaign”.</p>
        <Field label="Title"><input value={about.title} onChange={set("title")} /></Field>
        <Field label="Tagline"><input value={about.tagline} onChange={set("tagline")} /></Field>
        <Prose kind="blurb" label="What it's about" hint="No spoilers: players read this before they choose it." value={about.blurb} onChange={(v) => setAbout({ ...about, blurb: v })} about={() => `The campaign "${about.title}". ${about.tagline}\nIts quests: ${(quests.data ?? []).map((q) => `${q.title}: ${q.summary}`).join(" ").slice(0, 1200)}`} />
        <div className="row nowrap"><Field label="Kind" className="grow"><input value={about.genre} onChange={set("genre")} placeholder="Gothic mystery" /></Field><Field label="Length" className="grow"><input value={about.length} onChange={set("length")} placeholder="An evening" /></Field></div>
        <Cover world={world} blurb={about.blurb || about.tagline} />
        <div className="row"><Busy className="primary" disabled={!c || !!c.errors.length || !slug(about.title)} onClick={pack}>Pack the campaign</Busy>{!!c?.errors.length && <span className="small muted">Fix what's marked ✕ first.</span>}</div>
        {done && <div className="card flat col small"><div><b>{done.file}</b> <span className="muted">({(done.bytes / 2 ** 20).toFixed(1)} MB)</span></div><div className="row"><Busy className="small" onClick={() => saveBundle(done.key)}>Download it</Busy><button className="small" onClick={() => go("/")}>Go to the start page</button></div>{!backend().here && <span className="muted tiny">To go on with it as files: <code>npm run campaign:unpack -- {done.key}</code></span>}</div>}
      </div>
    </div>
  );
}

/** The picture on the start page: painted from a sentence, or your own. */
function Cover({ world, blurb }: { world: World; blurb: string }) {
  const w = useLoad(() => get<World>(`/api/worlds/${world.id}`), [world.id, world.updated]), [subject, setSubject] = useState(""), { pictures } = useGear();
  const cover = w.data?.art?.cover;
  return (
    <div className="field"><span>Cover</span>
      <div className="row nowrap" style={{ alignItems: "stretch" }}>
        <div className="cover-thumb" style={cover ? { backgroundImage: `url(${assetUrl(cover)})` } : undefined}>{!cover && "None yet"}</div>
        <div className="col grow" style={{ gap: 6 }}>
          {pictures && <textarea rows={2} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={blurb || "What does it show?"} aria-label="What the cover shows" />}
          <div className="row">
            {pictures && <Busy className="small" disabled={!(subject || blurb).trim()} onClick={async () => { await post(`/api/worlds/${world.id}/cover/forge`, { subject: subject || blurb }); toast("The cover is queued. Light the forge in the Forge tab to paint it.", "good"); }}>Paint it</Busy>}
            <Busy className="small" onClick={async () => { const f = await pickFile("image/png,image/webp,image/jpeg", "dataUrl"); if (!f) return; await post(`/api/worlds/${world.id}/cover`, { data: f.data }); await w.reload(); }}>Use my own picture</Busy>
          </div>
        </div>
      </div>
      <small>A wide picture for the start page.{pictures && " Describe a place, not people: “a lighthouse on a salt flat at dusk”."}</small>
    </div>
  );
}

function Line({ m, world, tone, mark }: { m: string; world: World; tone: string; mark: string }) {
  const tab = tabFor(m);
  return <div className="row nowrap small" style={{ alignItems: "baseline", gap: 6 }}><span style={{ color: tone }}>{mark}</span><span className="grow">{m}</span>{tab && <a href={`#/w/${world.id}/${tab}`}>Go there</a>}</div>;
}
