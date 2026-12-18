// Hover help. Wrap anything in <Tip>, and a card explains it on hover, on
// keyboard focus, or on a long press.

import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { InventoryItem, ItemDef, Ruleset, SheetAction } from "@tta/engine";

export function Tip({ content, children, className, style, block }: { content: ReactNode; children: ReactNode; className?: string; style?: CSSProperties; block?: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null), card = useRef<HTMLDivElement>(null), timer = useRef(0);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const show = useCallback((ms: number) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(true), ms); }, []);
  const hide = useCallback(() => { clearTimeout(timer.current); setOpen(false); setPos(null); }, []);
  useLayoutEffect(() => {
    if (!open || !anchor.current || !card.current) return;
    const a = anchor.current.getBoundingClientRect(), c = card.current.getBoundingClientRect(), pad = 8;
    const above = a.top - c.height - pad, below = a.bottom + pad;
    const top = above >= pad ? above : below + c.height < innerHeight - pad ? below : Math.max(pad, innerHeight - c.height - pad);
    setPos({ left: Math.max(pad, Math.min(innerWidth - c.width - pad, a.left + a.width / 2 - c.width / 2)), top });
  }, [open, content]);
  return (
    <span ref={anchor} className={`tip-anchor${block ? " block" : ""} ${className ?? ""}`} style={style}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") show(90); }} onPointerLeave={hide}
      onPointerDown={(e) => { if (e.pointerType === "mouse") hide(); else show(380); }} onFocus={(e) => { if (e.target.matches(":focus-visible")) show(0); }} onBlur={hide}>
      {children}
      {open && createPortal(<div ref={card} className="tip-card" role="tooltip" style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}>{content}</div>, document.body)}
    </span>
  );
}

const KIND: Record<string, string> = { armour: "Armour", shield: "Shield", worn: "Worn", offhand: "Held", weapon: "Weapon" };
const plain = (dice: string) => dice.replace(/\[([^\]]+)\]/g, " $1");

/** Everything worth knowing about an item, in plain words. */
export function ItemTip({ item, def, rs }: { item?: InventoryItem; def?: ItemDef; rs?: Ruleset | null }) {
  const d = def ?? rs?.items.find((i) => i.key === item?.key);
  const rarity = rs?.rarities.find((r) => r.key === (item?.rarity ?? d?.rarity));
  const w = d?.weapon, unit = rs?.grid.unit ?? "ft";
  const facts: string[] = [];
  if (w) {
    if (w.damage) facts.push(plain(w.damage));
    if (w.versatile) facts.push(`${plain(w.versatile)} in two hands`);
    if (w.harm) facts.push(`${w.harm} harm`);
    if (w.profile) facts.push(`${w.profile.attacks} attacks`, `strength ${w.profile.strength}`, `pierces ${Math.abs(w.profile.ap)}`, `${w.profile.damage} damage`, ...(w.profile.keywords ?? []));
    facts.push(w.kind === "ranged" ? `reaches ${w.range}${w.longRange ? ` (${w.longRange} at a penalty)` : ""} ${unit}` : `reach ${w.range} ${unit}`);
    if (w.thrown) facts.push(`can be thrown ${w.thrown[0]} ${unit}`);
    if (w.twoHanded) facts.push("two hands");
    if (w.light) facts.push("light");
  }
  if (d?.armour) facts.push(`base armour ${d.armour.base}${d.armour.dexMax === 0 ? "" : d.armour.dexMax ? ` + Dex (up to ${d.armour.dexMax})` : " + Dex"}`);
  for (const r of d?.resources ?? []) facts.push(`${r.name}: ${r.max}`);
  if (rs?.survival?.carry && d) facts.push(item?.equipped && !w ? "worn, so it takes no room" : `takes ${(d.bulk ?? 1) * (item?.qty ?? 1) || "no"} room`);
  for (const [k, n] of Object.entries(d?.supply ?? {})) if (rs?.survival) facts.push(`${n} ${rs.survival.supplies.find((x) => x.key === k)?.name.toLowerCase() ?? k}`);
  const kind = d?.tags?.includes("quest") ? "Quest item" : w ? (w.kind === "ranged" ? "Ranged weapon" : "Melee weapon") : d?.slot ? KIND[d.slot] ?? "Worn" : d?.tags?.includes("consumable") ? "Used up when used" : d?.use ? "Can be used" : "Thing";
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row nowrap" style={{ gap: 8 }}><span className="tip-icon">{d?.icon ?? "◆"}</span><div><b style={{ color: rarity?.color }}>{item?.name ?? d?.name}</b><div className="tiny muted">{[kind, rarity?.name, item?.value ?? d?.value].filter(Boolean).join(" · ")}</div></div></div>
      {facts.length > 0 && <div className="tip-facts">{facts.map((f) => <span key={f}>{f}</span>)}</div>}
      <div>{item?.description || d?.description || "Nobody has written anything about this yet."}</div>
      {d?.use && d.use.summary !== d.description && <div className="small"><b>Use:</b> {d.use.summary}</div>}
      {d?.use?.tip && <div className="small muted">{d.use.tip}</div>}
      {d?.attune && <div className="small muted">{item?.attuned ? "Attuned to you." : "Only works once you've attuned to it. You can attune to three things at a time."}</div>}
      {item?.equipped && <div className="tiny" style={{ color: "var(--good)" }}>In use right now</div>}
      {item?.note && <div className="small muted">{item.note}</div>}
    </div>
  );
}

export function ActionTip({ a, rs, reason }: { a: SheetAction; rs: Ruleset; reason?: string }) {
  const slot = rs.turn?.slots.find((x) => x.key === a.slot);
  const unit = rs.grid.unit;
  const facts = [a.numbers, a.range && a.source !== "weapon" ? `reaches ${a.range} ${unit}` : "", a.area ? `${a.area.radius} ${unit} ${a.area.cone ? "cone" : "around"}` : "", a.level ? `level ${a.level} spell` : a.level === 0 ? "cantrip, no limit" : ""].filter(Boolean);
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row nowrap" style={{ gap: 8 }}><span className="tip-icon">{a.icon ?? "◆"}</span><div><b>{a.name}</b><div className="tiny muted">{slot ? `Uses your ${slot.name.toLowerCase()}` : "Free: costs nothing"}</div></div></div>
      {facts.length > 0 && <div className="tip-facts">{facts.map((f) => <span key={f}>{f}</span>)}</div>}
      <div>{a.summary}</div>
      {a.tip && <div className="small muted">Good to know: {a.tip}</div>}
      {reason && <div className="small" style={{ color: "var(--danger)" }}>{reason}</div>}
    </div>
  );
}

/** A name with a hover card, for items mentioned in running text. */
export function ItemName({ item, def, rs, qty }: { item?: InventoryItem; def?: ItemDef; rs?: Ruleset | null; qty?: number }) {
  const d = def ?? rs?.items.find((i) => i.key === item?.key);
  const color = rs?.rarities.find((r) => r.key === (item?.rarity ?? d?.rarity))?.color;
  return <Tip content={<ItemTip item={item} def={d} rs={rs} />}><span className="item-name" style={{ color }} tabIndex={0}>{d?.icon ? `${d.icon} ` : ""}{qty && qty > 1 ? `${qty}× ` : ""}{item?.name ?? d?.name}</span></Tip>;
}
