// A form for one of the rule set's resolutions (attack, check, shooting...),
// built from the fields its resolver understands, plus a readable result.

import { useState } from "react";
import { RESOLVER_INPUTS, getPath, setPath, type ResolutionDef, type ResolutionStep, type RollResult } from "@tta/engine";

export function ResolutionForm({ def, value, onChange }: { def: ResolutionDef; value: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void }) {
  const fields = RESOLVER_INPUTS[def.kind] ?? [];
  const groups = [...new Set(fields.map((f) => f.group ?? ""))];
  const set = (k: string, v: unknown) => { const next = structuredClone(value); setPath(next, k, v); onChange(next); };
  return (
    <div className="col" style={{ gap: 8 }}>
      {groups.map((g) => (
        <div key={g}>
          {g && <h4 style={{ margin: "6px 0" }}>{g}</h4>}
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 8 }}>
            {fields.filter((f) => (f.group ?? "") === g).map((f) => {
              const v = getPath(value, f.key);
              return (
                <label key={f.key} className="field" style={f.type === "list" || f.type === "dice" ? { gridColumn: "span 2" } : undefined}>
                  <span>{f.label}</span>
                  {f.type === "bool" ? <input type="checkbox" checked={!!v} onChange={(e) => set(f.key, e.target.checked)} />
                    : f.type === "select" ? <select value={String(v ?? f.options?.[0] ?? "")} onChange={(e) => set(f.key, e.target.value)}>{f.options?.map((o) => <option key={o} value={o}>{o || "none"}</option>)}</select>
                      : f.type === "number" ? <input type="number" value={v === undefined || v === null ? "" : String(v)} onChange={(e) => set(f.key, e.target.value === "" ? undefined : Number(e.target.value))} />
                        : f.type === "list" ? <input value={Array.isArray(v) ? v.join(", ") : String(v ?? "")} onChange={(e) => set(f.key, e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} placeholder="comma, separated" />
                          : <input className={f.type === "dice" ? "mono" : ""} value={String(v ?? "")} onChange={(e) => set(f.key, e.target.value)} />}
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Steps({ steps }: { steps: ResolutionStep[] }) {
  return (
    <div className="col" style={{ gap: 4 }}>
      {steps.map((s, i) => (
        <div key={i} className="row" style={{ gap: 6, alignItems: "flex-start" }}>
          <span className="muted small" style={{ minWidth: 70 }}>{s.label}</span>
          <div className="grow">
            {!!s.dice?.length && (
              <div className="row" style={{ gap: 3, marginBottom: 2 }}>
                {s.dice.slice(0, 60).map((d, j) => <span key={j} className={`die${s.crit?.[j] ? " crit" : s.pass?.[j] ? " pass" : s.pass ? " fail" : ""}`}>{d}</span>)}
                {s.dice.length > 60 && <span className="muted small">+{s.dice.length - 60} more</span>}
              </div>
            )}
            <div className="small">{s.text}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function RollView({ r }: { r: RollResult }) {
  return (
    <div className="row" style={{ gap: 4 }}>
      {r.terms.flatMap((t, ti) => t.dice.map((d, i) => (
        <span key={`${ti}/${i}`} title={t.notation} className={`die${d.dropped || d.rerolled ? " drop" : ""}${d.critSuccess ? " crit" : ""}${d.success ? " pass" : ""}${d.critFailure ? " fail" : ""}`}>{t.sides === "F" ? (d.value > 0 ? "+" : d.value < 0 ? "−" : "·") : d.value}</span>
      )))}
      <span className="total" style={{ marginLeft: 6 }}>{r.successes !== undefined ? `${r.successes} ✓` : r.total}</span>
      {Object.keys(r.byTag).filter(Boolean).length > 0 && <span className="muted small">{Object.entries(r.byTag).filter(([k]) => k).map(([k, v]) => `${v} ${k}`).join(", ")}</span>}
    </div>
  );
}

/** Sensible starting inputs for each resolver, so "try it" works right away. */
export function sampleInput(kind: ResolutionDef["kind"]): Record<string, unknown> {
  switch (kind) {
    case "d20-attack": return { attackBonus: 5, ac: 14, advantage: "normal", damage: "1d8+3[slashing]" };
    case "d20-check": return { modifier: 3, dc: 15, advantage: "normal" };
    case "d6-pool-attack": return { weapon: { attacks: "2", skill: 3, strength: 4, ap: -1, damage: "1", keywords: ["Rapid Fire 1"] }, context: { firingModels: 5, halfRange: true }, target: { toughness: 4, save: 3, wounds: 2, models: 5 } };
    case "quality-defense": return { weapon: { attacks: "2", quality: 4, ap: 1, keywords: [] }, target: { defense: 4, tough: 1, models: 5 } };
    case "band-check": return { modifier: 1 };
    case "d100-under": return { skill: 55, bonusDice: 0 };
  }
}

export function useResolution(def: ResolutionDef | undefined) {
  const [inputs, setInputs] = useState<Record<string, Record<string, unknown>>>({});
  const value = def ? inputs[def.key] ?? sampleInput(def.kind) : {};
  return [value, (v: Record<string, unknown>) => def && setInputs((x) => ({ ...x, [def.key]: v }))] as const;
}
