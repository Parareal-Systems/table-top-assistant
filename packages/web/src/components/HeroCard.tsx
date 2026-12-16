// The character card: portrait, the numbers that matter, and what they're like.

import { buildSheet, type Character, type Ruleset, type Sheet } from "@tta/engine";
import { assetUrl } from "../lib/api.ts";
import { signed } from "../lib/play.ts";
import { Tip } from "./Tip.tsx";
import { initials } from "./ui.tsx";

export function HeroCard({ ch, rs, sheet, size = "full", onClick, active, footer }: { ch: Character; rs: Ruleset; sheet?: Sheet; size?: "full" | "small"; onClick?: () => void; active?: boolean; footer?: React.ReactNode }) {
  const s = sheet ?? buildSheet(rs, ch);
  const floor = rs.progression?.xp[s.level - 1] ?? 0;
  const share = s.nextXp ? Math.min(1, (s.xp - floor) / Math.max(1, s.nextXp - floor)) : 1;
  return (
    <div className={`hero-card ${size}${active ? " active" : ""}${onClick ? " tap" : ""}${ch.dead || s.hp <= 0 ? " down" : ""}`} style={{ "--hue": ch.color ?? "#8a7a5c" } as React.CSSProperties} onClick={onClick} role={onClick ? "button" : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={(e) => { if (onClick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onClick(); } }}>
      <div className="hc-name"><span className="hc-class" title={s.className}>{s.classIcon}</span><b className="ellipsis">{ch.name}</b></div>
      <div className="hc-art">
        {ch.sprite ? <img src={assetUrl(ch.sprite)} alt={ch.name} draggable={false} /> : <div className="hc-none">{initials(ch.name)}</div>}
        <Tip className="hc-hp" content={<><b>{s.hpName}</b><div>How much more you can take. At 0 you go down.{s.tempHp ? ` ${s.tempHp} temporary, lost first.` : ""}</div></>}>❤ <b>{s.hp}</b>/{s.maxHp}{s.tempHp ? <span style={{ color: "var(--info)" }}>+{s.tempHp}</span> : null}</Tip>
        <Tip className="hc-ac" content={<><b>{s.armour.name}</b><div>{s.armour.why}</div></>}>🛡 <b>{s.armour.value}</b></Tip>
      </div>
      <div className="hc-sub">{s.subtitle}</div>
      {size === "full" && (
        <div className="hc-stats">
          {s.abilities.length > 0
            ? s.abilities.map((a) => <Tip key={a.key} content={<><b>{a.name} {a.score}</b><div>{rs.style === "rpg" ? `Adds ${signed(a.mod)} to anything that uses it. Saving throws: ${signed(a.save)}${a.saveTrained ? " (trained)" : ""}.` : rs.stats.find((x) => x.key === a.key)?.help ?? "Added to your rolls."}</div></>}><span className="hc-stat"><i>{a.abbr}</i><b>{rs.style === "rpg" ? signed(a.mod) : signed(a.score)}</b></span></Tip>)
            : s.stats.slice(0, 6).map((a) => <Tip key={a.key} content={<><b>{a.name} {a.value}</b><div>{a.help}</div></>}><span className="hc-stat"><i>{a.name.slice(0, 5)}</i><b>{a.value}</b></span></Tip>)}
        </div>
      )}
      <Tip block content={s.nextXp ? <><b>{s.levelName} {s.level}</b><div>{s.xp} of {s.nextXp} {s.xpName} to {s.levelName.toLowerCase()} {s.level + 1}.</div></> : <b>{s.levelName} {s.level}, as high as this game goes</b>}>
        <div className="hc-xp"><span>{s.levelName} {s.level}</span><div><i style={{ width: `${share * 100}%` }} /></div></div>
      </Tip>
      {footer && <div className="hc-foot">{footer}</div>}
    </div>
  );
}
