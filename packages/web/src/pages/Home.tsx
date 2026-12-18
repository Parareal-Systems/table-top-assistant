import { useState } from "react";
import type { Ruleset, World } from "@tta/engine";
import { REPO, HostKeyPrompt, OtherHalf, TopBar, WorkshopMode } from "../components/Chrome.tsx";
import { Busy, Empty, Field, Loading, Modal, Seg } from "../components/ui.tsx";
import { ApiError, del, get, pickBinary, pickFile, post, saveBundle, upload } from "../lib/api.ts";
import { backend } from "../lib/backend.ts";
import { session, useGear } from "../lib/session.ts";
import { go, timeAgo, toast, useLoad, useSignal } from "../lib/store.ts";
import type { RoomListing } from "../lib/types.ts";

export function Home() {
  const s = useSignal(session);
  const worlds = useLoad(() => (s.host ? get<World[]>("/api/worlds") : Promise.resolve([] as World[])), [s.host]);
  const rooms = useLoad(() => (s.host ? get<RoomListing[]>("/api/rooms") : Promise.resolve([] as RoomListing[])), [s.host]);
  const [creating, setCreating] = useState<{ from?: Campaign } | null>(null);
  const bundles = useLoad(() => (s.host && s.only !== "play" ? get<Campaign[]>("/api/campaigns") : Promise.resolve([] as Campaign[])), [s.host, s.only]);
  const rules = useLoad(() => (s.host && s.only !== "play" ? get<Pick<Ruleset, "id" | "name">[]>("/api/rulesets") : Promise.resolve([])), [s.host, s.only]);
  const rulesOf = (w: World) => (rules.data?.find((r) => r.id === w.rulesetId)?.name ?? "").replace(/ for .*/, "");
  // bundles of one's own are worlds too, whether or not they have been opened here
  const own = (worlds.data && bundles.data?.filter((x) => !x.sample && !x.problem)) || [], unopened = own.filter((x) => !worlds.data!.some((w) => w.bundle?.key === x.key));
  const open = async (key: string, again = false) => go(`/w/${(await post<World>(`/api/campaigns/${key}/open`, { again })).id}`);

  return (
    <div className="app">
      <TopBar right={<><OtherHalf /><a className="btn small" href="#/credits">Credits</a><WorkshopMode /></>} />
      <main className="page">
        <div className="container">
          <section className="hero">
            {s.only === "create" ? <>
              <h1>The workshop</h1>
              <p className="muted" style={{ maxWidth: 680 }}>Draw maps, write people and quests, set up triggers and change the rules. When it's ready, pack it into a bundle: one file that anybody with Table Top Assistant can play.</p>
              {backend().here && <p className="small" style={{ maxWidth: 680, marginBottom: 0 }}>It all runs in this browser, and what you make stays in it: nothing is uploaded. Clearing the browser's data deletes it, so download a bundle of anything you want to keep.</p>}
            </> : <>
              <h1>Gather round the table</h1>
              <p className="muted" style={{ maxWidth: 680 }}>{s.only === "play" ? "Play a campaign alone or with friends, on one screen or many." : "Build worlds with editable rules and lore, generate maps, give your NPCs voices, and play together on one screen or many."} Dice and chests are rolled by the server, and everyone sees only what their character can see.</p>
              <JoinBox />
            </>}
          </section>

          <HostKeyPrompt />

          {s.host && (
            <>
              <Campaigns change={s.only === "create" ? (from) => setCreating({ from }) : undefined} onAdd={bundles.reload} />
              {s.only !== "play" && <><div className="page-head">
                <h2>Worlds</h2>
                {backend().here && <a className="small" href={SAMPLES} target="_blank" rel="noreferrer" title="Opens the folder on GitHub. Download a .campaign file there, then use “Add a bundle” here">Sample campaigns on GitHub ↗</a>}
                <div className="actions">
                  <Busy onClick={async () => {
                    const f = await pickFile(".json,application/json");
                    if (!f) return;
                    const w = await post<World>("/api/worlds/import", JSON.parse(f.data));
                    toast(`Imported ${w.name}`, "good");
                    go(`/w/${w.id}`);
                  }}>Import world</Busy>
                  <button className="primary" onClick={() => setCreating({})}>New world</button>
                </div>
              </div>
              {worlds.data && bundles.data && !worlds.data.length && !unopened.length && <Empty>No worlds yet. Make one to build a campaign of your own, from scratch or out of one you have.</Empty>}
              <div className="grid cards">
                {unopened.map((x) => (
                  <Busy key={x.key} className="card hover world-card" onClick={() => open(x.key)}>
                    <h3>{x.title}</h3>
                    <p className="muted small" style={{ minHeight: 20 }}>{x.tagline || "No tagline yet"}</p>
                    <div className="row small muted"><span className="badge accent">your bundle</span><span className="grow" /><span>not opened yet</span></div>
                  </Busy>
                ))}
                {worlds.data?.map((w) => {
                  const newer = own.find((x) => x.key === w.bundle?.key && x.version !== w.bundle.version);
                  return (
                    <div key={w.id} className="card hover world-card">
                      <a href={`#/w/${w.id}`}>
                        <h3>{w.name}</h3>
                        <p className="muted small" style={{ minHeight: 20 }}>{w.tagline || "No tagline yet"}</p>
                        <div className="row small muted">{rulesOf(w) && <span className="badge">{rulesOf(w)}</span>}<span className="grow" /><span>{timeAgo(w.updated)}</span></div>
                      </a>
                      {newer && <div className="row small" style={{ marginTop: 10 }}><span className="grow">Its bundle has changed since.</span><Busy className="small" onClick={async () => { if (confirm(`Start "${w.name}" again from its bundle? What you changed in this world since you packed it is lost.`)) await open(newer.key, true); }}>Start again from it</Busy></div>}
                    </div>
                  );
                })}
              </div></>}

              {!!rooms.data?.length && s.only !== "create" && (
                <>
                  <h2 style={{ marginTop: 32 }}>Tables</h2>
                  <div className="panel">
                    {rooms.data.map((r) => {
                      const w = worlds.data?.find((x) => x.id === r.worldId);
                      const online = r.members.filter((m) => m.online);
                      return (
                        <div key={r.id} className="item" style={{ cursor: "default" }}>
                          <span className="badge accent mono">{r.id}</span>
                          <div className="grow">
                            <div>{r.name}</div>
                            <div className="meta">{w?.name ?? "?"} · {modeName(r.mode)} · {online.length ? `${online.map((m) => m.name).join(", ")} at the table` : "empty"}{r.pin ? " · PIN" : ""}</div>
                          </div>
                          <button className="small" onClick={() => openAsDm(r)}>{r.mode === "solo-player" ? "Play" : "Open as DM"}</button>
                          <Busy className="small danger" onClick={async () => { if (!confirm(`Close table ${r.id}? Its log is deleted.`)) return; await del(`/api/rooms/${r.id}`); await rooms.reload(); }}>Close</Busy>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </main>
      {creating && <NewWorld of={creating.from} onClose={() => setCreating(null)} />}
    </div>
  );
}

/** The browser version starts with nothing in it: the campaigns that come along with the app are here. */
const SAMPLES = `${REPO}/tree/main/content/bundles`;

interface Save { key: string; file: string; label: string; saved: string; scene: string; heroes: string[]; mode: string; sameVersion: boolean }
export interface Campaign { key: string; sample: boolean; version: string; title: string; tagline: string; blurb: string; genre: string; length: string; rules: string; has: { scenes: number; maps: number; people: number; creatures: number; ground: number }; cover: string | null; problem?: string; saves: Save[] }

const sit = (room: string) => go(`/t/${room}?seat=1`);

/** Picks up a saved game: the world, the party, the maps and the story. */
async function resume(x: Save): Promise<void> {
  const r = await post<{ room: string; mode: string; dmKey: string; missing: number }>(`/api/campaigns/${x.key}/saves/${encodeURIComponent(x.file)}/resume`);
  back(r);
}
function back(r: { room: string; mode: string; dmKey: string; missing: number }): void {
  if (r.missing) toast(`${r.missing} picture${r.missing === 1 ? " is" : "s are"} missing: is the campaign itself here too?`, "info", 8000);
  if (r.mode === "solo-dm") openAsDm({ id: r.room, dmKey: r.dmKey, mode: r.mode }); else sit(r.room);
}

/** Adds a bundle, and asks before it takes the place of another version. Null: rather not. */
export async function addCampaign(f: Blob): Promise<Campaign | null> {
  try { return await upload<Campaign>("/api/campaigns", f); } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 409) throw e;
    if (!confirm(`${e.message} Games that were started from it go on as they are.`)) return null;
    return upload<Campaign>("/api/campaigns?replace=1", f);
  }
}
/** A fresh game of a campaign, and a seat at it. */
export async function playCampaign(key: string, how: "alone" | "friends" | "dm"): Promise<void> {
  const r = await post<{ room: string; dmKey: string }>(`/api/campaigns/${key}/play`, { mode: how === "alone" ? "solo-player" : "party" });
  if (how === "dm") openAsDm({ id: r.room, dmKey: r.dmKey }, true); else sit(r.room);
}

/** The installed bundles, to play or (with `change`) to make something of. */
function Campaigns({ change, onAdd }: { change?: (x: Campaign) => void; onAdd: () => Promise<void> }) {
  const list = useLoad(() => get<Campaign[]>("/api/campaigns"), []);
  const strays = useLoad(() => get<Save[]>("/api/saves"), []);
  if (!list.data) return null;
  const add = async () => {
    const f = await pickBinary(change ? ".campaign,.zip" : ".campaign,.zip,.json");
    if (!f) return;
    if (/\.json$/i.test(f.name)) { back(await upload<{ room: string; mode: string; dmKey: string; missing: number }>("/api/campaigns/resume", f)); return; }
    const c = await addCampaign(f);
    if (!c) return;
    toast(`Added ${c.title}`, "good");
    await Promise.all([list.reload(), onAdd()]);
  };
  return (
    <>
      <div className="page-head"><h2>{change ? "Bundles" : "Play a campaign"}</h2><span className="muted small grow">{change ? "What you pack shows up here. Any of them can be the start of something new." : "Nobody has to run it: the app can be the game master."}</span><Busy onClick={add} title={change ? "A .campaign file" : "A .campaign file, or a .save.json file to pick up"}>{change ? "Add a bundle" : "Add a campaign or a save"}</Busy></div>
      {!list.data.length && <Empty>No campaigns here yet. {backend().here ? "Download one of the samples linked below and add it here, or make a world of your own and pack it." : "Add a .campaign file somebody sent you, or make a world below and pack it."}</Empty>}
      <div className="campaigns">
        {list.data.map((x) => x.problem ? (
          <article key={x.key} className="campaign"><div className="campaign-in"><h3>{x.title}</h3><p>This campaign can't be opened: {x.problem}</p>{backend().here && <div className="row"><Busy onClick={async () => { await del(`/api/campaigns/${x.key}`); await list.reload(); }}>Remove</Busy></div>}</div></article>
        ) : (
          <article key={x.key} className="campaign" style={x.cover ? { backgroundImage: `url(${backend().file(x.cover)})` } : undefined}>
            <div className="campaign-in">
              <div className="campaign-genre">{x.genre} · {x.length}</div>
              <h3>{x.title}</h3>
              <p>{x.blurb}</p>
              {change ? <div className="row"><button className="primary" onClick={() => change(x)}>Build on this</button>{backend().here && <><Busy onClick={() => saveBundle(x.key)}>Download</Busy><Busy className="ghost" title="Removes the bundle from this browser. Worlds made from it stay." onClick={async () => { if (!confirm(`Remove "${x.title}" from this browser? Worlds made from it stay. Download it first if you want to keep the bundle.`)) return; await del(`/api/campaigns/${x.key}`); await Promise.all([list.reload(), onAdd()]); }}>Remove</Busy></>}</div> : <div className="row"><Busy className="primary" onClick={() => playCampaign(x.key, "alone")}>Play alone</Busy><Busy onClick={() => playCampaign(x.key, "friends")} title="Opens a table with a code your friends can join">With friends</Busy><Busy className="ghost" onClick={() => playCampaign(x.key, "dm")} title="You see everything and run the story; friends join as players">Be the DM</Busy></div>}
              {!change && x.saves.length > 0 && <Saves list={x.saves} reload={list.reload} />}
            </div>
          </article>
        ))}
      </div>
      {!change && !!strays.data?.length && <div className="panel" style={{ marginBottom: 30 }}><div className="panel-head small muted" style={{ padding: "10px 14px 0" }}>Other saved games</div><Saves list={strays.data} reload={strays.reload} /></div>}
    </>
  );
}

function Saves({ list, reload }: { list: Save[]; reload: () => Promise<void> }) {
  const [all, setAll] = useState(false);
  return (
    <div className="saves">
      {(all ? list : list.slice(0, 2)).map((x) => (
        <div key={x.file} className="save">
          <div className="grow"><b className="ellipsis">{x.label}</b><small className="ellipsis" title={x.heroes.join(", ")}>{timeAgo(Date.parse(x.saved))} · {x.scene === x.label ? "" : `${x.scene} · `}{x.heroes.map((h) => h.replace(/, level.*/, "")).join(", ") || "nobody yet"}</small></div>
          <Busy className="small primary" onClick={() => resume(x)}>Resume</Busy>
          <a className="btn small ghost" href={`/api/campaigns/${x.key}/saves/${encodeURIComponent(x.file)}`} download={x.file} title="Keep a copy, or take it to another machine" aria-label={`Download ${x.label}`}>⬇</a>
          <Busy className="small ghost" title="Delete this save" onClick={async () => { if (!confirm(`Delete the save "${x.label}"? This can't be undone.`)) return; await del(`/api/campaigns/${x.key}/saves/${encodeURIComponent(x.file)}`); await reload(); }}>✕</Busy>
        </div>
      ))}
      {list.length > 2 && <button className="small ghost" onClick={() => setAll(!all)}>{all ? "Show fewer" : `${list.length - 2} more`}</button>}
    </div>
  );
}

export function modeName(m: string): string {
  return m === "solo-player" ? "solo, AI game master" : m === "solo-dm" ? "solo DM" : "party";
}

/** Opens a table. In solo-player rooms you sit as the player (the storyteller
 *  is the game master), so the DM key is only kept when asked for. */
export function openAsDm(r: { id: string; dmKey: string; mode?: string }, asDm = r.mode !== "solo-player"): void {
  if (asDm) localStorage.setItem(`tta.dmKey.${r.id}`, r.dmKey);
  else localStorage.removeItem(`tta.dmKey.${r.id}`);
  go(`/t/${r.id}`);
}

function JoinBox() {
  const [code, setCode] = useState("");
  return (
    <form className="row nowrap" style={{ maxWidth: 420, marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); if (code.trim()) go(`/t/${code.trim().toUpperCase()}`); }}>
      <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="code-input" placeholder="Table code, e.g. K7Q2M" maxLength={5} aria-label="Table code" />
      <button className="primary" type="submit">Join a table</button>
    </form>
  );
}

function NewWorld({ of, onClose }: { of?: Campaign; onClose: () => void }) {
  const campaigns = useLoad(() => get<Campaign[]>("/api/campaigns").then((l) => l.filter((x) => !x.problem)), []);
  const rulesets = useLoad(() => get<(Pick<Ruleset, "id" | "name" | "style" | "description">)[]>("/api/rulesets"), []);
  const [name, setName] = useState("");
  const [on, setOn] = useState<string | null>(of?.key ?? null);
  const [whole, setWhole] = useState<"parts" | "all">(of ? "all" : "parts");
  const [rulesetId, setRulesetId] = useState("");
  const [tagline, setTagline] = useState("");
  const [tone, setTone] = useState("");
  const [art, setArt] = useState(""), { drafts, pictures } = useGear();
  if (!campaigns.data || !rulesets.data) return <Modal title="A new world" onClose={onClose}><Loading what="your campaigns" /></Modal>;
  const from = campaigns.data.find((x) => x.key === (on ?? campaigns.data![0]?.key)), copy = !!from && whole === "all";
  const rules = rulesetId || (from ? "" : rulesets.data.find((r) => r.id === "srd5-lite")?.id ?? rulesets.data[0]?.id ?? "");
  return (
    <Modal title="A new world" onClose={onClose} footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy className="primary" disabled={!name.trim()} onClick={async () => {
        const w = await post<World>("/api/worlds", { name, tagline, tone, artDirection: art, ...(from ? { from: from.key } : {}), ...(copy ? { copy } : { rulesetId: rules }) });
        go(`/w/${w.id}`);
      }}>Create world</Busy>
    </>}>
      <div className="col">
        <Field label="Name"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="The Lantern Coast" /></Field>
        <Field label="Built on" hint={from ? brings(from, copy) : `Just the rules. You can ${pictures ? "paint or upload" : "upload"} every picture yourself.`}>
          <select value={from?.key ?? ""} onChange={(e) => setOn(e.target.value)}>
            {campaigns.data.map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}
            <option value="">No campaign</option>
          </select>
        </Field>
        {from && <Field label="Take over"><Seg value={whole} onChange={setWhole} options={[{ key: "parts", label: "Its rules and pictures" }, { key: "all", label: "The whole campaign" }]} /></Field>}
        {!copy && <Field label="Rules" hint={rulesets.data.find((r) => r.id === rules)?.description}>
          <select value={rules} onChange={(e) => setRulesetId(e.target.value)}>
            {from && <option value="">The same as {from.title}</option>}
            {rulesets.data.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>}
        <Field label="Tagline"><input value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder={copy ? from.tagline : "Fog, salt and old bells"} /></Field>
        <Field label="Tone and setting" hint={`${drafts ? "Goes into every NPC and lore entry the storyteller writes." : "What it feels like to be there."}${from ? ` Left empty, it's the one of ${from.title}.` : ""}`}>
          <textarea value={tone} onChange={(e) => setTone(e.target.value)} placeholder="Folk-horror coastal fantasy. Small towns, old superstitions, the sea takes what it is owed." />
        </Field>
        {pictures && <Field label="Art direction" hint={`Goes into every texture and portrait the forge paints.${from ? " Left empty, new pictures match the ones it starts with." : ""}`}>
          <input value={art} onChange={(e) => setArt(e.target.value)} placeholder="painterly, muted colours, overcast light" />
        </Field>}
      </div>
    </Modal>
  );
}

const count = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
function brings(x: Campaign, copy: boolean): string {
  const h = x.has, art = [...count(h.ground, "kind of ground", "kinds of ground"), ...count(h.creatures, "painted creature")];
  const all = copy ? [...count(h.scenes, "scene"), ...count(h.maps, "map"), ...count(h.people, "person", "people"), ...art] : art;
  return `${x.rules}${all.length ? `, with ${all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0]}` : ""}. ${copy ? "It's a copy: the campaign itself stays as it is." : "You make the maps, people and story."}`;
}
