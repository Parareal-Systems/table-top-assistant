// "Bring in": takes single people, maps, creatures, scenes, triggers or lore
// from another world or a bundle. Before anything is copied it shows what else
// has to come along, and what's used from here instead.

import { useEffect, useMemo, useState } from "react";
import type { QuestLine, World } from "@tta/engine";
import { errorText, get, post } from "../lib/api.ts";
import { backend } from "../lib/backend.ts";
import { toast, useLoad } from "../lib/store.ts";
import { Avatar, Busy, Loading, Modal, Tabs } from "./ui.tsx";

export type Kind = "people" | "maps" | "creatures" | "scenes" | "triggers" | "lore";
interface Thing { id: string; name: string; about: string; pic?: string; here?: boolean }
interface Shelf { name: string; rules: string; alike: boolean; goods: Record<Kind, Thing[]> }
interface Line { kind: Kind; id: string; name: string; why?: string; off?: boolean }
interface Plan { picked: Line[]; along: Line[]; here: Line[]; items: string[]; tables: string[]; notes: string[] }
export interface Brought { world: World; made: Partial<Record<Kind, string[]>>; questId?: string; plan: Plan; ownRules: boolean }

const KINDS: { key: Kind; label: string; one: string }[] = [
  { key: "people", label: "People", one: "person" }, { key: "maps", label: "Maps", one: "map" }, { key: "creatures", label: "Creatures", one: "creature" },
  { key: "scenes", label: "Scenes", one: "scene" }, { key: "triggers", label: "Triggers", one: "trigger" }, { key: "lore", label: "Lore", one: "lore entry" },
];
const one = (k: Kind) => KINDS.find((x) => x.key === k)!.one, key = (l: { kind: Kind; id: string }) => `${l.kind}:${l.id}`;

