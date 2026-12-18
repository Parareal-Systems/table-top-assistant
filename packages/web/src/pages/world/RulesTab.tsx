// The rule set editor. Built-in rule sets are copied into the database on
// first start, so everything here is the group's own to change. Changes are
// local until saved; export/import moves rule sets between tables.

import { ItemName } from "../../components/Tip.tsx";
import { useEffect, useMemo, useState } from "react";
import {
  RESOLVER_KINDS, checkDice, checkLootTables, entryOdds, randomSeed, resolve, rollLoot, rollNamed, simulate, validateRuleset,
  type ConditionDef, type ItemDef, type LootEntry, type LootResult, type LootTable, type ResolutionDef, type Ruleset, type World,
} from "@tta/engine";
import { Share, type Kind } from "../../components/Share.tsx";
import { ResolutionForm, Steps, sampleInput } from "../../components/Resolve.tsx";
import { Busy, Field, ListInput, Loading, Tabs } from "../../components/ui.tsx";
import { del, get, post, put } from "../../lib/api.ts";
import { toast, toastError, useLoad } from "../../lib/store.ts";
import { Creatures, ItemModal } from "./Creatures.tsx";
import { Survival } from "./SurvivalRules.tsx";
import { GridPick, Num, Pick } from "./stage.tsx";

type Section = "basics" | "dice" | "resolutions" | "loot" | "creatures" | "items" | "conditions" | "survival" | "rules" | "json";

/** What each section is about, as the kind of thing to bring in or save. */
const SHARED: Partial<Record<Section, Kind>> = { creatures: "creatures", loot: "tables", items: "items", conditions: "conditions", rules: "texts" };

export function RulesTab({ world, onWorld }: { world: World; onWorld: (w: World) => void }) {
  const list = useLoad(() => get<{ id: string; name: string; builtin: boolean; style: string }[]>("/api/rulesets"), [world.rulesetId]);
  const loaded = useLoad(() => get<Ruleset>(`/api/rulesets/${world.rulesetId}`), [world.rulesetId]);
  const [rs, setRs] = useState<Ruleset | null>(null);
  const [section, setSection] = useState<Section>("basics"), [fresh, setFresh] = useState<string>();
  useEffect(() => { if (loaded.data) setRs(structuredClone(loaded.data)); }, [loaded.data]);
  if (!rs || !loaded.data) return <Loading what="rules" />;
  const builtin = list.data?.find((x) => x.id === rs.id)?.builtin;
  const dirty = JSON.stringify(rs) !== JSON.stringify(loaded.data);
  const check = validateRuleset(rs);
  const switchRuleset = async (id: string) => onWorld(await put<World>(`/api/worlds/${world.id}`, { rulesetId: id }));

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="card row">
        <Field label="This world plays by" className="grow">
          <select value={world.rulesetId} onChange={(e) => { if (dirty && !confirm("Discard unsaved rule changes?")) return; void switchRuleset(e.target.value).catch(toastError); }}>
            {list.data?.map((r) => <option key={r.id} value={r.id}>{r.name}{r.builtin ? " (built in)" : ""}</option>)}
          </select>
        </Field>
        <div className="row" style={{ alignSelf: "flex-end" }}>
          <Busy className="primary" disabled={!dirty || !check.ok} onClick={async () => {
            const out = await put<{ ruleset: Ruleset; warnings: string[] }>(`/api/rulesets/${rs.id}`, rs);
            loaded.setData(out.ruleset);
            toast(out.warnings.length ? `Saved, with ${out.warnings.length} warnings` : "Rules saved", "good");
          }}>Save rules</Busy>
          {dirty && <button onClick={() => setRs(structuredClone(loaded.data!))}>Discard</button>}
          <Busy onClick={async () => {
            const name = prompt("Name for your copy:", `${rs.name} (house rules)`);
            if (!name) return;
            const copy = await post<Ruleset>(`/api/rulesets/${rs.id}/fork`, { name });
            await switchRuleset(copy.id);
            await list.reload();
            toast("This world now uses your copy", "good");
          }}>Copy as house rules</Busy>
          <Share world={world} kind={SHARED[section] ?? "ruleset"} dirty={dirty && "Save the rules first"} onDone={async (b) => {
            const made = SHARED[section] === "creatures" ? b.made.creatures?.[0] : undefined;
            onWorld(b.world);
            await Promise.all([list.reload(), b.world.rulesetId === world.rulesetId ? loaded.reload() : undefined]);
            if (made) setFresh(made);
          }} />
          {builtin ? <Busy className="ghost" onClick={async () => { if (!confirm("Put this rule set back the way it shipped? Your edits to it are lost.")) return; loaded.setData(await post<Ruleset>(`/api/rulesets/${rs.id}/reset`)); }}>Reset</Busy>
            : <Busy className="danger" onClick={async () => { await del(`/api/rulesets/${rs.id}`); toast("Deleted"); await list.reload(); }}>Delete</Busy>}
        </div>
      </div>
      {(!check.ok || check.warnings.length > 0) && (
        <div className="card" style={{ borderColor: check.ok ? "var(--warn)" : "var(--danger)" }}>
          {check.errors.map((e) => <div key={e} style={{ color: "var(--danger)" }}>✕ {e}</div>)}
          {check.warnings.map((e) => <div key={e} className="muted">⚠ {e}</div>)}
        </div>
      )}
      <Tabs compact value={section} onChange={setSection} tabs={[
        { key: "basics", label: "Basics" }, { key: "dice", label: "Dice" }, { key: "resolutions", label: "Resolutions" },
        { key: "creatures", label: "Creatures" }, { key: "loot", label: "Loot tables" }, { key: "items", label: "Items" }, { key: "conditions", label: "Conditions & damage" }, { key: "survival", label: "Survival" },
        { key: "rules", label: "Rules text" }, { key: "json", label: "JSON" },
      ]} />
      {section === "basics" && <Basics rs={rs} set={setRs} />}
      {section === "dice" && <Dice rs={rs} set={setRs} />}
      {section === "resolutions" && <Resolutions rs={rs} set={setRs} />}
      {section === "loot" && <Loot rs={rs} set={setRs} />}
      {section === "creatures" && <Creatures key={fresh} start={fresh} rs={rs} set={setRs} world={world} dirty={dirty} onWorld={onWorld} />}
      {section === "items" && <Items rs={rs} set={setRs} />}
      {section === "conditions" && <Conditions rs={rs} set={setRs} />}
      {section === "survival" && <Survival rs={rs} set={setRs} />}
      {section === "rules" && <RulesText rs={rs} set={setRs} />}
      {section === "json" && <Json rs={rs} set={setRs} />}
    </div>
  );
}

