// Talking to someone: their figure steps up over the map, with what they say,
// what you can ask, and how things stand between you.

import { useEffect, useRef, useState } from "react";
import { sellPrice, type Character, shortName } from "@tta/engine";
import { ItemName, ItemTip, Tip } from "../../../components/Tip.tsx";
import { initials } from "../../../components/ui.tsx";
import { assetUrl } from "../../../lib/api.ts";
import { controls, inParty, myHero } from "../../../lib/play.ts";
import type { Send, TableState } from "../../../lib/table.ts";
import { hushed } from "../../../lib/session.ts";
import type { NpcView } from "../../../lib/types.ts";

const STAGE: Record<string, { text: string; help: string }> = {
  stranger: { text: "Keeps you at arm's length", help: "Ask about them, and listen. People open up to those who take an interest." },
  warming: { text: "Warming to you", help: "They're starting to trust you. Keep talking: something is on their mind." },
  opening: { text: "Nearly ready to tell you something", help: "Ask what's troubling them." },
  needs: { text: "Has told you what they need", help: "Help them with it, and they may come along." },
  willing: { text: "Ready to join you", help: "Ask them along whenever you like." },
  joined: { text: "Travels with you", help: "They fight at your side." },
};

export function Dialogue({ s, send, npc }: { s: TableState; send: Send; npc: NpcView }) {
  const [text, setText] = useState("");
  const [view, setView] = useState<"talk" | "shop">("talk");
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const hero = myHero(s);
  const live = s.live && s.live.npcId === npc.id && !s.live.done ? s.live : null;
  const thinking = s.thinking?.npcId === npc.id && !live;
  const lines = s.log.filter((e) => e.data?.npcId === npc.id && (e.type === "npc" || e.type === "chat"));
  const last = [...lines].reverse().find((e) => e.type === "npc");
  const said = [...lines].reverse().find((e) => e.type === "chat");
  const afterMine = !!said && !!last && s.log.indexOf(said) > s.log.indexOf(last);
  const resting = hushed(s.resources);
  const canSteer = s.you?.role === "dm" || !!s.room?.lead;
  const speech = live ? live.chunks.join(" ") : thinking || afterMine ? "" : last?.text ?? "";
  useEffect(() => { setText(""); setView("talk"); setMore(false); }, [npc.id]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [speech]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && canSteer) send({ t: "npc.close", npcId: npc.id }); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [npc.id, canSteer]);
  const say = (t: string) => { if (t.trim()) send({ t: "npc.say", npcId: npc.id, text: t.trim() }); setText(""); };
  const asks = npc.ask ?? [], fresh = asks.filter((a) => !a.done), old = asks.filter((a) => a.done);
  const st = npc.stand, stage = st && STAGE[st.stage];

  return (
    <div className="dialogue" role="dialog" aria-label={`Talking to ${npc.name}`}>
      <div className="dl-shade" />
      {hero?.sprite && <img className={`dl-hero${speech && !thinking ? " quiet" : ""}`} src={assetUrl(hero.sprite)} alt="" draggable={false} />}
      {npc.sprite ? <img key={npc.id} className={`dl-figure${thinking ? " quiet" : ""}`} src={assetUrl(npc.sprite)} alt={npc.name} draggable={false} />
        : npc.portrait ? <img key={npc.id} className="dl-portrait" src={assetUrl(npc.portrait)} alt={npc.name} /> : <div key={npc.id} className="dl-none">{initials(npc.name)}</div>}
      <div className="dl-box">
        <div className="dl-head">
          <div className="grow"><span className="dl-name">{npc.name}</span><span className="muted small"> {npc.role}</span></div>
          {st && stage && (
            <Tip content={<><b>{stage.text}</b><div>{stage.help}</div></>}>
              <span className={`dl-stand ${st.stage}`}>{st.stage !== "joined" && st.stage !== "willing" && st.stage !== "needs" ? <span className="hearts">{Array.from({ length: st.trustNeeded }, (_, i) => <i key={i} className={i < st.trust ? "on" : ""} />)}</span> : null}{stage.text}</span>
            </Tip>
          )}
          {!!npc.shop?.length && <button className={`small${view === "shop" ? " active" : ""}`} onClick={() => setView(view === "shop" ? "talk" : "shop")}>🛒 Trade</button>}
          {(live || thinking) && <button className="small ghost" onClick={() => send({ t: "npc.interrupt" })} title="Cut in">Interrupt</button>}
          {canSteer && <button className="small" onClick={() => send({ t: "npc.close", npcId: npc.id })} title="Esc">Goodbye</button>}
        </div>
        {view === "shop" ? <Shop s={s} npc={npc} send={send} /> : (
          <>
            {(thinking || afterMine) && said && <div className="dl-mine">You: {said.text.replace(/^\(to [^)]*\)\s*/, "")}</div>}
            <div className="dl-speech" ref={box} aria-live="polite">{speech || (thinking || afterMine ? <span className="pulse">…</span> : <span className="muted">{npc.appearance}</span>)}</div>
            {st?.need && st.stage !== "joined" && (
              <div className="dl-need">
                <div className="grow"><b>What {shortName(npc.name)} needs.</b> {st.need}{st.task && st.stage === "needs" ? <div className="small muted">{st.task}</div> : null}</div>
                {st.stage === "needs" && st.give && <Tip content={st.canGive ? "You have what it takes." : st.task ?? "Not yet."}><button className="primary small" disabled={!st.canGive} onClick={() => send({ t: "recruit.give", npcId: npc.id })}>{st.give}</button></Tip>}
                {st.stage === "willing" && <button className="primary" onClick={() => send({ t: "recruit.join", npcId: npc.id })}>Ask {shortName(npc.name)} to join you</button>}
              </div>
            )}
            {resting && <div className="small" style={{ color: "var(--warn)" }}>Nobody can talk freely while the forge burns, so answers come from a few set lines.</div>}
            {asks.length > 0 && (
              <div className="dl-asks">
                {[...fresh, ...(more ? old : [])].map((a) => <button key={a.key} className={`${a.reveals ? "reveal" : ""}${a.done ? " done" : ""}`} disabled={thinking || !!live} onClick={() => send({ t: "npc.ask", npcId: npc.id, key: a.key })}>{a.ask}</button>)}
                {old.length > 0 && !more && <button className="ghost small" onClick={() => setMore(true)}>Ask something again ({old.length})</button>}
              </div>
            )}
            <form className="dl-form" onSubmit={(e) => { e.preventDefault(); say(text); }}>
              <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={`Say anything to ${shortName(npc.name)}…`} aria-label="Say something" maxLength={1500} />
              <button className="primary" type="submit" disabled={!text.trim()}>Say</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

function Shop({ s, npc, send }: { s: TableState; npc: NpcView; send: Send }) {
  const rs = s.ruleset!;
  const mine = inParty(s).filter((c) => controls(s, c));
  const [who, setWho] = useState(myHero(s)?.id ?? mine[0]?.id ?? "");
  const ch: Character | undefined = mine.find((c) => c.id === who) ?? mine[0];
  if (!ch) return <div className="muted">Pick a hero first, and come back with a purse.</div>;
  const total = Object.entries(ch.coins).reduce((a, [k, v]) => a + v * (rs.currency.find((c) => c.key === k)?.value ?? 1), 0);
  const sellable = ch.inventory.map((it) => ({ it, worth: sellPrice(rs, it) })).filter((x) => x.worth && !x.it.equipped);
  return (
    <div className="shop">
      <div className="row small">{mine.length > 1 && mine.map((c) => <button key={c.id} className={`small${c.id === ch.id ? " active" : ""}`} onClick={() => setWho(c.id)}>{c.name}</button>)}<span className="grow" /><span>Purse: <Coins ch={ch} s={s} /></span></div>
      <div className="shop-cols">
        <div><h4>For sale</h4>{npc.shop!.map((x) => {
          const def = rs.items.find((i) => i.key === x.item), price = x.price * (rs.currency.find((c) => c.key === x.currency)?.value ?? 1);
          return <div key={x.item} className="shop-row"><Tip block className="grow" content={<ItemTip def={def} rs={rs} />}><span className="item-name" tabIndex={0}>{def?.icon} {def?.name ?? x.item}</span></Tip><span className="muted small">{x.price} {x.currency}</span><button className="small" disabled={price > total} title={price > total ? "Not enough coin" : ""} onClick={() => send({ t: "shop.buy", charId: ch.id, npcId: npc.id, item: x.item })}>Buy</button></div>;
        })}</div>
        <div><h4>Your things</h4>{sellable.map(({ it, worth }) => <div key={it.id} className="shop-row"><span className="grow"><ItemName item={it} rs={rs} qty={it.qty} /></span><span className="muted small">{worth!.amount} {worth!.currency}</span><button className="small" onClick={() => send({ t: "shop.sell", charId: ch.id, npcId: npc.id, itemId: it.id })}>Sell</button></div>)}{!sellable.length && <div className="muted small">Nothing they'd pay for. Things you're wearing don't show here.</div>}</div>
      </div>
    </div>
  );
}

export function Coins({ ch, s }: { ch: Character; s: TableState }) {
  const list = (s.ruleset?.currency ?? []).filter((c) => (ch.coins[c.key] ?? 0) > 0);
  return <b>{list.length ? list.map((c) => `${ch.coins[c.key]} ${c.key}`).join(", ") : "empty"}</b>;
}
