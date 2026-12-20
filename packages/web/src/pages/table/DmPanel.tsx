import { useEffect, useState } from "react";
import { MAP_KINDS, TERRAIN, clock, isOn, namesFrom, sayTrigger, freshStory, type MapDoc } from "@tta/engine";
import { Field, Seg } from "../../components/ui.tsx";
import { backend } from "../../lib/backend.ts";
import { gear, quiets, rests } from "../../lib/session.ts";
import { toast } from "../../lib/store.ts";
import type { Send, TableState } from "../../lib/table.ts";

export function DmPanel({ s, send }: { s: TableState; send: Send }) {
  const r = s.room!;
  const [scene, setScene] = useState(r.scene);
  const [narr, setNarr] = useState("");
  const [exact, setExact] = useState<"exact" | "embellish">("exact");
  const [kind, setKind] = useState<MapDoc["kind"]>("dungeon");
  useEffect(() => setScene(r.scene), [r.scene]);
  const playerLink = `${location.origin}/#/t/${r.id}`;
  const dmLink = `${playerLink}?dm=${r.dmKey ?? ""}`;
  const { voices, drafts, ollama, pictures } = gear(s.resources);
  const queued = s.jobs.filter((j) => j.status === "queued").length;
  const copy = (t: string, what: string) => { void navigator.clipboard?.writeText(t).then(() => toast(`${what} copied`, "good"), () => prompt(`Copy the ${what.toLowerCase()}:`, t)); };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="card col" style={{ gap: 8 }}>
        <h4 style={{ margin: 0 }}>Narrate</h4>
        <textarea rows={3} value={narr} onChange={(e) => setNarr(e.target.value)} placeholder="The torches gutter as a cold wind rises from the stairs below…" />
        <div className="row nowrap">
          {drafts && <Seg value={exact} onChange={setExact} options={[{ key: "exact", label: "Read it" }, { key: "embellish", label: "Embellish" }]} />}
          <span className="grow" />
          <button className="primary small" disabled={!narr.trim()} onClick={() => { send({ t: "narrate", text: narr, exact: !drafts || exact === "exact" }); setNarr(""); }}>Narrate</button>
        </div>
        <div className="muted tiny">{`${voices ? "The narrator voice reads it to everyone." : "Everybody sees it, word for word."}${drafts ? " “Embellish” lets the storyteller turn notes into prose first." : ""}`}</div>
      </div>

      <div className="card col" style={{ gap: 8 }}>
        <Field label="The scene right now" hint={voices || ollama ? "Every NPC you talk to knows this." : undefined}>
          <textarea rows={3} value={scene} onChange={(e) => setScene(e.target.value)} placeholder="Night. A storm off the coast. The party is soaked and the inn is full." />
        </Field>
        <div><button className="small" disabled={scene === r.scene} onClick={() => send({ t: "scene.set", text: scene })}>Set the scene</button></div>
      </div>

      <div className="card col" style={{ gap: 8 }}>
        <h4 style={{ margin: 0 }}>Map</h4>
        <select value={r.mapId ?? ""} onChange={(e) => e.target.value && send({ t: "map.select", mapId: e.target.value })}>
          <option value="">Choose a map…</option>
          {s.maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <div className="row nowrap">
          <select value={kind} onChange={(e) => setKind(e.target.value as MapDoc["kind"])}>{MAP_KINDS.filter((k) => k.kind !== "blank").map((k) => <option key={k.kind} value={k.kind}>{k.name}</option>)}</select>
          <button className="small" onClick={() => send({ t: "map.generate", kind })}>Generate new</button>
        </div>
        {s.map && (
          <>
            <label className="check small"><input type="checkbox" checked={s.map.fog.enabled} onChange={(e) => send({ t: "map.fog", enabled: e.target.checked })} /> Fog of war</label>
            {s.map.fog.enabled && (
              <div className="row">
                <button className="small" onClick={() => send({ t: "map.fog", all: true })}>Reveal all</button>
                <button className="small" onClick={() => send({ t: "map.fog", all: false })}>Hide all</button>
                <label className="row small nowrap" style={{ gap: 4 }}>Sight <input type="number" min={1} max={40} defaultValue={r.vision} style={{ width: 56, height: 26 }} onBlur={(e) => send({ t: "map.fog", vision: Number(e.target.value) })} /> cells</label>
              </div>
            )}
            {s.map.notes && <details className="small"><summary className="muted">Map notes</summary><div style={{ whiteSpace: "pre-wrap" }}>{s.map.notes}</div></details>}
          </>
        )}
      </div>

      <TriggerList s={s} send={send} />

      {pictures && <div className="card col" style={{ gap: 8 }}>
        <h4 style={{ margin: 0 }}>The forge</h4>
        <div className="small muted">{queued ? `${queued} ${queued === 1 ? "thing waits" : "things wait"} in the forge queue.` : "Nothing waiting."}{(voices || ollama) && quiets(s.resources) && ` Lighting the forge pauses ${quiets(s.resources)} for everyone until it's done.`}</div>
        <div className="row">
          <button className="small" disabled={!queued || s.resources?.mode === "forge" || !!s.resources?.transition} onClick={() => { if (!(voices || ollama) || !quiets(s.resources) || confirm(`Light the forge now? ${rests(s.resources)} until the queue is done.`)) send({ t: "jobs.run" }); }}>Light the forge</button>
          {s.world && <a className="btn small" href={`#/w/${s.world.id}/forge`} target="_blank" rel="noreferrer">Open the workshop</a>}
        </div>
      </div>}

      {!backend().here && <div className="card col" style={{ gap: 6 }}>
        <h4 style={{ margin: 0 }}>Inviting players</h4>
        <div className="small">Code <b className="mono">{r.id}</b>{r.pin ? <> · PIN <b className="mono">{r.pin}</b></> : null}</div>
        <div className="row">
          <button className="small" onClick={() => copy(playerLink, "Player link")}>Copy player link</button>
          <button className="small ghost" onClick={() => copy(dmLink, "DM link")} title="Opens this table as DM on another device. Keep it to yourself.">Copy DM link</button>
        </div>
        <div className="muted tiny">Players on your network open the link (or the home page and type the code). A TV or laptop can join as the shared table screen.</div>
      </div>}
    </div>
  );
}

