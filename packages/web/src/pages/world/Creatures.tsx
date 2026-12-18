// Creatures: copy one that's close, change it, and give it a picture.

import { useState } from "react";
import { checkDice, type ItemDef, type MonsterAttack, type MonsterDef, type Ruleset, type World } from "@tta/engine";
import { Prose } from "../../components/Prose.tsx";
import { SaveOne } from "../../components/Share.tsx";
import { Busy, Field, ListInput, Modal } from "../../components/ui.tsx";
import { assetUrl, pickFile, post } from "../../lib/api.ts";
import { useGear } from "../../lib/session.ts";
import { toast } from "../../lib/store.ts";
import { Num, StockInput } from "./stage.tsx";

const keyFor = (name: string, taken: string[]) => { const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "creature"; let k = base; for (let i = 2; taken.includes(k); i++) k = `${base}-${i}`; return k; };
const read = (s: string): unknown => { const t = s.trim(); if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t); return /,/.test(t) ? t.split(",").map((x) => x.trim()).filter(Boolean) : t; };
const show = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "object" && v ? JSON.stringify(v) : String(v ?? ""));

export function Creatures({ rs, set, world, dirty, start, onWorld }: { rs: Ruleset; set: (r: Ruleset) => void; world: World; dirty: boolean; /** The one to show first. */ start?: string; onWorld: (w: World) => void }) {
  const { pictures } = useGear();
  const all = rs.bestiary ?? [], [sel, setSel] = useState(start ?? all[0]?.key ?? ""), m = all.find((x) => x.key === sel);
  const up = (p: Partial<MonsterDef>) => set({ ...rs, bestiary: all.map((x) => (x.key === sel ? { ...x, ...p } : x)) });
  const copy = () => {
    const name = prompt("What is the new creature called?", m ? `Another ${m.name}` : "")?.trim();
    if (!name) return;
    const key = keyFor(name, all.map((x) => x.key)), from: MonsterDef = m ? structuredClone(m) : { key, name, summary: "", color: "#9a7f66", xp: 25, maxHp: 10, stats: {}, attacks: [] };
    set({ ...rs, bestiary: [...all, { ...from, key, name, art: undefined }] });
    setSel(key);
  };
  const art = m ? world.art?.monsters[m.key] : undefined, harm = rs.style === "narrative";
  const attack = (i: number, p: Partial<MonsterAttack>) => up({ attacks: m!.attacks.map((a, k) => (k === i ? { ...a, ...p } : a)) });
  return (
    <div className="split">
      <div className="panel">
        <div className="list" style={{ padding: 6 }}>{all.map((x) => <div key={x.key} className={`item${x.key === sel ? " active" : ""}`} onClick={() => setSel(x.key)}><span className="swatch" style={{ background: x.color }} /><div className="grow"><div className="ellipsis">{x.name}</div><div className="meta">{x.maxHp} HP · {x.xp} XP</div></div></div>)}</div>
        <div className="row" style={{ padding: 8 }}><button className="small" onClick={copy}>{m ? "Copy into a new one" : "New creature"}</button>{m && <SaveOne small world={world} kind="creatures" ids={[m.key]} dirty={dirty && "Save the rules first"} />}</div>
      </div>
      {!m ? <div className="card muted">No creatures in these rules yet.</div> : (
        <div className="grid" style={{ gridTemplateColumns: "1fr 260px", gap: 14, alignItems: "start" }}>
          <div className="col">
            <div className="card col">
              <div className="row nowrap"><Field label="Name" className="grow"><input value={m.name} onChange={(e) => up({ name: e.target.value })} /></Field><Field label="Colour"><input type="color" value={m.color} onChange={(e) => up({ color: e.target.value })} /></Field></div>
              <Prose kind="summary" label="What it is" hint={pictures ? "Players read this. It's also what the forge paints from." : "Players read this."} rows={2} value={m.summary} onChange={(v) => up({ summary: v })} about={() => `A creature called ${m.name}. Attacks: ${m.attacks.map((a) => a.name).join(", ") || "none"}.`} />
              <div className="row nowrap">
                <Field label="Hit points"><Num min={1} value={m.maxHp} onChange={(v) => up({ maxHp: Math.max(1, v ?? 1) })} /></Field><Field label="XP"><Num min={0} value={m.xp} onChange={(v) => up({ xp: v ?? 0 })} /></Field>
                <Field label="Size in spaces"><Num min={1} max={6} value={m.size ?? 1} onChange={(v) => up({ size: v && v > 1 ? v : undefined })} /></Field><Field label="Attacks a turn"><Num min={1} max={6} value={m.multiattack ?? 1} onChange={(v) => up({ multiattack: v && v > 1 ? v : undefined })} /></Field>
              </div>
              <Field label="Tags"><ListInput value={m.tags} onChange={(v) => up({ tags: v.length ? v : undefined })} placeholder="undead" /></Field>
            </div>
            <div className="grid two">
              <Pairs title="Stats" hint="Armour class, speed, resistances and so on." value={m.stats} onChange={(v) => up({ stats: v })} />
              <Pairs title="Saves" hint="Added to the roll when it resists something." value={m.saves ?? {}} onChange={(v) => up({ saves: Object.keys(v).length ? v as Record<string, number> : undefined })} />
            </div>
            <div className="card col">
              <div className="row"><h3 className="grow" style={{ margin: 0 }}>Attacks</h3><button className="small" onClick={() => up({ attacks: [...m.attacks, m.attacks[0] ? { ...structuredClone(m.attacks[0]), name: "New attack" } : { name: "Strike", kind: "melee", range: rs.grid.cellDistance, ...(harm ? { harm: 1 } : { bonus: 3, damage: "1d6" }) }] })}>＋ Attack</button></div>
              {m.attacks.map((a, i) => { const bad = a.damage ? checkDice(a.damage) : null; return (
                <div key={i} className="tstep">
                  <div className="row nowrap" style={{ alignItems: "flex-end" }}>
                    <Field label="Name" className="grow"><input value={a.name} onChange={(e) => attack(i, { name: e.target.value })} /></Field>
                    <Field label="Kind"><select value={a.kind} onChange={(e) => attack(i, { kind: e.target.value as MonsterAttack["kind"] })}><option value="melee">Melee</option><option value="ranged">Ranged</option></select></Field>
                    <Field label={`Range (${rs.grid.unit})`}><Num width={72} min={0} value={a.range} onChange={(v) => attack(i, { range: v ?? 0 })} /></Field>
                    <button className="small ghost" aria-label="Remove" onClick={() => up({ attacks: m.attacks.filter((_, k) => k !== i) })}>✕</button>
                  </div>
                  <div className="row nowrap">
                    {a.profile ? <Field label="Profile" className="grow" hint="attacks, skill, strength, ap, damage"><Lines value={a.profile} onChange={(v) => attack(i, { profile: v as MonsterAttack["profile"] })} /></Field>
                      : a.harm !== undefined ? <Field label="Harm"><Num width={72} min={0} value={a.harm} onChange={(v) => attack(i, { harm: v ?? 0 })} /></Field>
                        : <><Field label="To hit"><Num width={72} value={a.bonus} onChange={(v) => attack(i, { bonus: v })} /></Field><Field label="Damage" className="grow" hint={bad ?? undefined}><input className="mono" value={a.damage ?? ""} onChange={(e) => attack(i, { damage: e.target.value })} style={bad ? { borderColor: "var(--danger)" } : undefined} /></Field></>}
                  </div>
                  {a.onHit && <Field label="Also, on a hit"><input value={a.onHit.text} onChange={(e) => attack(i, { onHit: { ...a.onHit!, text: e.target.value } })} /></Field>}
                </div>
              ); })}
            </div>
            <div className="row"><span className="grow" /><button className="small danger" onClick={() => { if (confirm(`Remove ${m.name} from these rules?`)) { set({ ...rs, bestiary: all.filter((x) => x.key !== m.key) }); setSel(all.find((x) => x.key !== m.key)?.key ?? ""); } }}>Remove this creature</button></div>
          </div>
          <div className="card col">
            {art?.sprite ? <img src={assetUrl(art.sprite)} alt={m.name} style={{ width: "100%", maxHeight: 300, objectFit: "contain" }} /> : <div className="muted small" style={{ padding: "40px 0", textAlign: "center" }}>No picture yet</div>}
            {pictures && <Busy className="small" disabled={dirty} title={dirty ? "Save the rules first" : ""} onClick={async () => { await post(`/api/worlds/${world.id}/creatures/${m.key}/forge`); toast(`${m.name} is queued. Light the forge in the Forge tab to paint it.`, "good"); }}>{art?.sprite ? "Paint again" : "Paint it"}</Busy>}
            <Busy className="small" disabled={dirty} title={dirty ? "Save the rules first" : "PNG, WebP or JPEG. The backdrop is cut away."} onClick={async () => { const f = await pickFile("image/png,image/webp,image/jpeg", "dataUrl"); if (f) onWorld(await post<World>(`/api/worlds/${world.id}/creatures/${m.key}/picture`, { data: f.data })); }}>Use my own picture</Busy>
            {dirty && <span className="muted tiny">Save the rules before you change the picture.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Names with a value each: numbers stay numbers, and commas make a list. */
function Pairs({ title, hint, value, onChange }: { title: string; hint: string; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  const rows = Object.entries(value);
  return (
    <div className="card col" style={{ gap: 6 }}>
      <h3 style={{ margin: 0 }}>{title}</h3><span className="muted tiny">{hint}</span>
      {rows.map(([k, v], i) => (
        <div key={`${i}${k}`} className="row nowrap" style={{ gap: 4 }}>
          <input className="mono" defaultValue={k} aria-label="Name" style={{ width: 110 }} onBlur={(e) => { const n = e.target.value.trim(); if (n && n !== k) onChange(Object.fromEntries(rows.map(([a, b], j) => [j === i ? n : a, b]))); }} />
          <input className="grow" defaultValue={show(v)} aria-label={k} onBlur={(e) => { if (e.target.value !== show(v)) onChange({ ...value, [k]: read(e.target.value) }); }} />
          <button className="small ghost" aria-label="Remove" onClick={() => onChange(Object.fromEntries(rows.filter((_, j) => j !== i)))}>✕</button>
        </div>
      ))}
      <div><button className="small" onClick={() => onChange({ ...value, [`new${rows.length + 1}`]: 0 })}>Add</button></div>
    </div>
  );
}

/** A piece of the rules as JSON, for what has no form. */
function Lines({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const [text, setText] = useState(JSON.stringify(value)), [bad, setBad] = useState(false);
  return <textarea className="code" rows={2} style={{ minHeight: 0, ...(bad ? { borderColor: "var(--danger)" } : {}) }} value={text} onChange={(e) => { setText(e.target.value); try { onChange(JSON.parse(e.target.value)); setBad(false); } catch { setBad(true); } }} />;
}

/** Everything about one item. What has no field here is in the JSON below it. */
export function ItemModal({ item, rs, onSave, onClose }: { item: ItemDef; rs: Ruleset; onSave: (it: ItemDef) => void; onClose: () => void }) {
  const [it, setIt] = useState(item), [json, setJson] = useState(""), up = (p: Partial<ItemDef>) => setIt({ ...it, ...p });
  const rest = (x: ItemDef) => { const { key: _k, name: _n, icon: _i, description: _d, value: _v, rarity: _r, tags: _t, slot: _s, weapon: _w, armour: _a, bulk: _b, supply: _u, ...more } = x; return more; };
  const w = it.weapon;
  let bad = ""; if (json) try { JSON.parse(json); } catch (e) { bad = (e as Error).message; }
  return (
    <Modal title={it.name || "Item"} wide onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!!bad || !it.key || !it.name} onClick={() => { const { key, name, icon, description, value, rarity, tags, slot, weapon, armour, bulk, supply } = it; onSave(json ? { key, name, icon, description, value, rarity, tags, slot, weapon, armour, bulk, supply, ...JSON.parse(json) } : it); onClose(); }}>Done</button></>}>
      <div className="col">
        <div className="row nowrap">
          <Field label="Icon"><input value={it.icon ?? ""} maxLength={4} style={{ width: 56, textAlign: "center" }} onChange={(e) => up({ icon: e.target.value || undefined })} /></Field>
          <Field label="Name" className="grow"><input value={it.name} onChange={(e) => up({ name: e.target.value })} /></Field><Field label="Key"><input className="mono" value={it.key} onChange={(e) => up({ key: e.target.value })} /></Field>
        </div>
        <Prose kind="summary" label="Description" hint="Shown when somebody hovers over it." value={it.description ?? ""} onChange={(v) => up({ description: v })} about={() => `An item called ${it.name}.`} />
        <div className="row nowrap">
          <Field label="Rarity" className="grow"><select value={it.rarity ?? ""} onChange={(e) => up({ rarity: e.target.value || undefined })}><option value="" />{rs.rarities.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select></Field>
          <Field label="Worth" className="grow"><input value={it.value ?? ""} onChange={(e) => up({ value: e.target.value || undefined })} /></Field>
          <Field label="Worn or held as" className="grow"><select value={it.slot ?? ""} onChange={(e) => up({ slot: (e.target.value || undefined) as ItemDef["slot"] })}><option value="">Just carried</option>{["weapon", "offhand", "armour", "shield", "worn"].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Tags" className="grow"><ListInput value={it.tags} onChange={(v) => up({ tags: v.length ? v : undefined })} placeholder="quest, consumable" /></Field>
        </div>
        {w && <div className="row nowrap">
          <Field label="Damage" className="grow"><input className="mono" value={w.damage ?? ""} onChange={(e) => up({ weapon: { ...w, damage: e.target.value || undefined } })} /></Field>
          <Field label={`Range (${rs.grid.unit})`}><Num width={80} min={0} value={w.range} onChange={(v) => up({ weapon: { ...w, range: v ?? rs.grid.cellDistance } })} /></Field>
          <label className="check small" style={{ alignSelf: "flex-end", paddingBottom: 6 }}><input type="checkbox" checked={!!w.twoHanded} onChange={(e) => up({ weapon: { ...w, twoHanded: e.target.checked || undefined } })} /> Two hands</label>
        </div>}
        {rs.survival && <div className="row nowrap" style={{ alignItems: "flex-end" }}>
          {rs.survival.carry && <Field label="Room in a pack"><Num width={80} min={0} value={it.bulk} onChange={(v) => up({ bulk: v })} /></Field>}
          <Field label="Worth in the stores" className="grow"><StockInput value={it.supply} rs={{ ...rs, survival: { ...rs.survival, tracks: [] } }} onChange={(v) => up({ supply: v })} /></Field>
        </div>}
        {it.armour && <Field label="Base armour"><Num width={80} min={0} value={it.armour.base} onChange={(v) => up({ armour: { ...it.armour!, base: v ?? 0 } })} /></Field>}
        <details><summary className="small muted">Bonuses, uses and charges (JSON)</summary><textarea className="code" style={{ minHeight: 140, ...(bad ? { borderColor: "var(--danger)" } : {}) }} value={json || JSON.stringify(rest(it), null, 2)} onChange={(e) => setJson(e.target.value)} />{bad && <div className="small" style={{ color: "var(--danger)" }}>{bad}</div>}</details>
      </div>
    </Modal>
  );
}
