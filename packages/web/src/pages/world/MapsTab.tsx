// Map workshop: generate maps from a seed, then paint terrain, place doors,
// chests, lights and tokens, and set up fog before the session.

import { useEffect, useMemo, useRef, useState } from "react";
import { MAP_KINDS, findArea, placeUnits, rollLoot, type MapDoc, type MapObject, type MapObjectType, type Npc, type Room, type Ruleset, type Token, type World } from "@tta/engine";
import { BringIn } from "../../components/BringIn.tsx";
import { MapCanvas, type Tool } from "../../map/MapCanvas.tsx";
import { Busy, Empty, Field, Loading, Modal, Seg } from "../../components/ui.tsx";
import { assetUrl, del, downloadJson, get, pickFile, post, put } from "../../lib/api.ts";
import { useHistory, writing } from "../../lib/history.ts";
import { go, toast, useLoad } from "../../lib/store.ts";
import type { MapSummary } from "../../lib/types.ts";
import { LootView } from "./RulesTab.tsx";
import { slug } from "../World.tsx";
import { GridPick, Pick, Suggest, creatureOpts } from "./stage.tsx";

export function MapsTab({ world, selected, onWorld }: { world: World; selected?: string; onWorld: (w: World) => void }) {
  const maps = useLoad(() => get<MapSummary[]>(`/api/worlds/${world.id}/maps`), [world.id]);
  const [creating, setCreating] = useState(false), [bringing, setBringing] = useState(false);
  useEffect(() => { if (!selected && maps.data?.length) go(`/w/${world.id}/maps/${maps.data[0].id}`); }, [selected, maps.data]);
  if (!maps.data) return <Loading what="maps" />;
  return (
    <div className="grid" style={{ gridTemplateColumns: "240px 1fr", gap: 14 }}>
      <div className="col">
        <button className="primary" onClick={() => setCreating(true)}>New map</button>
        <div className="panel list" style={{ padding: 6 }}>
          {maps.data.map((m) => (
            <div key={m.id} className={`item${m.id === selected ? " active" : ""}`} onClick={() => go(`/w/${world.id}/maps/${m.id}`)}>
              <div className="grow"><div className="ellipsis">{m.name}</div><div className="meta">{MAP_KINDS.find((k) => k.kind === m.kind)?.name ?? m.kind} · {m.width}×{m.height}</div></div>
            </div>
          ))}
        </div>
        <Busy className="small" onClick={async () => {
          const f = await pickFile(".json,application/json");
          if (!f) return;
          const m = await post<MapDoc>(`/api/worlds/${world.id}/maps/import`, JSON.parse(f.data));
          await maps.reload();
          go(`/w/${world.id}/maps/${m.id}`);
        }}>Import a map</Busy>
        <button className="small" title="From another world or a bundle" onClick={() => setBringing(true)}>Bring in…</button>
      </div>
      {selected ? <MapEditor key={selected} world={world} onWorld={onWorld} id={selected} onListChanged={() => void maps.reload()} /> : <Empty>No maps yet.</Empty>}
      {creating && <NewMap world={world} onClose={() => setCreating(false)} onCreated={async (id) => { setCreating(false); await maps.reload(); go(`/w/${world.id}/maps/${id}`); }} />}
      {bringing && <BringIn world={world} kind="maps" onClose={() => setBringing(false)} onDone={async (b) => { onWorld(b.world); await maps.reload(); if (b.made.maps) go(`/w/${world.id}/maps/${b.made.maps[0]}`); }} />}
    </div>
  );
}

