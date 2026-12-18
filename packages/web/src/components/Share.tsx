// The way in and out, the same on every tab of the workshop. "Bring in" takes
// single things from another world, a bundle or a file. "Save to a file" writes
// them to one, which "Bring in" reads again, here or at somebody else's. Either
// way it shows first what else has to come along. What can be taken, and what
// it needs, is worked out by the server (campaign/bring.ts).

import { useEffect, useMemo, useState } from "react";
import type { QuestLine, World } from "@tta/engine";
import { api, errorText, get, pickBinary, post, saveBlob, upload } from "../lib/api.ts";
import { backend } from "../lib/backend.ts";
import { toast, useLoad } from "../lib/store.ts";
import { Avatar, Busy, Loading, Modal, Tabs } from "./ui.tsx";

export type Kind = "ruleset" | "people" | "heroes" | "maps" | "scenes" | "triggers" | "lore" | "creatures" | "items" | "tables" | "callings" | "powers" | "conditions" | "texts" | "ground";
interface Thing { id: string; name: string; about: string; pic?: string; here?: boolean }
interface Shelf { name: string; rules: string; alike: boolean; goods: Record<Kind, Thing[]> }
interface Line { kind: Kind; id: string; name: string; why?: string; off?: boolean }
interface Plan { picked: Line[]; along: Line[]; here: Line[]; items: string[]; tables: string[]; notes: string[] }
export interface Brought { world: World; made: Partial<Record<Kind, string[]>>; questId?: string; plan: Plan; ownRules: boolean }

const KINDS: { key: Kind; label: string; one: string; /** Only fits rules built on the same ones. */ bound?: boolean }[] = [
  { key: "people", label: "People", one: "person" }, { key: "heroes", label: "Heroes", one: "hero", bound: true }, { key: "maps", label: "Maps", one: "map" }, { key: "scenes", label: "Scenes", one: "scene" },
  { key: "triggers", label: "Triggers", one: "trigger" }, { key: "lore", label: "Lore", one: "lore entry" }, { key: "ground", label: "Ground", one: "ground texture" },
  { key: "creatures", label: "Creatures", one: "creature", bound: true }, { key: "items", label: "Items", one: "item", bound: true }, { key: "tables", label: "Loot", one: "loot table", bound: true }, { key: "callings", label: "Callings", one: "calling", bound: true },
  { key: "powers", label: "Powers", one: "power", bound: true }, { key: "conditions", label: "Conditions", one: "condition" }, { key: "texts", label: "Rules text", one: "rule" }, { key: "ruleset", label: "All the rules", one: "rule set" },
];
const PICTURED = new Set<Kind>(["people", "heroes", "creatures", "ground"]);
const of = (k: Kind) => KINDS.find((x) => x.key === k)!, key = (l: { kind: Kind; id: string }) => `${l.kind}:${l.id}`;
const FILES = ".parts,.campaign,.zip,.json,application/json,application/zip";

/** Both buttons. `dirty` says why not yet: both work on what's saved. */
export function Share({ world, kind, dirty, small, onDone }: { world: World; kind: Kind; dirty?: string | false; small?: boolean; onDone: (b: Brought) => unknown }) {
  const [open, setOpen] = useState<"in" | "out" | null>(null), cls = small ? "small" : undefined;
  return (
    <>
      <button className={cls} disabled={!!dirty} title={dirty || "From another world, a bundle or a file"} onClick={() => setOpen("in")}>Bring in…</button>
      <button className={cls} disabled={!!dirty} title={dirty || "For another world, another machine or a friend"} onClick={() => setOpen("out")}>Save to a file…</button>
      {open && <Dialog out={open === "out"} world={world} kind={kind} onClose={() => setOpen(null)} onDone={onDone} />}
    </>
  );
}

async function save(world: World, want: unknown): Promise<void> {
  const r = await api<Response>(`/api/worlds/${world.id}/parts`, { method: "POST", body: want, raw: true });
  saveBlob(/filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "parts.parts", await r.blob());
}

/** One open thing, straight to a file with all it needs. */
export function SaveOne({ world, kind, ids, dirty, small }: { world: World; kind: Kind; ids: string[]; dirty?: string | false; small?: boolean }) {
  return <Busy className={small ? "small" : undefined} disabled={!!dirty || !ids.length} title={dirty || "With everything it needs. “Bring in” reads it again, in any world"} onClick={async () => {
    const want = { pick: { [kind]: ids } }, plan = await post<Plan>(`/api/worlds/${world.id}/parts`, { ...want, dry: true }), more = plan.along.length + plan.items.length + plan.tables.length;
    await save(world, want);
    toast(`Saved${more ? `, with ${more} other thing${more > 1 ? "s" : ""} it needs` : ""}`, "good");
    for (const n of plan.notes) toast(n, "info", 12_000);
  }}>Save to a file</Busy>;
}

