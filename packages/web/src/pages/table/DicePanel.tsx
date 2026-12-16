// Dice are always rolled by the server, so nobody can fudge them.

import { useState } from "react";
import { checkDice } from "@tta/engine";
import { ResolutionForm, useResolution } from "../../components/Resolve.tsx";
import { Field, Seg } from "../../components/ui.tsx";
import type { Send, TableState } from "../../lib/table.ts";

const DICE = [4, 6, 8, 10, 12, 20, 100];

export function DicePanel({ s, send }: { s: TableState; send: Send }) {
  const rs = s.ruleset;
  const [count, setCount] = useState(1);
  const [mod, setMod] = useState(0);
  const [adv, setAdv] = useState<"normal" | "adv" | "dis">("normal");
  const [custom, setCustom] = useState("");
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState(false);
  const [resKey, setResKey] = useState(rs?.resolutions[0]?.key ?? "");
  const def = rs?.resolutions.find((r) => r.key === resKey);
  const [input, setInput] = useResolution(def);
  const roll = (notation: string, lbl?: string) => send({ t: "roll", notation, label: lbl || label || notation, visibility: secret ? "dm" : "all" });
  const m = mod ? (mod > 0 ? `+${mod}` : `${mod}`) : "";
  const d = (sides: number) => (sides === 20 && count === 1 && adv !== "normal" ? `2d20${adv === "adv" ? "kh1" : "kl1"}${m}` : `${count}d${sides}${m}`);
  const err = custom ? checkDice(custom) : null;
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="card col" style={{ gap: 10 }}>
        <div className="row nowrap">
          <label className="row small nowrap" style={{ gap: 4 }}>Dice <input type="number" min={1} max={100} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value)))} style={{ width: 60 }} /></label>
          <label className="row small nowrap" style={{ gap: 4 }}>Bonus <input type="number" value={mod} onChange={(e) => setMod(Number(e.target.value))} style={{ width: 64 }} /></label>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {DICE.map((x) => <button key={x} onClick={() => roll(d(x))} style={{ minWidth: 52 }}>d{x}</button>)}
        </div>
        <Seg value={adv} onChange={setAdv} options={[{ key: "normal", label: "Normal" }, { key: "adv", label: "Advantage" }, { key: "dis", label: "Disadvantage" }]} />
        <form className="row nowrap" onSubmit={(e) => { e.preventDefault(); if (custom && !err) roll(custom); }}>
          <input className="mono" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="4d6dl1, 3d6!, 8d6>=5, 4dF…" style={err ? { borderColor: "var(--danger)" } : undefined} title={err ?? ""} />
          <button type="submit" disabled={!custom || !!err}>Roll</button>
        </form>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="What is it for? (optional)" />
        <label className="check small"><input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Only the DM sees this roll</label>
      </div>

      {rs && Object.keys(rs.dice).length > 0 && (
        <div className="card col" style={{ gap: 8 }}>
          <h4 style={{ margin: 0 }}>{rs.name}</h4>
          <div className="row" style={{ gap: 6 }}>
            {Object.entries(rs.dice).filter(([, v]) => !v.includes("{")).map(([k, v]) => <button key={k} className="small" title={v} onClick={() => roll(v, k)}>{k}</button>)}
          </div>
        </div>
      )}

      {rs && rs.resolutions.length > 0 && def && (
        <div className="card col">
          <Field label="Resolve an action">
            <select value={resKey} onChange={(e) => setResKey(e.target.value)}>{rs.resolutions.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select>
          </Field>
          {def.description && <div className="muted small">{def.description}</div>}
          <ResolutionForm def={def} value={input} onChange={setInput} />
          <button className="primary" onClick={() => send({ t: "resolve", key: def.key, input, label: label || def.name, visibility: secret ? "dm" : "all" })}>Roll {def.name.toLowerCase()}</button>
        </div>
      )}
    </div>
  );
}