function NewMap({ world, onClose, onCreated }: { world: World; onClose: () => void; onCreated: (id: string) => void }) {
  const [kind, setKind] = useState<MapDoc["kind"]>("dungeon");
  const [name, setName] = useState("");
  const [seed, setSeed] = useState("");
  const rs = useLoad(() => get<Ruleset>(`/api/rulesets/${world.rulesetId}`), [world.rulesetId]);
  const [own, setGrid] = useState<MapDoc["grid"] | null>(null);
  const grid = own ?? rs.data?.grid.type ?? "hex";
  const def = MAP_KINDS.find((k) => k.kind === kind)!;
  const [w, setW] = useState(def.defaults.width);
  const [h, setH] = useState(def.defaults.height);
  useEffect(() => { setW(def.defaults.width); setH(def.defaults.height); }, [kind]);
  return (
    <Modal title="Generate a map" onClose={onClose} wide footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy className="primary" onClick={async () => onCreated((await post<MapDoc>(`/api/worlds/${world.id}/maps/generate`, { kind, name: name || undefined, seed: seed || undefined, width: w, height: h, options: { grid } })).id)}>Generate</Busy>
    </>}>
      <div className="col">
        <div className="grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          {MAP_KINDS.map((k) => (
            <button key={k.kind} className={kind === k.kind ? "active" : ""} style={{ height: "auto", padding: 12, flexDirection: "column", alignItems: "flex-start", whiteSpace: "normal", textAlign: "left" }} onClick={() => setKind(k.kind)}>
              <b>{k.name}</b><span className="muted small" style={{ fontWeight: 400 }}>{k.blurb}</span>
            </button>
          ))}
        </div>
        <div className="grid two">
          <Field label="Name" hint="Leave empty for a generated one."><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Seed" hint="The same seed and size always give the same map."><input className="mono" value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="random" /></Field>
          <Field label={`Width (${kind === "battlefield" ? "inches" : "cells"})`}><input type="number" min={16} max={200} value={w} onChange={(e) => setW(Number(e.target.value))} /></Field>
          <Field label={`Height (${kind === "battlefield" ? "inches" : "cells"})`}><input type="number" min={16} max={200} value={h} onChange={(e) => setH(Number(e.target.value))} /></Field>
          <Field label="Grid" hint={own ? undefined : "This world's rules decide what is picked here first."}><GridPick value={grid} onChange={setGrid} /></Field>
        </div>
      </div>
    </Modal>
  );
}

/** For telling whether anything changed; the server's time stamp doesn't count. */
const plain = (m: MapDoc) => JSON.stringify({ ...m, updated: 0 });

type Placing = MapObjectType | "token" | "creature" | "person";
const PLACEABLE: { key: Placing; label: string }[] = [
  { key: "creature", label: "Creature" }, { key: "person", label: "Person" }, { key: "token", label: "Plain token" }, { key: "chest", label: "Chest" }, { key: "door", label: "Door" }, { key: "stairs", label: "Stairs" },
  { key: "light", label: "Light" }, { key: "trap", label: "Trap" }, { key: "note", label: "Note" }, { key: "feature", label: "Landmark" }, { key: "objective", label: "Objective" },
];