type P = { rs: Ruleset; set: (r: Ruleset) => void };

function Basics({ rs, set }: P) {
  const up = (p: Partial<Ruleset>) => set({ ...rs, ...p });
  return (
    <div className="grid two" style={{ alignItems: "start" }}>
      <div className="card col">
        <Field label="Name"><input value={rs.name} onChange={(e) => up({ name: e.target.value })} /></Field>
        <div className="row nowrap">
          <Field label="Version" className="grow"><input value={rs.version} onChange={(e) => up({ version: e.target.value })} /></Field>
          <Field label="Kind of game" className="grow">
            <select value={rs.style} onChange={(e) => up({ style: e.target.value as Ruleset["style"] })}>
              <option value="rpg">Role-playing</option><option value="wargame">Wargame</option><option value="narrative">Narrative</option>
            </select>
          </Field>
        </div>
        <Field label="Description"><textarea value={rs.description} onChange={(e) => up({ description: e.target.value })} /></Field>
        <Field label="Licence"><input value={rs.license ?? ""} onChange={(e) => up({ license: e.target.value })} /></Field>
        <Field label="Attribution" hint="Shown on the credits page. Content under CC-BY must keep its attribution."><textarea value={rs.attribution ?? ""} onChange={(e) => up({ attribution: e.target.value })} /></Field>
      </div>
      <div className="col">
        <div className="card col">
          <h3>Grid</h3>
          <div className="row nowrap">
            <Field label="New maps have" className="grow"><GridPick value={rs.grid.type} onChange={(type) => up({ grid: { ...rs.grid, type } })} /></Field>
            <Field label="One cell is" className="grow"><input type="number" value={rs.grid.cellDistance} onChange={(e) => up({ grid: { ...rs.grid, cellDistance: Number(e.target.value) } })} /></Field>
            <Field label="Unit" className="grow"><input value={rs.grid.unit} onChange={(e) => up({ grid: { ...rs.grid, unit: e.target.value } })} /></Field>
          </div>
        </div>
        <div className="card col">
          <h3>NPC flavour</h3>
          <Field label="Tone" hint="What people and places in these rules are like."><input value={rs.npcFlavor?.tone ?? ""} onChange={(e) => up({ npcFlavor: { ...rs.npcFlavor, tone: e.target.value } })} /></Field>
          <Field label="Peoples and cultures"><ListInput value={rs.npcFlavor?.cultures} onChange={(v) => up({ npcFlavor: { ...rs.npcFlavor, cultures: v } })} /></Field>
          <Field label="Typical roles"><ListInput value={rs.npcFlavor?.roles} onChange={(v) => up({ npcFlavor: { ...rs.npcFlavor, roles: v } })} /></Field>
        </div>
        <div className="card col">
          <h3>Abilities and stats</h3>
          <p className="muted small" style={{ margin: 0 }}>{rs.abilities.map((a) => a.abbr ?? a.name).join(" · ") || "No abilities"}{rs.stats.length ? ` — ${rs.stats.length} stats` : ""}. Edit these in the JSON tab.</p>
        </div>
      </div>
    </div>
  );
}