export function BringIn({ world, kind, onClose, onDone }: { world: World; kind: Kind; onClose: () => void; onDone: (b: Brought) => unknown }) {
  const worlds = useLoad(() => get<World[]>("/api/worlds"), []), bundles = useLoad(() => get<{ key: string; title: string; problem?: string }[]>("/api/campaigns"), []), quests = useLoad(() => get<QuestLine[]>(`/api/worlds/${world.id}/quests`), [world.id]);
  const [from, setFrom] = useState(""), [tab, setTab] = useState<Kind>(kind), [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]), [without, setWithout] = useState<string[]>([]), [quest, setQuest] = useState("");
  const others = useMemo(() => (worlds.data ?? []).filter((w) => w.id !== world.id), [worlds.data]), files = (bundles.data ?? []).filter((c) => !c.problem);
  const [src, id] = from ? [from.slice(0, from.indexOf(":")), from.slice(from.indexOf(":") + 1)] : ["", ""];
  const shelf = useLoad(async () => (from ? get<Shelf>(`/api/worlds/${world.id}/bring?${src}=${encodeURIComponent(id)}`) : undefined), [from]);
  const [plan, setPlan] = useState<Plan | null>(null), [bad, setBad] = useState("");
  const want = { from: { [src]: id }, pick: Object.fromEntries(KINDS.map((k) => [k.key, picked.filter((p) => p.startsWith(`${k.key}:`)).map((p) => p.slice(k.key.length + 1))])), without, questId: quest || undefined };
  useEffect(() => { setPicked([]); setWithout([]); setPlan(null); }, [from]);
  useEffect(() => {
    let old = false;
    setBad("");
    if (!picked.length) { setPlan(null); return; }
    post<Plan>(`/api/worlds/${world.id}/bring`, { ...want, dry: true }).then((p) => { if (!old) setPlan(p); }, (e) => { if (!old) { setPlan(null); setBad(errorText(e)); } });
    return () => { old = true; };
  }, [picked, without]);

  const s = from ? shelf.data : undefined, list = (s?.goods[tab] ?? []).filter((x) => !q || `${x.name} ${x.about}`.toLowerCase().includes(q.toLowerCase())), shut = tab === "creatures" && s && !s.alike;
  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const all = list.length > 0 && list.every((x) => picked.includes(`${tab}:${x.id}`));
  const coming = plan ? plan.picked.length + plan.along.filter((l) => !l.off).length : 0, scenes = picked.some((p) => p.startsWith("scenes:"));
  return (
    <Modal title="Bring in from elsewhere" wide onClose={onClose} footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy className="primary" disabled={!plan || !(coming || plan.here.length)} onClick={async () => {
        const r = await post<Brought>(`/api/worlds/${world.id}/bring`, want), n = Object.values(r.made).reduce((t, l) => t + l.length, 0);
        toast(`${n ? `${n} ${n > 1 ? "things are" : "thing is"} here now` : "That was here already"}${r.ownRules ? ". This world has its own copy of the rules from now on, so other worlds keep theirs" : ""}`, "good", r.ownRules ? 9000 : undefined);
        for (const x of r.plan.notes) toast(x, "info", 12_000);
        onClose();
        await onDone(r);
      }}>{coming ? `Bring in ${coming}` : "Bring in"}</Busy>
    </>}>
      <div className="col" style={{ gap: 12 }}>
        <select aria-label="Where from" value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Choose a bundle or another of your worlds…</option>
          {files.length > 0 && <optgroup label="Bundles">{files.map((c) => <option key={c.key} value={`campaign:${c.key}`}>{c.title}</option>)}</optgroup>}
          {others.length > 0 && <optgroup label="Worlds">{others.map((w) => <option key={w.id} value={`world:${w.id}`}>{w.name}</option>)}</optgroup>}
        </select>
        {!from && <p className="muted small" style={{ margin: 0 }}>Everything is copied: what you change here doesn't touch the original, and the other way round.</p>}
        {from && !s && (shelf.error ? <div className="small" style={{ color: "var(--danger)" }}>{shelf.error}</div> : <Loading what="what's there" />)}
        {s && (
          <div className="bring">
            <div className="col" style={{ gap: 8, minWidth: 0 }}>
              <Tabs compact value={tab} onChange={(k) => { setTab(k); setQ(""); }} tabs={KINDS.map((k) => { const n = picked.filter((p) => p.startsWith(`${k.key}:`)).length; return { key: k.key, label: <>{k.label} <span className={n ? "badge accent" : "muted tiny"}>{n || s.goods[k.key].length}</span></> }; })} />
              <div className="row nowrap">
                <input className="grow" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
                {list.length > 1 && !shut && <button className="small" onClick={() => setPicked((p) => (all ? p.filter((x) => !list.some((l) => x === `${tab}:${l.id}`)) : [...new Set([...p, ...list.map((l) => `${tab}:${l.id}`)])]))}>{all ? "None" : "All"}</button>}
              </div>
              {shut && <div className="small" style={{ color: "var(--warn)" }}>These creatures were made for other rules ({s.rules}), and their numbers mean nothing in this world's.</div>}
              <div className="panel list bring-list">
                {list.map((x) => (
                  <label key={x.id} className={`item bring-item${shut ? " off" : ""}`}>
                    <input type="checkbox" disabled={!!shut} checked={picked.includes(`${tab}:${x.id}`)} onChange={() => toggle(`${tab}:${x.id}`)} />
                    {(tab === "people" || tab === "creatures") && <Avatar name={x.name} src={x.pic && (x.pic.startsWith("data:") ? x.pic : backend().file(x.pic))} size={34} />}
                    <div className="grow" style={{ minWidth: 0 }}><div className="ellipsis">{x.name}</div><div className="meta ellipsis">{x.about}</div></div>
                    {x.here && <span className="badge" title={tab === "creatures" ? "The same creature is in this world's rules" : "Something of that name is in this world"}>here too</span>}
                  </label>
                ))}
                {!list.length && <div className="muted small" style={{ padding: 10 }}>{q ? "Nothing matches." : "There's nothing of the kind there."}</div>}
              </div>
            </div>
            <div className="card col small" style={{ gap: 8, alignSelf: "start" }}>
              {!plan && !bad && <span className="muted">Tick what you'd like to have. What it needs is listed here, before anything is copied.</span>}
              {bad && <span style={{ color: "var(--danger)" }}>{bad}</span>}
              {plan && <>
                {plan.picked.length > 0 && <div><b>You chose</b><div className="muted">{plan.picked.map((l) => l.name).join(", ")}</div></div>}
                {plan.along.length > 0 && <div className="col" style={{ gap: 4 }}><b>Comes along</b>{plan.along.map((l) => (
                  <label key={key(l)} className="check" title={l.why ? `${l.why} needs it` : undefined}><input type="checkbox" checked={!l.off} onChange={() => setWithout((w) => (l.off ? w.filter((x) => x !== key(l)) : [...w, key(l)]))} /> <span>{l.name} <span className="muted">({one(l.kind)}{l.why ? `, for ${l.why}` : ""})</span></span></label>
                ))}</div>}
                {(plan.items.length > 0 || plan.tables.length > 0) && <div><b>Goes into the rules</b><div className="muted">{[...plan.items, ...plan.tables].join(", ")}</div></div>}
                {plan.here.length > 0 && <div><b>Here already, so that's what is used</b><div className="muted">{plan.here.map((l) => `${l.name} (${one(l.kind)})`).join(", ")}</div></div>}
                {plan.notes.map((n) => <div key={n} style={{ color: "var(--warn)" }}>⚠ {n}</div>)}
              </>}
              {scenes && (quests.data?.length ?? 0) > 1 && <label className="field"><span>Scenes go into</span><select value={quest} onChange={(e) => setQuest(e.target.value)}><option value="">The quest that's running, or the first</option>{quests.data!.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label>}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