function MapEditor({ world, id, onListChanged, onWorld }: { world: World; id: string; onListChanged: () => void; onWorld: (w: World) => void }) {
  const loaded = useLoad(() => get<MapDoc>(`/api/maps/${id}`), [id]);
  const rs = useLoad(() => get<Ruleset>(`/api/rulesets/${world.rulesetId}`), [world.rulesetId]);
  const npcs = useLoad(() => get<Npc[]>(`/api/worlds/${world.id}/npcs`), [world.id]);
  const edits = useHistory<MapDoc>(), m = edits.now, setM = edits.set;
  const [tool, setTool] = useState<Tool>("select");
  const [brush, setBrush] = useState({ code: 1, size: 1 });
  const [placing, setPlacing] = useState<Placing>("creature");
  const [unit, setUnit] = useState<{ creature: string; npc: string; group: string; side: "foe" | "friend"; watch: number; hidden: boolean }>({ creature: "", npc: "", group: "", side: "foe", watch: 5, hidden: false });
  const [area, setArea] = useState<number | null>(null);
  /** Which location is which, through renaming, undo and redo, and what each was
   *  called when the map was last saved: the triggers that name them follow. */
  const places = useRef({ ids: new WeakMap<Room, number>(), saved: new Map<number, string>(), n: 0 }).current;
  const [sel, setSel] = useState<string | null>(null);
  const [regen, setRegen] = useState(false);
  /** A fresh copy of the map as the server has it. Locations of a known name stay the same ones. */
  const copyOf = (doc: MapDoc): MapDoc => {
    const copy = structuredClone(doc), known = new Map([...places.saved].map(([id, name]) => [name, id]));
    for (const r of copy.rooms) places.ids.set(r, (r.drawn && known.get(r.name ?? "")) || ++places.n);
    return copy;
  };
  const remember = (doc: MapDoc) => { places.saved = new Map(doc.rooms.flatMap((r) => { const id = places.ids.get(r); return r.drawn && id !== undefined ? [[id, r.name ?? ""] as const] : []; })); };
  const last = useMemo(() => loaded.data && plain(loaded.data), [loaded.data]), dirty = !!m && plain(m) !== last;
  useEffect(() => {
    if (!loaded.data || !dirty && m) return; // what was just saved is already here
    const doc = copyOf(loaded.data);
    remember(doc);
    edits.load(doc);
  }, [loaded.data]);
  const undone = (next: MapDoc | null) => {
    if (!next) return;
    const id = area === null ? undefined : places.ids.get(m!.rooms[area]!), i = next.rooms.findIndex((r) => id !== undefined && places.ids.get(r) === id);
    setArea(i < 0 ? null : i);
  };
  const undo = () => undone(edits.undo()), redo = () => undone(edits.redo());
  const keys = useRef((_e: KeyboardEvent) => {});
  keys.current = (e) => {
    const k = e.key.toLowerCase(), z = k === "z", y = k === "y" && !e.shiftKey;
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !(z || y) || writing(e.target) || document.querySelector(".overlay")) return;
    e.preventDefault();
    if (y || e.shiftKey) redo(); else undo();
  };
  useEffect(() => { const on = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on); }, []);
  const portraits = useMemo(() => Object.fromEntries((npcs.data ?? []).filter((n) => n.portrait).map((n) => [n.id, assetUrl(n.portrait)])), [npcs.data]);
  if (!m || !loaded.data) return <Loading what="map" />;
  const selObj = m.objects.find((o) => o.id === sel);
  const selTok = m.tokens.find((t) => t.id === sel);
  const usable = m.terrain.filter((t) => t.code !== 0);
  const groups = [...new Set(m.tokens.map((t) => t.group).filter((x): x is string => !!x))];
  const drawn = m.rooms.map((r, i) => ({ r, i })).filter((x) => x.r.drawn);
  const setRoom = (i: number, r: Room) => { const id = places.ids.get(m.rooms[i]!); if (id !== undefined) places.ids.set(r, id); setM({ ...m, rooms: m.rooms.map((x, k) => (k === i ? r : x)) }); };
  const pickArea = (i: number | null) => { setArea(i); if (i !== null) setSel(null); };
  const save = async () => {
    const saved = await put<MapDoc>(`/api/maps/${m.id}`, m);
    const renamed = new Map(m.rooms.flatMap((r) => { const was = places.saved.get(places.ids.get(r) ?? -1); return was && r.name && was !== r.name ? [[was.toLowerCase(), r.name] as const] : []; }));
    const now = (name: string) => renamed.get(name.trim().toLowerCase()) ?? name, swap = <T,>(x: T): T => { const s = x as { area?: string; map?: string }; return s.area && s.map === m.id && now(s.area) !== s.area ? { ...x, area: now(s.area) } : x; };
    const next = (world.triggers ?? []).map((t) => ({ ...t, when: t.when.map(swap), do: t.do.map(swap) }));
    if (JSON.stringify(next) !== JSON.stringify(world.triggers ?? [])) onWorld(await put<World>(`/api/worlds/${world.id}/triggers`, { triggers: next }));
    remember(m);
    loaded.setData(saved); onListChanged(); toast("Map saved", "good"); };

  const place = (x: number, y: number) => {
    // creatures and people are often placed several at a time, so the tool stays in hand
    if (placing === "creature") {
      const def = rs.data?.bestiary?.find((b) => b.key === unit.creature) ?? rs.data?.bestiary?.[0];
      if (!def) { toast("These rules have no creatures yet. Add one under Rules, Creatures.", "error"); return; }
      const next = { ...m, tokens: [...m.tokens] };
      const [t] = placeUnits(next, def, [{ x, y }], { id: () => `mo${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, group: unit.group.trim() || undefined, side: unit.side, watch: unit.side === "foe" ? unit.watch : undefined, hidden: unit.hidden, image: world.art?.monsters[def.key]?.token });
      setM(next); setArea(null); setSel(t!.id);
      return;
    }
    if (placing === "person") {
      const n = npcs.data?.find((k) => k.id === unit.npc) ?? npcs.data?.[0];
      if (!n) { toast("There is nobody to place yet. Make somebody in the NPCs tab.", "error"); return; }
      const t: Token = { id: `np${Date.now().toString(36)}`, name: n.name, x, y, size: 1, color: "#6f8f7a", kind: "npc", npcId: n.id, ...(n.token ? { image: n.token } : {}), ...(unit.hidden ? { hidden: true } : {}) };
      setM({ ...m, tokens: [...m.tokens.filter((k) => k.npcId !== n.id), t] });
      setArea(null); setSel(t.id);
      return;
    }
    if (placing === "token") {
      const t: Token = { id: `tk${Date.now().toString(36)}`, name: "Monster", x, y, size: 1, color: "#b0413e", kind: "monster", hp: 10, maxHp: 10 };
      setM({ ...m, tokens: [...m.tokens, t] });
      setSel(t.id);
    } else {
      const o: MapObject = { id: `ob${Date.now().toString(36)}`, type: placing, x, y, name: PLACEABLE.find((p) => p.key === placing)?.label, props: defaultProps(placing, m, world) , hidden: placing === "trap" };
      setM({ ...m, objects: [...m.objects, o] });
      setSel(o.id);
    }
    setTool("select");
  };

  return (
    <div className="col" style={{ gap: 10, minWidth: 0 }}>
      <div className="row">
        <input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} style={{ maxWidth: 320, fontWeight: 600 }} aria-label="Map name" />
        <span className="badge">{m.kind}</span>
        <span className="muted small mono" title="Seed">{m.seed}</span>
        <div style={{ width: 150 }} title="The grid of this map"><GridPick value={m.grid} onChange={(grid) => setM({ ...m, grid })} /></div>
        <span className="grow" />
        <Busy className="primary" disabled={!dirty} onClick={save}>Save</Busy>
        <div className="row nowrap" style={{ gap: 4 }}>
          <button className="icon" disabled={!edits.canUndo} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
          <button className="icon" disabled={!edits.canRedo} onClick={redo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
        </div>
        {dirty && <button title="Back to the map as it was last saved" onClick={() => { setM(copyOf(loaded.data!), true); setArea(null); }}>Undo all</button>}
        <button onClick={() => setRegen(true)}>Regenerate</button>
        <button onClick={() => downloadJson(`${slug(m.name)}.map.json`, m)}>Export</button>
        <Busy className="danger" onClick={async () => { if (!confirm(`Delete ${m.name}?`)) return; await del(`/api/maps/${m.id}`); onListChanged(); go(`/w/${world.id}/maps`); }}>Delete</Busy>
      </div>
      <div className="row">
        <Seg value={tool} onChange={setTool} options={[
          { key: "select", label: "✋ Move" }, { key: "paint", label: "🖌 Paint" }, { key: "place", label: "＋ Place" }, { key: "area", label: "▭ Location" },
          { key: "fog-reveal", label: "☀ Reveal" }, { key: "fog-hide", label: "☁ Hide" }, { key: "measure", label: "📏 Measure" },
        ]} />
        {(tool === "paint" || tool.startsWith("fog")) && (
          <label className="row small" style={{ gap: 6 }}>Brush <input type="range" min={1} max={6} value={brush.size} onChange={(e) => setBrush({ ...brush, size: Number(e.target.value) })} style={{ width: 90 }} /> {brush.size * 2 - 1} across</label>
        )}
        {tool === "place" && (
          <select value={placing} onChange={(e) => setPlacing(e.target.value as Placing)} style={{ width: 130 }}>{PLACEABLE.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select>
        )}
        {tool === "place" && placing === "creature" && rs.data && (
          <div className="row nowrap" style={{ gap: 6 }}>
            <Pick value={unit.creature || rs.data.bestiary?.[0]?.key} options={creatureOpts(rs.data)} onChange={(v) => setUnit({ ...unit, creature: v })} />
            <select aria-label="Whose side" value={unit.side} onChange={(e) => setUnit({ ...unit, side: e.target.value as "foe" | "friend" })} style={{ width: 90 }}><option value="foe">Foe</option><option value="friend">Friend</option></select>
            <div style={{ width: 130 }}><Suggest value={unit.group} options={groups} onChange={(v) => setUnit({ ...unit, group: v, watch: v && !unit.group ? 0 : !v && !unit.watch ? 5 : unit.watch })} placeholder="Group (optional)" /></div>
            {unit.side === "foe" && <label className="row nowrap small" style={{ gap: 4 }} title="They attack when somebody comes this close and into sight. 0: they wait for a trigger.">Watches <input type="number" min={0} max={30} value={unit.watch} onChange={(e) => setUnit({ ...unit, watch: Number(e.target.value) })} style={{ width: 54 }} /></label>}
            <label className="check small"><input type="checkbox" checked={unit.hidden} onChange={(e) => setUnit({ ...unit, hidden: e.target.checked })} /> Hidden</label>
          </div>
        )}
        {tool === "place" && placing === "person" && <Pick value={unit.npc || npcs.data?.[0]?.id} options={(npcs.data ?? []).map((n) => ({ key: n.id, label: n.name }))} onChange={(v) => setUnit({ ...unit, npc: v })} />}
        {tool === "place" && (placing === "creature" || placing === "person") && <button className="small" onClick={() => setTool("select")}>Done</button>}
        {tool === "area" && <span className="muted small">Drag a rectangle on the map.</span>}
        <span className="grow" />
        <label className="check small"><input type="checkbox" checked={m.fog.enabled} onChange={(e) => setM({ ...m, fog: { ...m.fog, enabled: e.target.checked } })} /> Fog of war</label>
        {m.fog.enabled && <><button className="small" onClick={() => setM({ ...m, fog: { ...m.fog, revealed: m.fog.revealed.map(() => 1) } })}>Reveal all</button><button className="small" onClick={() => setM({ ...m, fog: { ...m.fog, revealed: m.fog.revealed.map(() => 0) } })}>Hide all</button></>}
      </div>
      {tool === "paint" && (
        <div className="row" style={{ gap: 4 }}>
          {usable.map((t) => (
            <button key={t.code} className={`small${brush.code === t.code ? " active" : ""}`} onClick={() => setBrush({ ...brush, code: t.code })} title={t.name}>
              <span className="swatch" style={{ background: world.textures[t.key] ? `url(${assetUrl(world.textures[t.key])}) center/cover` : t.color }} />{t.name}
            </button>
          ))}
        </div>
      )}
      <div className="grid" style={{ gridTemplateColumns: "1fr 300px", gap: 12 }}>
        <div className="board" style={{ height: "70vh", borderRadius: 10, border: "1px solid var(--line)" }}>
          <MapCanvas
            map={m} world={world} dm tool={tool} brush={brush} selected={sel} portraits={portraits}
            measureUnit={rs.data ? { per: m.kind === "battlefield" ? 1 : rs.data.grid.cellDistance, unit: m.kind === "battlefield" ? "in" : rs.data.grid.unit } : undefined}
            canMove={() => true} areas={{ selected: area }}
            onArea={(r) => {
              let n = drawn.length + 1; while (findArea(m, `Location ${n}`)) n++;
              const room: Room = { ...r, name: `Location ${n}`, drawn: true };
              places.ids.set(room, ++places.n);
              setM({ ...m, rooms: [...m.rooms, room] }); pickArea(m.rooms.length); setTool("select");
            }}
            onSelect={(s, c) => {
              setSel(s ? (s.kind === "token" ? s.token.id : s.object.id) : null);
              setArea(s ? null : drawn.filter((x) => c.x >= x.r.x && c.y >= x.r.y && c.x < x.r.x + x.r.w && c.y < x.r.y + x.r.h).sort((a, b) => a.r.w * a.r.h - b.r.w * b.r.h)[0]?.i ?? null);
            }}
            onActivate={(o) => { if (o.type === "door") setM({ ...m, objects: m.objects.map((x) => (x.id === o.id ? { ...x, props: { ...x.props, open: !x.props.open } } : x)) }); }}
            onMoveToken={(tid, x, y) => setM({ ...m, tokens: m.tokens.map((t) => (t.id === tid ? { ...t, x, y, ...(t.monster ? { home: { x, y } } : {}) } : t)) }, true)}
            onPaint={(changes) => { const cells = [...m.cells]; for (const [i, c] of changes) cells[i] = c; setM({ ...m, cells }, true); }}
            onFog={(cells, reveal) => { const revealed = [...m.fog.revealed]; for (const i of cells) revealed[i] = reveal ? 1 : 0; setM({ ...m, fog: { ...m.fog, revealed } }, true); }}
            onPlace={place}
          />
        </div>
        <div className="col">
          {selObj && <ObjectInspector o={selObj} rs={rs.data} onChange={(o) => setM({ ...m, objects: m.objects.map((x) => (x.id === o.id ? o : x)) })} onDelete={() => { setM({ ...m, objects: m.objects.filter((x) => x.id !== selObj.id) }); setSel(null); }} />}
          {selTok && <TokenInspector t={selTok} npcs={npcs.data ?? []} groups={groups} rs={rs.data} onChange={(t) => setM({ ...m, tokens: m.tokens.map((x) => (x.id === t.id ? t : x)) })} onDelete={() => { setM({ ...m, tokens: m.tokens.filter((x) => x.id !== selTok.id) }); setSel(null); }} />}
          {area !== null && m.rooms[area] && <AreaInspector key={area} r={m.rooms[area]} world={world} map={m} taken={(n) => m.rooms.some((x, k) => k !== area && x.name?.trim().toLowerCase() === n.trim().toLowerCase())} onChange={(r) => setRoom(area, r)} onDelete={() => { setM({ ...m, rooms: m.rooms.filter((_, k) => k !== area) }); setArea(null); }} dirty={dirty} />}
          {!selObj && !selTok && area === null && (
            <div className="card col small">
              <b>Editing tips</b>
              <span className="muted">Click a door, chest or token to edit it. Double-click a door to open or close it. Drag tokens to move them. Right-drag or drag empty ground to pan; scroll to zoom.</span>
              <span className="muted">Draw a <b>location</b> where something should happen, then give it a trigger. Players never see locations.</span>
              <span className="muted">Chests roll their loot from the rule set's tables when a player first opens them, with a seed, so the DM can preview it here.</span>
            </div>
          )}
          {drawn.length > 0 && (
            <div className="card col" style={{ gap: 4 }}>
              <b className="small">Locations</b>
              {drawn.map(({ r, i }) => <div key={i} className={`item${i === area ? " active" : ""}`} style={{ padding: "4px 8px" }} onClick={() => pickArea(i)}><span className="grow ellipsis">{r.name}</span><span className="meta">{r.w}×{r.h}</span></div>)}
            </div>
          )}
          <div className="card col">
            <Field label="DM notes for this map"><textarea rows={5} value={m.notes} onChange={(e) => setM({ ...m, notes: e.target.value })} /></Field>
            <div className="muted tiny">{m.objects.filter((o) => o.type === "chest").length} chests · {m.objects.filter((o) => o.type === "door").length} doors · {m.objects.filter((o) => o.type === "trap").length} traps · {m.tokens.length} tokens</div>
          </div>
        </div>
      </div>
      {regen && <Regenerate m={m} world={world} onClose={() => setRegen(false)} onDone={(nm) => { loaded.setData(nm); setRegen(false); onListChanged(); }} />}
    </div>
  );
}

function Regenerate({ m, world, onClose, onDone }: { m: MapDoc; world: World; onClose: () => void; onDone: (m: MapDoc) => void }) {
  const [seed, setSeed] = useState("");
  return (
    <Modal title="Regenerate this map" onClose={onClose} footer={<>
      <button onClick={onClose}>Cancel</button>
      <Busy className="primary" onClick={async () => onDone(await post<MapDoc>(`/api/worlds/${world.id}/maps/generate`, { kind: m.kind, name: m.name, seed: seed || undefined, width: m.width, height: m.height, replaceId: m.id }))}>Regenerate</Busy>
    </>}>
      <p className="muted">Draws a new {m.kind} in place of this one, keeping its name, size and tokens. Hand-painted changes, doors and chests are replaced. Undo brings this one back.</p>
      <Field label="Seed" hint={`Current: ${m.seed}`}><input className="mono" value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="random" /></Field>
    </Modal>
  );
}

function defaultProps(type: MapObjectType, m: MapDoc, world: World): Record<string, unknown> {
  switch (type) {
    case "chest": return { lootTable: "chest-common", seed: `${world.seed}/${m.id}/${Date.now().toString(36)}`, opened: false, locked: false, trapped: false };
    case "door": return { open: false, locked: false };
    case "stairs": return { direction: "down" };
    case "light": return { radius: 4, color: "#ffb35c" };
    case "trap": return { dc: 13, damage: "2d6[piercing]" };
    case "objective": return { number: m.objects.filter((o) => o.type === "objective").length + 1, radius: 3 };
    case "note": return { text: "" };
    default: return {};
  }
}

function ObjectInspector({ o, rs, onChange, onDelete }: { o: MapObject; rs?: Ruleset; onChange: (o: MapObject) => void; onDelete: () => void }) {
  const p = o.props;
  const setP = (k: string, v: unknown) => onChange({ ...o, props: { ...p, [k]: v } });
  const [preview, setPreview] = useState(false);
  return (
    <div className="card col">
      <div className="row"><b className="grow">{o.type[0].toUpperCase() + o.type.slice(1)}</b><span className="muted small">at {o.x}, {o.y}</span></div>
      <Field label="Name"><input value={o.name ?? ""} onChange={(e) => onChange({ ...o, name: e.target.value })} /></Field>
      <label className="check"><input type="checkbox" checked={!!o.hidden} onChange={(e) => onChange({ ...o, hidden: e.target.checked })} /> Hidden from players</label>
      {o.type === "chest" && (
        <>
          <Field label="Loot table"><select value={String(p.lootTable ?? "chest-common")} onChange={(e) => setP("lootTable", e.target.value)}>{rs?.lootTables.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field>
          <div className="row">
            <label className="check"><input type="checkbox" checked={!!p.locked} onChange={(e) => setP("locked", e.target.checked)} /> Locked</label>
            {!!p.locked && <label className="row small">DC <input type="number" value={Number(p.lockDc ?? 12)} onChange={(e) => setP("lockDc", Number(e.target.value))} style={{ width: 64 }} /></label>}
            <label className="check"><input type="checkbox" checked={!!p.trapped} onChange={(e) => setP("trapped", e.target.checked)} /> Trapped</label>
          </div>
          <label className="check"><input type="checkbox" checked={!!p.opened} onChange={(e) => onChange({ ...o, props: { ...p, opened: e.target.checked, contents: e.target.checked ? p.contents : undefined } })} /> Already opened</label>
          <div className="row"><button className="small" onClick={() => setPreview(!preview)}>{preview ? "Hide contents" : "Peek inside"}</button><button className="small" onClick={() => onChange({ ...o, props: { ...p, seed: `${String(p.seed ?? "chest")}~`, contents: undefined } })} title="Change what's inside">New contents</button></div>
          {preview && rs && <div className="card flat"><LootView loot={(p.contents as never) ?? rollLoot(rs, String(p.lootTable ?? "chest-common"), String(p.seed ?? o.id))} rs={rs} /></div>}
        </>
      )}
      {o.type === "door" && (
        <div className="row">
          <label className="check"><input type="checkbox" checked={!!p.open} onChange={(e) => setP("open", e.target.checked)} /> Open</label>
          <label className="check"><input type="checkbox" checked={!!p.locked} onChange={(e) => setP("locked", e.target.checked)} /> Locked</label>
        </div>
      )}
      {o.type === "stairs" && <Field label="Leads"><Seg value={String(p.direction ?? "down")} onChange={(v) => setP("direction", v)} options={[{ key: "up", label: "Up" }, { key: "down", label: "Down" }]} /></Field>}
      {o.type === "light" && (
        <div className="row nowrap">
          <Field label="Radius" className="grow"><input type="number" value={Number(p.radius ?? 4)} onChange={(e) => setP("radius", Number(e.target.value))} /></Field>
          <Field label="Colour"><input type="color" value={String(p.color ?? "#ffb35c")} onChange={(e) => setP("color", e.target.value)} /></Field>
        </div>
      )}
      {o.type === "trap" && (
        <div className="row nowrap">
          <Field label="Spot DC"><input type="number" value={Number(p.dc ?? 13)} onChange={(e) => setP("dc", Number(e.target.value))} /></Field>
          <Field label="Damage" className="grow"><input className="mono" value={String(p.damage ?? "")} onChange={(e) => setP("damage", e.target.value)} /></Field>
        </div>
      )}
      {o.type === "note" && <Field label="Text"><textarea rows={4} value={String(p.text ?? "")} onChange={(e) => setP("text", e.target.value)} /></Field>}
      {o.type === "objective" && <Field label="Number"><input type="number" value={Number(p.number ?? 1)} onChange={(e) => setP("number", Number(e.target.value))} /></Field>}
      <div><button className="small danger" onClick={onDelete}>Remove</button></div>
    </div>
  );
}

function AreaInspector({ r, world, map, dirty, taken, onChange, onDelete }: { r: Room; world: World; map: MapDoc; dirty: boolean; taken: (name: string) => boolean; onChange: (r: Room) => void; onDelete: () => void }) {
  const same = (x: object) => { const s = x as { area?: string; map?: string }; return s.map === map.id && s.area?.trim().toLowerCase() === r.name?.trim().toLowerCase(); };
  const used = (world.triggers ?? []).filter((t) => t.when.some(same) || t.do.some(same));
  const num = (k: "x" | "y" | "w" | "h", label: string, min = 0) => <Field label={label}><input type="number" min={min} value={r[k]} onChange={(e) => onChange({ ...r, [k]: Math.max(min, Number(e.target.value)) })} style={{ width: 62 }} /></Field>;
  return (
    <div className="card col" style={{ borderColor: "var(--accent)" }}>
      <b>Location</b>
      <Field label="Name" hint={taken(r.name ?? "") ? "Another place on this map has that name." : undefined}><input value={r.name ?? ""} onChange={(e) => onChange({ ...r, name: e.target.value })} /></Field>
      <div className="row nowrap" style={{ gap: 6 }}>{num("x", "Left")}{num("y", "Top")}{num("w", "Wide", 1)}{num("h", "High", 1)}</div>
      {used.length > 0 && <div className="small">Used by {used.map((t, i) => <span key={t.id}>{i ? ", " : ""}<a href={`#/w/${world.id}/triggers/${t.id}`}>{t.name}</a></span>)}. They follow when you rename it.</div>}
      <div className="row">
        <button className="small primary" disabled={dirty || !r.name?.trim()} title={dirty ? "Save the map first" : ""} onClick={() => go(`/w/${world.id}/triggers/new~${map.id}~${encodeURIComponent(r.name ?? "")}`)}>New trigger here</button>
        <button className="small danger" onClick={onDelete}>Remove</button>
      </div>
    </div>
  );
}

export function TokenInspector({ t, npcs, groups = [], rs, onChange, onDelete }: { t: Token; npcs: Npc[]; groups?: string[]; rs?: Ruleset; onChange: (t: Token) => void; onDelete: () => void }) {
  return (
    <div className="card col">
      <div className="row"><b className="grow">Token</b><span className="muted small">at {t.x}, {t.y}</span></div>
      <div className="row nowrap">
        <Field label="Name" className="grow"><input value={t.name} onChange={(e) => onChange({ ...t, name: e.target.value })} /></Field>
        <Field label="Colour"><input type="color" value={t.color} onChange={(e) => onChange({ ...t, color: e.target.value })} /></Field>
      </div>
      <div className="row nowrap">
        <Field label="Kind" className="grow"><select value={t.kind} onChange={(e) => onChange({ ...t, kind: e.target.value as Token["kind"] })}><option value="pc">Player character</option><option value="npc">NPC</option><option value="monster">Monster</option><option value="unit">Unit</option><option value="marker">Marker</option></select></Field>
        <Field label="Size"><input type="number" min={1} max={6} value={t.size} onChange={(e) => onChange({ ...t, size: Math.max(1, Number(e.target.value)) })} style={{ width: 64 }} /></Field>
      </div>
      <div className="row nowrap">
        <Field label="HP"><input type="number" value={t.hp ?? ""} onChange={(e) => onChange({ ...t, hp: e.target.value === "" ? undefined : Number(e.target.value) })} /></Field>
        <Field label="Max HP"><input type="number" value={t.maxHp ?? ""} onChange={(e) => onChange({ ...t, maxHp: e.target.value === "" ? undefined : Number(e.target.value) })} /></Field>
      </div>
      {t.monster && (
        <>
          <div className="row nowrap">
            <Field label="Group" hint="Triggers can wake, count or remove a whole group." className="grow"><Suggest value={t.group ?? ""} options={groups} onChange={(v) => onChange({ ...t, group: v || undefined })} /></Field>
            <Field label="Side"><select value={t.side ?? "foe"} onChange={(e) => onChange({ ...t, side: e.target.value === "friend" ? "friend" : undefined, watch: e.target.value === "friend" ? undefined : t.watch })}><option value="foe">Foe</option><option value="friend">Friend</option></select></Field>
          </div>
          {t.side !== "friend" && <Field label="Watches this many spaces" hint={t.watch ? "Attacks when somebody comes this close and into sight." : "Waits until a trigger or a fight with its group wakes it."}><input type="number" min={0} max={30} value={t.watch ?? 0} onChange={(e) => onChange({ ...t, watch: Number(e.target.value) || undefined })} /></Field>}
          <div className="muted small">{rs?.bestiary?.find((b) => b.key === t.monster)?.summary}</div>
        </>
      )}
      {!t.monster && <Field label="Is this NPC"><select value={t.npcId ?? ""} onChange={(e) => { const n = npcs.find((x) => x.id === e.target.value); onChange({ ...t, npcId: n?.id, name: n ? n.name : t.name, kind: n ? "npc" : t.kind }); }}><option value="">—</option>{npcs.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></Field>}
      <label className="check"><input type="checkbox" checked={!!t.hidden} onChange={(e) => onChange({ ...t, hidden: e.target.checked })} /> Hidden from players</label>
      <div><button className="small danger" onClick={onDelete}>Remove</button></div>
    </div>
  );
}