function Dialog({ out, world, kind, onClose, onDone }: { out: boolean; world: World; kind: Kind; onClose: () => void; onDone: (b: Brought) => unknown }) {
  const worlds = useLoad(() => (out ? Promise.resolve([] as World[]) : get<World[]>("/api/worlds")), []), bundles = useLoad(() => (out ? Promise.resolve([]) : get<{ key: string; title: string; problem?: string }[]>("/api/campaigns")), []), quests = useLoad(() => get<QuestLine[]>(`/api/worlds/${world.id}/quests`), [world.id]);
  const [from, setFrom] = useState(out ? "self" : ""), [file, setFile] = useState<{ id: string; name: string } | null>(null), [tab, setTab] = useState<Kind>(kind), [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]), [without, setWithout] = useState<string[]>([]), [quest, setQuest] = useState("");
  const others = useMemo(() => (worlds.data ?? []).filter((w) => w.id !== world.id), [worlds.data]), ready = (bundles.data ?? []).filter((c) => !c.problem);
  const [src, id] = from && !out ? [from.slice(0, from.indexOf(":")), from.slice(from.indexOf(":") + 1)] : ["", ""];
  const shelf = useLoad(async () => (out ? get<Shelf>(`/api/worlds/${world.id}/parts`) : from ? get<Shelf>(`/api/worlds/${world.id}/bring?${src}=${encodeURIComponent(id)}`) : undefined), [from]);
  const [plan, setPlan] = useState<Plan | null>(null), [bad, setBad] = useState("");
  const path = `/api/worlds/${world.id}/${out ? "parts" : "bring"}`;
  const want = { ...(out ? {} : { from: { [src]: id } }), pick: Object.fromEntries(KINDS.map((k) => [k.key, picked.filter((p) => p.startsWith(`${k.key}:`)).map((p) => p.slice(k.key.length + 1))])), without, questId: quest || undefined };
  useEffect(() => { setPicked([]); setWithout([]); setPlan(null); }, [from]);
  useEffect(() => {
    let old = false;
    setBad("");
    if (!picked.length) { setPlan(null); return; }
    post<Plan>(path, { ...want, dry: true }).then((p) => { if (!old) setPlan(p); }, (e) => { if (!old) { setPlan(null); setBad(errorText(e)); } });
    return () => { old = true; };
  }, [picked, without]);

  const s = from ? shelf.data : undefined, whole = picked.includes("ruleset:all");
  // what there's nothing of isn't worth a tab, but the one they came for says so
  const tabs = KINDS.filter((k) => s && (k.key === kind || s.goods[k.key].length)), list = (s?.goods[tab] ?? []).filter((x) => !q || `${x.name} ${x.about}`.toLowerCase().includes(q.toLowerCase())), shut = !!of(tab).bound && !!s && !s.alike && !whole;
  useEffect(() => { // a file may hold something else than what this tab is about
    if (s && !s.goods[tab].length) { const t = KINDS.find((k) => k.key !== "ruleset" && s.goods[k.key].length) ?? KINDS.find((k) => s.goods[k.key].length); if (t) setTab(t.key); }
  }, [s]);
  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const all = list.length > 0 && list.every((x) => picked.includes(`${tab}:${x.id}`));
  const coming = plan ? plan.picked.length + plan.along.filter((l) => !l.off).length : 0, scenes = picked.some((p) => p.startsWith("scenes:"));
  const choose = async () => {
    const f = await pickBinary(FILES);
    if (!f) return;
    const r = await upload<{ file: string }>(`/api/worlds/${world.id}/bring/file?name=${encodeURIComponent(f.name)}`, f);
    setFile({ id: r.file, name: f.name });
    setFrom(`file:${r.file}`);
  };
  return (
    <Modal title={out ? "Save to a file" : "Bring in from elsewhere"} wide onClose={onClose} footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy className="primary" disabled={!plan || !(coming || plan.here.length)} onClick={async () => {
        if (out) { await save(world, want); toast(`Saved ${coming} thing${coming > 1 ? "s" : ""}. “Bring in” reads the file again, in any world`, "good"); onClose(); return; }
        const r = await post<Brought>(path, want), n = Object.values(r.made).reduce((t, l) => t + l.length, 0);
        toast(`${n ? `${n} ${n > 1 ? "things are" : "thing is"} here now` : "That was here already"}${r.ownRules ? ". This world has its own copy of the rules from now on, so other worlds keep theirs" : ""}`, "good", r.ownRules ? 9000 : undefined);
        for (const x of r.plan.notes) toast(x, "info", 12_000);
        onClose();
        await onDone(r);
      }}>{out ? (coming ? `Save ${coming}` : "Save") : coming ? `Bring in ${coming}` : "Bring in"}</Busy>
    </>}>
      <div className="col" style={{ gap: 12 }}>
        {!out && <div className="row nowrap">
          <select className="grow" aria-label="Where from" value={from} onChange={(e) => setFrom(e.target.value)}>
            <option value="">Choose a bundle or another of your worlds…</option>
            {file && <optgroup label="File"><option value={`file:${file.id}`}>{file.name}</option></optgroup>}
            {ready.length > 0 && <optgroup label="Bundles">{ready.map((c) => <option key={c.key} value={`campaign:${c.key}`}>{c.title}</option>)}</optgroup>}
            {others.length > 0 && <optgroup label="Worlds">{others.map((w) => <option key={w.id} value={`world:${w.id}`}>{w.name}</option>)}</optgroup>}
          </select>
          <span className="muted small">or</span>
          <Busy title="A file saved here, a .campaign bundle, or an older export of a map, quest, lore, rules, heroes or a world" onClick={choose}>Open a file…</Busy>
        </div>}
        {!from && <p className="muted small" style={{ margin: 0 }}>Everything is copied: what you change here doesn't touch the original, and the other way round.</p>}
        {from && !s && (shelf.error ? <div className="small" style={{ color: "var(--danger)" }}>{shelf.error}</div> : <Loading what="what's there" />)}
        {s && (
          <div className="bring">
            <div className="col" style={{ gap: 8, minWidth: 0 }}>
              <Tabs compact value={tab} onChange={(k) => { setTab(k); setQ(""); }} tabs={tabs.map((k) => { const n = picked.filter((p) => p.startsWith(`${k.key}:`)).length; return { key: k.key, label: <>{k.label} <span className={n ? "badge accent" : "muted tiny"}>{n || s.goods[k.key].length}</span></> }; })} />
              <div className="row nowrap">
                <input className="grow" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
                {list.length > 1 && !shut && <button className="small" onClick={() => setPicked((p) => (all ? p.filter((x) => !list.some((l) => x === `${tab}:${l.id}`)) : [...new Set([...p, ...list.map((l) => `${tab}:${l.id}`)])]))}>{all ? "None" : "All"}</button>}
              </div>
              {shut && <div className="small" style={{ color: "var(--warn)" }}>These were made for other rules ({s.rules}), and their numbers mean nothing in this world's.{s.goods.ruleset.length ? " Take all the rules as well, and they fit." : ""}</div>}
              {tab === "ruleset" && !out && <div className="small muted">These take the place of the rules here. The old ones stay in the list on the Rules tab.</div>}
              <div className="panel list bring-list">
                {list.map((x) => (
                  <label key={x.id} className={`item bring-item${shut ? " off" : ""}`}>
                    <input type="checkbox" disabled={shut} checked={picked.includes(`${tab}:${x.id}`)} onChange={() => toggle(`${tab}:${x.id}`)} />
                    {PICTURED.has(tab) && <Avatar name={x.name} src={x.pic && (x.pic.startsWith("data:") ? x.pic : backend().file(x.pic))} size={34} />}
                    <div className="grow" style={{ minWidth: 0 }}><div className="ellipsis">{x.name}</div><div className="meta ellipsis">{x.about}</div></div>
                    {x.here && <span className="badge" title={of(tab).bound || tab === "ruleset" ? "The same is in this world's rules" : "Something of that name is in this world"}>here too</span>}
                  </label>
                ))}
                {!list.length && <div className="muted small" style={{ padding: 10 }}>{q ? "Nothing matches." : "There's nothing of the kind there."}</div>}
              </div>
            </div>
            <div className="card col small" style={{ gap: 8, alignSelf: "start" }}>
              {!plan && !bad && <span className="muted">{out ? "Tick what should go into the file. What it needs is listed here, and goes along with its pictures." : "Tick what you'd like to have. What it needs is listed here, before anything is copied."}</span>}
              {bad && <span style={{ color: "var(--danger)" }}>{bad}</span>}
              {plan && <>
                {plan.picked.length > 0 && <div><b>You chose</b><div className="muted">{plan.picked.map((l) => l.name).join(", ")}</div></div>}
                {plan.along.length > 0 && <div className="col" style={{ gap: 4 }}><b>{out ? "Goes along" : "Comes along"}</b>{plan.along.map((l) => (
                  <label key={key(l)} className="check" title={l.why ? `${l.why} needs it` : undefined}><input type="checkbox" checked={!l.off} onChange={() => setWithout((w) => (l.off ? w.filter((x) => x !== key(l)) : [...w, key(l)]))} /> <span>{l.name} <span className="muted">({of(l.kind).one}{l.why ? `, for ${l.why}` : ""})</span></span></label>
                ))}</div>}
                {(plan.items.length > 0 || plan.tables.length > 0) && <div><b>{out ? "From the rules" : "Goes into the rules"}</b><div className="muted">{[...plan.items, ...plan.tables].join(", ")}</div></div>}
                {plan.here.length > 0 && <div><b>Here already, so that's what is used</b><div className="muted">{plan.here.map((l) => `${l.name} (${of(l.kind).one})`).join(", ")}</div></div>}
                {plan.notes.map((n) => <div key={n} style={{ color: "var(--warn)" }}>⚠ {n}</div>)}
              </>}
              {!out && scenes && !!quests.data?.length && <label className="field"><span>Scenes go into</span><select value={quest} onChange={(e) => setQuest(e.target.value)}><option value="">The quest that's running, or the first</option>{quests.data.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}<option value="new">A quest of their own</option></select></label>}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
