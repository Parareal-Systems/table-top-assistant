import type { Ruleset } from "@tta/engine";
import { TopBar } from "../components/Chrome.tsx";
import { get } from "../lib/api.ts";
import { session } from "../lib/session.ts";
import { useLoad, useSignal } from "../lib/store.ts";
import { BUILTIN_RULESETS } from "@tta/engine";

export function Credits() {
  const s = useSignal(session);
  const installed = useLoad(() => (s.host ? get<{ id: string }[]>("/api/rulesets").then((l) => Promise.all(l.map((r) => get<Ruleset>(`/api/rulesets/${r.id}`)))) : Promise.resolve(BUILTIN_RULESETS)), [s.host]);
  return (
    <div className="app">
      <TopBar><span>/</span><b>Credits</b></TopBar>
      <main className="page">
        <div className="container" style={{ maxWidth: 820 }}>
          <h1>Credits and licences</h1>
          <p>Table Top Assistant is a non-commercial tool for friends playing together. It ships with its own mechanics, tables and text, plus open-licensed game rules where noted below.</p>
          <p>Its own code is under the MIT License. The licences of everything it comes with are in the <a href="https://github.com/Parareal-Systems/table-top-assistant/blob/main/THIRD_PARTY_NOTICES.md" target="_blank" rel="noreferrer">third-party notices</a>.</p>
          <h2>Rule sets</h2>
          {installed.data?.map((r) => (
            <div key={r.id} className="card" style={{ marginBottom: 10 }}>
              <h3>{r.name} <span className="muted small">v{r.version}</span></h3>
              {r.license && <div className="small"><b>Licence:</b> {r.license}</div>}
              {r.attribution && <p className="small" style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{r.attribution}</p>}
            </div>
          ))}
          <h2>Trademarks and other games</h2>
          <p className="small muted">“5E-compatible” describes compatibility with the fifth-edition System Reference Document only; this project is not affiliated with or endorsed by Wizards of the Coast. The Grimdark d6 Skirmish rules are an original, generic implementation of common d6 wargame mechanics (hit, wound, save) and contain no Games Workshop text, names or setting. They are not affiliated with or endorsed by Games Workshop. Rules from other publishers that are not openly licensed are not included; groups can write their own house rules in the rule set editor.</p>
          <h2>Software</h2>
          <ul className="small">
            <li><b>Parley</b> runs the storyteller and the NPC voices on your own machine.</li>
            <li><b>Game Asset Engine</b> (ComfyUI workflows) paints textures and portraits and builds meshes.</li>
            <li>React, Vite, three.js and the ws library, under their MIT licences.</li>
          </ul>
        </div>
      </main>
    </div>
  );
}