function Dice({ rs, set }: P) {
  const [last, setLast] = useState<Record<string, string>>({});
  const entries = Object.entries(rs.dice);
  const rename = (old: string, k: string) => set({ ...rs, dice: Object.fromEntries(entries.map(([a, b]) => [a === old ? k : a, b])) });
  return (
    <div className="card col">
      <p className="muted small" style={{ margin: 0 }}>Named rolls the table and the rules use, such as <code>initiative</code>. Dice notation: <code>2d20kh1</code> keep highest, <code>4d6dl1</code> drop lowest, <code>1d6!</code> exploding, <code>8d6&gt;=5</code> count successes, <code>4dF</code> fudge, <code>1d8+3[slashing]</code> typed damage. <code>{"{dex_mod}"}</code> fills in a stat.</p>
      {entries.map(([k, v]) => {
        const err = checkDice(v.replace(/\{[^}]*\}/g, "0"));
        return (
          <div key={k} className="row nowrap">
            <input style={{ maxWidth: 180 }} defaultValue={k} onBlur={(e) => e.target.value && e.target.value !== k && rename(k, e.target.value)} />
            <input className="mono grow" value={v} onChange={(e) => set({ ...rs, dice: { ...rs.dice, [k]: e.target.value } })} style={err ? { borderColor: "var(--danger)" } : undefined} title={err ?? ""} />
            <button className="small" onClick={() => { try { setLast({ ...last, [k]: rollNamed(rs, k, {}).text }); } catch (e) { setLast({ ...last, [k]: (e as Error).message }); } }}>Roll</button>
            <span className="small muted" style={{ minWidth: 160 }}>{last[k]}</span>
            <button className="small ghost" onClick={() => { const { [k]: _gone, ...rest } = rs.dice; set({ ...rs, dice: rest }); }}>✕</button>
          </div>
        );
      })}
      <div><button className="small" onClick={() => set({ ...rs, dice: { ...rs.dice, [`roll${entries.length + 1}`]: "1d20" } })}>Add a named roll</button></div>
    </div>
  );
}

function Resolutions({ rs, set }: P) {
  const [sel, setSel] = useState(rs.resolutions[0]?.key ?? "");
  const def = rs.resolutions.find((r) => r.key === sel);
  const i = rs.resolutions.findIndex((r) => r.key === sel);
  const upd = (d: ResolutionDef) => { const next = [...rs.resolutions]; next[i] = d; set({ ...rs, resolutions: next }); if (d.key !== sel) setSel(d.key); };
  return (
    <div className="split">
      <div className="panel">
        <div className="list" style={{ padding: 6 }}>
          {rs.resolutions.map((r) => <div key={r.key} className={`item${r.key === sel ? " active" : ""}`} onClick={() => setSel(r.key)}><div className="grow"><div>{r.name}</div><div className="meta">{r.kind}</div></div></div>)}
        </div>
        <div style={{ padding: 8 }}><button className="small" onClick={() => {
          const key = `resolution-${rs.resolutions.length + 1}`;
          set({ ...rs, resolutions: [...rs.resolutions, { key, name: "New resolution", kind: "d20-check", params: { dice: "1d20" } }] });
          setSel(key);
        }}>Add</button></div>
      </div>
      {def ? <ResolutionEditor key={def.key} def={def} onChange={upd} onDelete={() => { set({ ...rs, resolutions: rs.resolutions.filter((r) => r.key !== sel) }); setSel(rs.resolutions[0]?.key ?? ""); }} /> : <div />}
    </div>
  );
}