/** Every trigger, what it waits for, and a way to set it off early. */
function TriggerList({ s, send }: { s: TableState; send: Send }) {
  const all = s.world?.triggers ?? [], story = s.world?.story ?? freshStory(), [open, setOpen] = useState(false);
  if (!all.length) return null;
  const names = namesFrom({ maps: s.maps.map((m) => ({ ...m, objects: m.id === s.map?.id ? s.map.objects : undefined })), npcs: s.npcs, lore: s.lore, quests: s.quests, triggers: all, rs: s.ruleset ?? undefined, terrain: TERRAIN });
  // what can still happen on this map comes first
  const rank = (t: (typeof all)[number]) => (story.fired[t.id] && !t.repeat ? 2 : t.map && t.map !== s.room?.mapId ? 1 : 0);
  const list = [...all].sort((a, b) => rank(a) - rank(b)), shown = open ? list : list.slice(0, 6);
  return (
    <div className="card col" style={{ gap: 6 }}>
      <div className="row"><h4 className="grow" style={{ margin: 0 }}>Triggers</h4><button className="small ghost" title="Forget what has gone off, the countdowns and the counts" onClick={() => { if (confirm("Start the triggers over? They can all go off again.")) send({ t: "trigger.reset" }); }}>Start over</button></div>
      {Object.entries(story.timers).filter(([, t]) => t.left > 0).map(([k, t]) => <div key={k} className="small">⏳ {t.label ?? k}: {clock(t.left)}{t.label ? "" : <span className="muted"> (players don't see it)</span>}</div>)}
      {shown.map((t) => {
        const say = sayTrigger(t, names), on = isOn(t, story), n = story.fired[t.id] ?? 0;
        return (
          <div key={t.id} className="row nowrap" style={{ gap: 6, opacity: on ? 1 : 0.6, alignItems: "flex-start" }} title={`${say.when}:\n${say.do.join("\n")}`}>
            <input type="checkbox" checked={on} aria-label={`${t.name} is on`} onChange={(e) => send({ t: "trigger.set", id: t.id, on: e.target.checked })} />
            <div className="grow" style={{ minWidth: 0 }}><div className="small ellipsis">{t.name}{n > 0 && <span className="muted tiny"> · went off{n > 1 ? ` ${n} times` : ""}</span>}</div><div className="tiny muted ellipsis">{say.when}</div></div>
            <button className="small" title="Set it off now" disabled={!!s.room?.lobby} onClick={() => send({ t: "trigger.fire", id: t.id })}>⚡</button>
          </div>
        );
      })}
      {list.length > 6 && <button className="small ghost" onClick={() => setOpen(!open)}>{open ? "Show fewer" : `All ${list.length}`}</button>}
    </div>
  );
}
