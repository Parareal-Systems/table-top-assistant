// Shown to everyone while the GPU changes hands between the table (Parley's
// storyteller and voices) and the forge (the asset engine). It reads out the
// world's own lore and tales, so the wait feels like part of the game.

import { useEffect, useMemo, useState } from "react";
import type { LoreEntry, World } from "@tta/engine";
import type { ResourceState } from "../lib/types.ts";

const GENERIC = [
  "The dice remember every roll. They simply choose not to mention it.",
  "Somewhere a cartographer is drawing a map of a place that does not exist yet.",
  "Every innkeeper has a story. Most of them are about you, after you leave.",
  "Old soldiers say the quietest part of a battle is the moment before the first shot.",
  "A chest that is too easy to open is rarely worth opening.",
  "The best maps leave room in the margins for monsters.",
  "Bards insist the forge sings. Smiths insist it is just the bellows.",
];

const MARK: Record<string, string> = { pending: "○", running: "◐", done: "●", failed: "✕", skipped: "–" };

export function LoadingScreen({ state, world, lore }: { state: ResourceState; world?: World | null; lore?: LoreEntry[] }) {
  const t = state.transition;
  const lines = useMemo(() => {
    const out: { text: string; src: string }[] = [];
    for (const tale of world?.tales ?? []) out.push({ text: tale, src: world?.name ?? "A tale" });
    for (const l of lore ?? []) {
      if (l.visibility !== "public" || !l.body) continue;
      const first = l.body.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ");
      if (first.length > 30) out.push({ text: first, src: l.title });
    }
    for (const g of GENERIC) out.push({ text: g, src: "Table wisdom" });
    return shuffle(out);
  }, [world?.id, world?.tales.length, lore?.length]);
  const [i, setI] = useState(0);
  const [fade, setFade] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const a = setInterval(() => { setFade(true); setTimeout(() => { setI((x) => x + 1); setFade(false); }, 600); }, 9000);
    const b = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(a); clearInterval(b); };
  }, []);
  if (!t) return null;
  const line = lines[i % Math.max(1, lines.length)];
  const elapsed = (now - t.startedAt) / 1000;
  const pct = Math.min(96, t.estimateSec > 0 ? (elapsed / t.estimateSec) * 100 : 50);
  const left = Math.max(0, Math.round(t.estimateSec - elapsed));
  const toForge = t.target === "forge";
  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <div className="loading-card">
        <div className="sigil">{toForge ? "⚒" : "🕯"}</div>
        <h2 style={{ margin: 0 }}>{toForge ? "The forge is being lit" : "The table is being set"}</h2>
        <div className="muted small">{t.reason}</div>
        <div className="tale" style={{ opacity: fade ? 0 : 1 }}>“{line?.text}”</div>
        <div className="tale-src">{line?.src}</div>
        <div className="progress"><div style={{ width: `${pct}%` }} /></div>
        <div className="muted small" style={{ marginTop: 6 }}>{left > 0 ? `About ${fmt(left)} left` : "Almost there…"} · {fmt(Math.round(elapsed))} so far</div>
        <div className="steps">
          {t.steps.map((s) => (
            <div key={s.key} className={`step ${s.state}`}>
              <span className="mark">{s.state === "running" ? <span className="spinner" /> : MARK[s.state]}</span>
              <div><div>{s.label}</div>{s.detail && <div className="detail">{s.detail}</div>}</div>
            </div>
          ))}
        </div>
        {state.error && <p style={{ color: "var(--danger)", marginTop: 16 }}>{state.error}</p>}
      </div>
    </div>
  );
}

function fmt(s: number): string { return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ""}`.trim() : `${s} s`; }

function shuffle<T>(a: T[]): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}