function ResolutionEditor({ def, onChange, onDelete }: { def: ResolutionDef; onChange: (d: ResolutionDef) => void; onDelete: () => void }) {
  const [params, setParams] = useState(JSON.stringify(def.params, null, 2));
  const [paramErr, setParamErr] = useState<string | null>(null);
  const [input, setInput] = useState<Record<string, unknown>>(sampleInput(def.kind));
  const [result, setResult] = useState<ReturnType<typeof resolve> | null>(null);
  const [avg, setAvg] = useState<string | null>(null);
  const numericOutcome = result ? Object.entries(result.outcome).filter(([, v]) => typeof v === "number").map(([k]) => k) : [];
  return (
    <div className="col">
      <div className="card col">
        <div className="row nowrap">
          <Field label="Name" className="grow"><input value={def.name} onChange={(e) => onChange({ ...def, name: e.target.value })} /></Field>
          <Field label="Key" className="grow"><input className="mono" value={def.key} onChange={(e) => onChange({ ...def, key: e.target.value.replace(/[^\w-]/g, "") })} /></Field>
          <Field label="Resolver" className="grow">
            <select value={def.kind} onChange={(e) => { const kind = e.target.value as ResolutionDef["kind"]; onChange({ ...def, kind }); setInput(sampleInput(kind)); }}>
              {RESOLVER_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          </Field>
        </div>
        <Field label="How it works (shown to players)"><textarea rows={3} value={def.description ?? ""} onChange={(e) => onChange({ ...def, description: e.target.value })} /></Field>
        <Field label="Tuning" hint={paramErr ?? "Numbers and dice the resolver reads: crit ranges, cover rules, wound tables, bands…"}>
          <textarea className="code" style={{ minHeight: 180 }} value={params} onChange={(e) => {
            setParams(e.target.value);
            try { onChange({ ...def, params: JSON.parse(e.target.value) }); setParamErr(null); } catch (err) { setParamErr(`Not valid JSON yet: ${(err as Error).message}`); }
          }} />
        </Field>
        <div><button className="small danger" onClick={onDelete}>Delete this resolution</button></div>
      </div>
      <div className="card col">
        <h3>Try it</h3>
        <ResolutionForm def={def} value={input} onChange={setInput} />
        <div className="row">
          <button className="primary" onClick={() => { try { setResult(resolve(def, input)); } catch (e) { toastError(e); } }}>Roll</button>
          {numericOutcome.map((f) => (
            <button key={f} className="small" onClick={() => { const e = simulate(def, input, f, 4000); setAvg(`${f}: average ${e.mean.toFixed(2)} (from ${e.min} to ${e.max}, ${e.samples} rolls)`); }}>Average {f}</button>
          ))}
        </div>
        {avg && <div className="small" style={{ color: "var(--accent-2)" }}>{avg}</div>}
        {result && <><div><b>{result.summary}</b></div><Steps steps={result.steps} /></>}
      </div>
    </div>
  );
}

function Loot({ rs, set }: P) {
  const [sel, setSel] = useState(rs.lootTables[0]?.key ?? "");
  const [opened, setOpened] = useState<LootResult | null>(null);
  const problems = useMemo(() => checkLootTables(rs.lootTables), [rs.lootTables]);
  const t = rs.lootTables.find((x) => x.key === sel);
  const i = rs.lootTables.findIndex((x) => x.key === sel);
  const upd = (nt: LootTable) => { const next = [...rs.lootTables]; next[i] = nt; set({ ...rs, lootTables: next }); if (nt.key !== sel) setSel(nt.key); };
  const odds = t ? entryOdds(t) : [];
  const setEntry = (j: number, e: LootEntry) => { if (!t) return; const entries = [...t.entries]; entries[j] = e; upd({ ...t, entries }); };
  return (
    <div className="split">
      <div className="panel">
        <div className="list" style={{ padding: 6 }}>
          {rs.lootTables.map((x) => <div key={x.key} className={`item${x.key === sel ? " active" : ""}`} onClick={() => { setSel(x.key); setOpened(null); }}><div className="grow"><div>{x.name}</div><div className="meta mono">{x.key}</div></div></div>)}
        </div>
        <div style={{ padding: 8 }}><button className="small" onClick={() => {
          const key = `table-${rs.lootTables.length + 1}`;
          set({ ...rs, lootTables: [...rs.lootTables, { key, name: "New table", rolls: "1", entries: [{ weight: 1, item: "Nothing of note" }] }] });
          setSel(key);
        }}>Add table</button></div>
        <p className="muted tiny" style={{ padding: "0 10px" }}>Chests on generated maps use <code>chest-common</code> and <code>chest-rare</code>.</p>
      </div>
      {t ? (
        <div className="col">
          {problems.length > 0 && <div className="card" style={{ borderColor: "var(--warn)" }}>{problems.map((p) => <div key={p} className="small">⚠ {p}</div>)}</div>}
          <div className="card col">
            <div className="row nowrap">
              <Field label="Name" className="grow"><input value={t.name} onChange={(e) => upd({ ...t, name: e.target.value })} /></Field>
              <Field label="Key" className="grow"><input className="mono" value={t.key} onChange={(e) => upd({ ...t, key: e.target.value.replace(/[^\w-]/g, "") })} /></Field>
              <Field label="Rolls on the table"><input className="mono" value={t.rolls} onChange={(e) => upd({ ...t, rolls: e.target.value })} style={{ width: 90 }} /></Field>
              <label className="check" style={{ alignSelf: "flex-end", paddingBottom: 8 }}><input type="checkbox" checked={!!t.unique} onChange={(e) => upd({ ...t, unique: e.target.checked })} /> No repeats</label>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="small" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr className="muted" style={{ textAlign: "left" }}><th>Weight</th><th>Odds</th><th>Item, or…</th><th>…another table</th><th>Qty</th><th>Coins</th><th>Rarity</th><th /></tr></thead>
                <tbody>
                  {t.entries.map((e, j) => (
                    <tr key={j}>
                      <td><input type="number" value={e.weight} onChange={(ev) => setEntry(j, { ...e, weight: Number(ev.target.value) })} style={{ width: 64 }} /></td>
                      <td className="muted nowrap">{((odds[j] ?? 0) * 100).toFixed(1)}%</td>
                      <td><input list="tta-items" value={e.item ?? ""} onChange={(ev) => setEntry(j, { ...e, item: ev.target.value || undefined })} /></td>
                      <td><select value={e.table ?? ""} onChange={(ev) => setEntry(j, { ...e, table: ev.target.value || undefined })}><option value="" />{rs.lootTables.filter((x) => x.key !== t.key).map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select></td>
                      <td><input className="mono" value={e.qty ?? ""} onChange={(ev) => setEntry(j, { ...e, qty: ev.target.value || undefined })} style={{ width: 70 }} placeholder="1" /></td>
                      <td><input className="mono" value={Object.entries(e.coins ?? {}).map(([k, v]) => `${k}: ${v}`).join(", ")} onChange={(ev) => setEntry(j, { ...e, coins: parseCoins(ev.target.value) })} placeholder="gp: 2d6" style={{ width: 130 }} /></td>
                      <td><select value={e.rarity ?? ""} onChange={(ev) => setEntry(j, { ...e, rarity: ev.target.value || undefined })}><option value="" />{rs.rarities.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select></td>
                      <td><button className="small ghost" onClick={() => upd({ ...t, entries: t.entries.filter((_, k) => k !== j) })}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <datalist id="tta-items">{rs.items.map((it) => <option key={it.key} value={it.key}>{it.name}</option>)}</datalist>
            </div>
            <div className="row">
              <button className="small" onClick={() => upd({ ...t, entries: [...t.entries, { weight: 1, item: "" }] })}>Add a line</button>
              <span className="grow" />
              <button className="small danger" onClick={() => { set({ ...rs, lootTables: rs.lootTables.filter((x) => x.key !== t.key) }); setSel(rs.lootTables[0]?.key ?? ""); }}>Delete table</button>
            </div>
          </div>
          <div className="card col">
            <div className="row"><h3 className="grow" style={{ margin: 0 }}>Open a test chest</h3><button className="primary small" onClick={() => setOpened(rollLoot(rs, t.key, randomSeed()))}>Open one</button></div>
            {opened && <LootView loot={opened} rs={rs} />}
          </div>
        </div>
      ) : <div />}
    </div>
  );
}

export function LootView({ loot, rs }: { loot: LootResult; rs?: Ruleset }) {
  const coins = Object.entries(loot.coins).filter(([, v]) => v > 0);
  return (
    <div className="col" style={{ gap: 4 }}>
      {coins.length > 0 && <div>💰 {coins.map(([k, v]) => `${v} ${k}`).join(", ")}</div>}
      {loot.lines.map((l, i) => {
        const rar = rs?.rarities.find((r) => r.key === l.rarity);
        const def = l.item ?? rs?.items.find((x) => x.name === l.name);
        return <div key={i} className="row" style={{ gap: 6 }}><ItemName qty={l.qty} rs={rs} def={def} item={{ id: "", name: l.name, qty: l.qty, rarity: l.rarity, description: def?.description ?? "" }} />{rar && <span className="badge" style={{ color: rar.color }}>{rar.name}</span>}</div>;
      })}
      {!coins.length && !loot.lines.length && <div className="muted">Nothing but dust.</div>}
    </div>
  );
}

function parseCoins(s: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const part of s.split(",")) { const [k, v] = part.split(":").map((x) => x?.trim()); if (k && v) out[k] = v; }
  return Object.keys(out).length ? out : undefined;
}

function Items({ rs, set }: P) {
  const [q, setQ] = useState(""), [open, setOpen] = useState<number | null>(null);
  const shown = rs.items.map((it, i) => ({ it, i })).filter(({ it }) => !q || `${it.name} ${it.key} ${(it.tags ?? []).join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  const upd = (i: number, it: ItemDef) => { const next = [...rs.items]; next[i] = it; set({ ...rs, items: next }); };
  return (
    <div className="card col">
      <div className="row"><input placeholder="Search items" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 300 }} /><span className="grow" /><button className="small" onClick={() => set({ ...rs, items: [{ key: `item-${Date.now().toString(36)}`, name: "New item", rarity: rs.rarities[0]?.key }, ...rs.items] })}>Add item</button></div>
      <div style={{ overflowX: "auto" }}>
        <table className="small" style={{ width: "100%" }}>
          <thead><tr className="muted" style={{ textAlign: "left" }}><th>Name</th><th>Key</th><th>Rarity</th><th>Value</th><th>Dice</th><th>Tags</th><th>Description</th><th /></tr></thead>
          <tbody>
            {shown.map(({ it, i }) => (
              <tr key={i}>
                <td><input value={it.name} onChange={(e) => upd(i, { ...it, name: e.target.value })} /></td>
                <td><input className="mono" value={it.key} onChange={(e) => upd(i, { ...it, key: e.target.value })} style={{ width: 130 }} /></td>
                <td><select value={it.rarity ?? ""} onChange={(e) => upd(i, { ...it, rarity: e.target.value || undefined })}><option value="" />{rs.rarities.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select></td>
                <td><input value={it.value ?? ""} onChange={(e) => upd(i, { ...it, value: e.target.value })} style={{ width: 110 }} /></td>
                <td><input className="mono" value={it.damage ?? ""} onChange={(e) => upd(i, { ...it, damage: e.target.value || undefined })} style={{ width: 100 }} /></td>
                <td><ListInput value={it.tags} onChange={(v) => upd(i, { ...it, tags: v })} /></td>
                <td><input value={it.description ?? ""} onChange={(e) => upd(i, { ...it, description: e.target.value })} /></td>
                <td><div className="row nowrap" style={{ gap: 2 }}><button className="small" onClick={() => setOpen(i)}>Edit</button><button className="small ghost" title="Copy into a new item" onClick={() => { const key = `${it.key}-${Date.now().toString(36).slice(-4)}`; set({ ...rs, items: [...rs.items, { ...structuredClone(it), key, name: `${it.name} (copy)` }] }); setOpen(rs.items.length); }}>⧉</button><button className="small ghost" aria-label="Remove" onClick={() => set({ ...rs, items: rs.items.filter((_, k) => k !== i) })}>✕</button></div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open !== null && rs.items[open] && <ItemModal key={open} item={rs.items[open]} rs={rs} onSave={(it) => upd(open, it)} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Conditions({ rs, set }: P) {
  return (
    <div className="grid two" style={{ alignItems: "start" }}>
      <div className="card col">
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>Conditions</h3><button className="small" onClick={() => set({ ...rs, conditions: [...rs.conditions, { key: `condition-${rs.conditions.length + 1}`, name: "New condition", summary: "" }] })}>Add</button></div>
        {rs.conditions.map((c, i) => (
          <div key={i} className="col" style={{ gap: 4, borderTop: "1px solid var(--line)", paddingTop: 8 }}>
            <div className="row nowrap"><input value={c.name} onChange={(e) => { const n = [...rs.conditions]; n[i] = { ...c, name: e.target.value }; set({ ...rs, conditions: n }); }} /><button className="small ghost" onClick={() => set({ ...rs, conditions: rs.conditions.filter((_, k) => k !== i) })}>✕</button></div>
            <textarea rows={2} value={c.summary} onChange={(e) => { const n = [...rs.conditions]; n[i] = { ...c, summary: e.target.value }; set({ ...rs, conditions: n }); }} />
            <ConditionDoes c={c} rs={rs} onChange={(x) => set({ ...rs, conditions: rs.conditions.map((y, k) => (k === i ? x : y)) })} />
          </div>
        ))}
      </div>
      <div className="card col">
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>Damage types</h3><button className="small" onClick={() => set({ ...rs, damageTypes: [...rs.damageTypes, { key: `type${rs.damageTypes.length + 1}`, name: "New type" }] })}>Add</button></div>
        <p className="muted small" style={{ margin: 0 }}>Tag damage dice with these, like <code>2d6[fire]</code>, and targets can resist, be vulnerable to, or ignore them.</p>
        {rs.damageTypes.map((d, i) => (
          <div key={i} className="row nowrap">
            <input className="mono" value={d.key} onChange={(e) => { const n = [...rs.damageTypes]; n[i] = { ...d, key: e.target.value }; set({ ...rs, damageTypes: n }); }} style={{ maxWidth: 140 }} />
            <input value={d.name} onChange={(e) => { const n = [...rs.damageTypes]; n[i] = { ...d, name: e.target.value }; set({ ...rs, damageTypes: n }); }} />
            <button className="small ghost" onClick={() => set({ ...rs, damageTypes: rs.damageTypes.filter((_, k) => k !== i) })}>✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** What a condition does to somebody's numbers, day after day. */
function ConditionDoes({ c, rs, onChange }: { c: ConditionDef; rs: Ruleset; onChange: (c: ConditionDef) => void }) {
  const tidy = (x: ConditionDef): ConditionDef => { const m = Object.fromEntries(Object.entries(x.mods ?? {}).filter(([, v]) => v && (typeof v !== "object" || Object.keys(v).length))); return { ...x, mods: Object.keys(m).length ? m : undefined, rest: x.rest || undefined }; };
  const mods = (p: ConditionDef["mods"]) => onChange(tidy({ ...c, mods: { ...c.mods, ...p } })), h = c.harm, skill = Object.keys(c.mods?.skills ?? {});
  return (
    <details><summary className="small muted">{c.mods || h || c.rest ? "What it does" : "Give it an effect"}</summary>
      <div className="col" style={{ gap: 6, marginTop: 6 }}>
        <div className="row small" style={{ gap: 10 }}>
          <label className="row nowrap" style={{ gap: 4 }}>Every roll <Num width={62} value={c.mods?.check} onChange={(v) => mods({ check: v })} /></label>
          <label className="row nowrap" style={{ gap: 4 }}>Movement <Num width={62} value={c.mods?.speed} onChange={(v) => mods({ speed: v })} /></label>
          <label className="check"><input type="checkbox" checked={!!c.rest} onChange={(e) => onChange(tidy({ ...c, rest: e.target.checked }))} /> A safe night ends it</label>
        </div>
        <div className="row small" style={{ gap: 10 }}>{rs.skills.map((s) => <label key={s.key} className="row nowrap" style={{ gap: 4 }}>{s.name} <Num width={56} value={c.mods?.skills?.[s.key]} onChange={(v) => { const next = { ...c.mods?.skills }; if (v) next[s.key] = v; else delete next[s.key]; mods({ skills: next }); }} /></label>)}{skill.length > 0 && <span />}</div>
        <div className="row small" style={{ gap: 6 }}>
          <label className="check"><input type="checkbox" checked={!!h} onChange={(e) => onChange({ ...c, harm: e.target.checked ? { every: "day", damage: "1" } : undefined })} /> Goes on hurting</label>
          {h && <><select value={h.every} onChange={(e) => onChange({ ...c, harm: { ...h, every: e.target.value as "day" | "journey" } })}><option value="day">every day</option><option value="journey">on every journey</option></select><input className="mono" aria-label="Damage" style={{ width: 70 }} value={h.damage} onChange={(e) => onChange({ ...c, harm: { ...h, damage: e.target.value } })} />
            <span>unless</span><Pick value={h.skill} empty="never" options={rs.skills.map((s) => ({ key: s.key, label: s.name }))} onChange={(v) => onChange({ ...c, harm: { ...h, skill: v || undefined, dc: v ? h.dc ?? 8 : undefined } })} />{h.skill && <Num width={60} min={1} max={40} value={h.dc} onChange={(v) => onChange({ ...c, harm: { ...h, dc: v } })} />}</>}
        </div>
      </div>
    </details>
  );
}

function RulesText({ rs, set }: P) {
  const [sel, setSel] = useState(rs.rules[0]?.id ?? "");
  const r = rs.rules.find((x) => x.id === sel);
  const cats = [...new Set(rs.rules.map((x) => x.category))];
  const upd = (p: Partial<Ruleset["rules"][number]>) => set({ ...rs, rules: rs.rules.map((x) => (x.id === sel ? { ...x, ...p } : x)) });
  return (
    <div className="split">
      <div className="panel" style={{ maxHeight: 640, overflow: "auto" }}>
        {cats.map((c) => (
          <div key={c} style={{ padding: 6 }}>
            <h4 style={{ margin: "4px 6px" }}>{c}</h4>
            {rs.rules.filter((x) => x.category === c).map((x) => <div key={x.id} className={`item${x.id === sel ? " active" : ""}`} onClick={() => setSel(x.id)}>{x.title}</div>)}
          </div>
        ))}
        <div style={{ padding: 8 }}><button className="small" onClick={() => { const id = `rule-${Date.now().toString(36)}`; set({ ...rs, rules: [...rs.rules, { id, title: "New rule", category: cats[0] ?? "House rules", body: "" }] }); setSel(id); }}>Add a rule</button></div>
      </div>
      {r ? (
        <div className="card col">
          <div className="row nowrap">
            <Field label="Title" className="grow"><input value={r.title} onChange={(e) => upd({ title: e.target.value })} /></Field>
            <Field label="Category"><input value={r.category} onChange={(e) => upd({ category: e.target.value })} list="tta-rule-cats" /></Field>
            <datalist id="tta-rule-cats">{cats.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <Field label="Text"><textarea rows={14} value={r.body} onChange={(e) => upd({ body: e.target.value })} /></Field>
          <div><button className="small danger" onClick={() => { set({ ...rs, rules: rs.rules.filter((x) => x.id !== sel) }); setSel(rs.rules[0]?.id ?? ""); }}>Delete</button></div>
        </div>
      ) : <div />}
    </div>
  );
}

function Json({ rs, set }: P) {
  const [text, setText] = useState(JSON.stringify(rs, null, 2));
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => setText(JSON.stringify(rs, null, 2)), [rs]);
  return (
    <div className="card col">
      <p className="muted small" style={{ margin: 0 }}>Everything in the rule set, including abilities, stats and skills. Apply checks it; Save rules (at the top) stores it.</p>
      <textarea className="code" style={{ minHeight: 520 }} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      <div className="row">
        <button className="primary" onClick={() => {
          try {
            const next = JSON.parse(text) as Ruleset;
            const v = validateRuleset(next);
            if (!v.ok) { setMsg(v.errors.join("; ")); return; }
            set({ ...next, id: rs.id });
            setMsg(v.warnings.length ? `Applied. Warnings: ${v.warnings.join("; ")}` : "Applied. Remember to save.");
          } catch (e) { setMsg((e as Error).message); }
        }}>Apply</button>
        {msg && <span className="small muted">{msg}</span>}
      </div>
    </div>
  );
}
