// The play table: one shared map (each player sees only what their tokens
// have seen), the log, dice, NPC conversations and the DM's tools.

import { useCallback, useEffect, useMemo, useState } from "react";
import { clock, buildSheet, type Character, type Chest, type MapObject, type Token, shortName } from "@tta/engine";
import { LoadingScreen } from "../components/LoadingScreen.tsx";
import { ModeChip, SoundToggle, TopBar } from "../components/Chrome.tsx";
import { ConnectChip } from "../components/Connections.tsx";
import { Avatar, Field, Modal, Tabs } from "../components/ui.tsx";
import { MapCanvas, type Tool } from "../map/MapCanvas.tsx";
import { assetUrl, get } from "../lib/api.ts";
import { audio } from "../lib/audio.ts";
import { backend } from "../lib/backend.ts";
import { controls, currentTurn, inParty, myHero, reach, verdict } from "../lib/play.ts";
import { gear, quiets, rests, session } from "../lib/session.ts";
import { go, routeQuery, toast, useSignal } from "../lib/store.ts";
import { TableClient, type Send, type TableState } from "../lib/table.ts";
import { LootView } from "./world/RulesTab.tsx";
import { LogPanel } from "./table/LogPanel.tsx";
import { DicePanel } from "./table/DicePanel.tsx";
import { NpcPanel } from "./table/NpcPanel.tsx";
import { PartyPanel } from "./table/PartyPanel.tsx";
import { StoryPanel } from "./table/StoryPanel.tsx";
import { DmPanel } from "./table/DmPanel.tsx";
import { Dialogue } from "./table/play/Dialogue.tsx";
import { HeroPick } from "./table/play/HeroPick.tsx";
import { Lobby, invite, waitingFor } from "./table/play/Lobby.tsx";
import { Studio } from "./table/play/Studio.tsx";
import { LevelUp } from "./table/play/LevelUp.tsx";
import { CampPanel } from "./table/play/Camp.tsx";
import { Scene } from "./table/play/Scene.tsx";
import { SheetPanel } from "./table/play/SheetPanel.tsx";
import { aimMarks, aimShape, FightBar, needsTarget, ReactionPrompt, States, targetOk, TurnHud, type Aim } from "./table/play/TurnHud.tsx";

export function TablePage({ code }: { code: string }) {
  const room = code.toUpperCase();
  const [joined, setJoined] = useState<{ name: string; pin?: string; spectator?: boolean } | null>(() => {
    const dmFromLink = routeQuery().get("dm");
    if (dmFromLink) { localStorage.setItem(`tta.dmKey.${room}`, dmFromLink); history.replaceState(null, "", `#/t/${room}`); }
    const name = localStorage.getItem("tta.name");
    if (routeQuery().has("seat")) { history.replaceState(null, "", `#/t/${room}`); return { name: name || "Adventurer" }; }
    return localStorage.getItem(`tta.dmKey.${room}`) || localStorage.getItem(`tta.member.${room}`) ? { name: name || (localStorage.getItem(`tta.dmKey.${room}`) ? "Game master" : "Adventurer") } : null;
  });
  if (!joined) return <JoinForm room={room} onJoin={setJoined} />;
  return <Connected room={room} join={joined} onLeave={() => { setJoined(null); go("/"); }} />;
}

function JoinForm({ room, onJoin }: { room: string; onJoin: (j: { name: string; pin?: string; spectator?: boolean }) => void }) {
  const [info, setInfo] = useState<{ name: string; mode: string; world: { name: string; tagline: string } | null; needsPin: boolean; players: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(localStorage.getItem("tta.name") ?? "");
  const [pin, setPin] = useState("");
  const [spectator, setSpectator] = useState(false);
  useEffect(() => { get<typeof info>(`/api/rooms/${room}`).then(setInfo, (e) => setError((e as Error).message)); }, [room]);
  return (
    <div className="app">
      <TopBar><span>/</span><b className="mono">{room}</b></TopBar>
      <main className="page" style={{ display: "grid", placeItems: "center" }}>
        <form className="card col" style={{ width: "min(440px, 92vw)" }} onSubmit={(e) => { e.preventDefault(); if (!spectator) localStorage.setItem("tta.name", name.trim()); onJoin({ name: spectator ? "Table screen" : name.trim(), pin: pin || undefined, spectator }); }}>
          {error ? <><h2>No table here</h2><p className="muted">{error}. Check the code with your DM.</p><a className="btn" href="#/">Back</a></> : !info ? <span className="spinner" /> : (
            <>
              <div className="muted small">Joining table <span className="mono">{room}</span></div>
              <h2 style={{ margin: 0 }}>{info.world?.name ?? info.name}</h2>
              {info.world?.tagline && <div className="muted">{info.world.tagline}</div>}
              {info.players.length > 0 && <div className="small">At the table: {info.players.join(", ")}</div>}
              {!spectator && <Field label="Your name"><input autoFocus required value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="What should we call you?" /></Field>}
              {info.needsPin && <Field label="Table PIN"><input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" required /></Field>}
              <label className="check small"><input type="checkbox" checked={spectator} onChange={(e) => setSpectator(e.target.checked)} /> This is the shared table screen (shows the map, plays the voices, no controls)</label>
              <button className="primary" type="submit">Take a seat</button>
            </>
          )}
        </form>
      </main>
    </div>
  );
}

type Side = "log" | "hero" | "dice" | "npcs" | "party" | "story" | "camp" | "dm";

function Connected({ room, join, onLeave }: { room: string; join: { name: string; pin?: string; spectator?: boolean }; onLeave: () => void }) {
  const client = useMemo(() => new TableClient({ room, name: join.name, pin: join.pin, spectator: join.spectator, dmKey: localStorage.getItem(`tta.dmKey.${room}`) ?? undefined }), [room]);
  useEffect(() => () => client.close(), [client]);
  const s = useSignal(client.state), { host: isHost, only } = useSignal(session);
  const [side, setSide] = useState<Side>("log");
  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<{ kind: "token" | "object"; id: string } | null>(null);
  const [talkTo, setTalkTo] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [aim, setAimState] = useState<Aim | null>(null);
  const [level, setLevel] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const setAim = useCallback((a: Aim | null) => setAimState(a), []);

  useEffect(() => { if (s.room?.activeNpcId) setTalkTo(s.room.activeNpcId); }, [s.room?.activeNpcId]);
  const t = useMemo(() => currentTurn(s), [s.room?.fight, s.ruleset, s.map, s.party]);
  const mineNow = !!t && controls(s, t.ch);
  // an action picked for one turn means nothing in the next
  useEffect(() => { setAimState(null); if (mineNow) setWho(t!.ch.id); }, [t?.turn.tokenId, t?.turn.round, mineNow]);
  const steps = useMemo(() => (t && mineNow && s.ruleset && s.map && !t.turn.deathSave && !aim ? reach(s.ruleset, s.map, t) : null), [t, mineNow, aim]);

  if (s.status === "refused") return (
    <div className="app"><TopBar /><main className="page" style={{ display: "grid", placeItems: "center" }}>
      <div className="card col" style={{ width: 420 }}><h2>Couldn't join</h2><p>{s.problem}</p><div className="row"><button onClick={onLeave}>Back</button><button onClick={() => { localStorage.removeItem(`tta.member.${room}`); location.reload(); }}>Try again</button></div></div>
    </main></div>
  );
  if (!s.you || !s.room) return <div className="app"><TopBar /><div style={{ padding: 40 }}><span className="spinner" /> Connecting to the table…</div></div>;

  const dm = s.you.role === "dm";
  const spectator = s.you.role === "spectator";
  const solo = s.room.mode === "solo-player";
  const send = client.send.bind(client);
  const map = s.map;
  const hero = myHero(s), playable = !!s.ruleset?.classes?.length;
  const lead = !!s.room.lead;
  const myToken = map?.tokens.find((t) => (hero ? t.charId === hero.id : t.owner === s.you!.id && !t.charId));
  const fight = s.room.fight ?? null;
  const talking = !fight && s.room.activeNpcId ? s.npcs.find((n) => n.id === s.room!.activeNpcId) : undefined;
  const draft = playable && !dm && !spectator ? s.party.find((c) => c.draft && c.playedBy === s.you!.id) : undefined;
  const picking = playable && !dm && !spectator && !hero && !draft && !looking;
  const waiting = playable && !dm && !!s.room.lobby && !solo && !draft && !picking;
  const backstage = !!draft || picking || waiting;
  const openTalk = (id: string) => { if (dm || lead) send({ t: "npc.open", npcId: id }); else toast("The DM opens conversations at this table"); };
  const act = (targets: string[], point?: { x: number; y: number }) => { if (aim && t) { send({ t: "pc.act", charId: t.ch.id, action: aim.action.key, targets, point, slotLevel: aim.slotLevel }); setAim(null); } };
  const onMap = (x: Parameters<NonNullable<React.ComponentProps<typeof MapCanvas>["onSelect"]>>[0], cell: { x: number; y: number }) => {
    if (t && mineNow && aim) {
      if (aim.action.target === "point") { act([], cell); return; }
      const f = x?.kind === "token" ? t.all.find((k) => k.id === x.token.id) : t.all.find((k) => k.x === cell.x && k.y === cell.y);
      if (!f) return;
      const v = targetOk(s, t, aim.action, f);
      if (!v.ok) { toast(v.reason ?? "Not that one"); return; }
      const max = aim.action.targets ?? 1;
      if (max <= 1) act([f.id]); else setAim({ ...aim, picked: aim.picked.includes(f.id) ? aim.picked.filter((k) => k !== f.id) : [...aim.picked, f.id].slice(-max) });
      return;
    }
    const i = map ? cell.y * map.width + cell.x : -1;
    if (t && mineNow && (!x || x.kind === "object") && steps?.has(i)) { send({ t: "pc.move", charId: t.ch.id, x: cell.x, y: cell.y }); setSel(null); return; }
    if (x?.kind === "token" && x.token.npcId && !x.token.charId && !fight && !dm && !spectator) { openTalk(x.token.npcId); return; }
    if (!x) {
      setSel(null);
      // out of a fight, a click on open ground is a stroll
      if (!fight && !dm && !spectator && hero && myToken && map && cell.x >= 0 && cell.y >= 0 && cell.x < map.width && cell.y < map.height && map.cells[i]) send({ t: "pc.move", charId: hero.id, x: cell.x, y: cell.y });
      return;
    }
    setSel({ kind: x.kind, id: x.kind === "token" ? x.token.id : x.object.id });
  };
  const turn = s.room.initiative.entries[s.room.initiative.turn];
  const portraits = Object.fromEntries(s.npcs.filter((n) => n.portrait).map((n) => [n.id, assetUrl(n.portrait)]));
  const selToken = sel?.kind === "token" ? map?.tokens.find((t) => t.id === sel.id) : undefined;
  const selObj = sel?.kind === "object" ? map?.objects.find((o) => o.id === sel.id) : undefined;
  const unit = s.ruleset ? (map?.kind === "battlefield" ? { per: 1, unit: "in" } : { per: s.ruleset.grid.cellDistance, unit: s.ruleset.grid.unit }) : undefined;

  const levelling = level ? s.party.find((c) => c.id === level) : undefined;
  const tabs: { key: Side; label: string }[] = [
    { key: "log", label: dm ? "Log" : "Story" }, ...(playable ? [{ key: "hero" as Side, label: "Hero" }] : []), { key: "npcs", label: "People" }, { key: "party", label: "Party" }, ...(s.ruleset?.survival ? [{ key: "camp" as Side, label: "Camp" }] : []), { key: "story", label: dm ? "Quests" : "Lore" }, { key: "dice", label: "Dice" },
    ...(dm ? [{ key: "dm" as Side, label: "DM" }] : []),
  ];

  return (
    <div className="app">
      <TopBar right={<>
        {s.status !== "open" && <span className="badge warn"><span className="spinner" style={{ width: 10, height: 10 }} /> reconnecting</span>}
        <ModeChip state={s.resources} canSwitch={dm} onSwitch={(mode) => send({ t: "resources.mode", mode })} />
        {isHost && !spectator && <ConnectChip state={s.resources} />}
        {(dm || lead) && !spectator && !backend().here && <button className="small" onClick={() => setSaving(true)} title="Writes the whole campaign as it stands to a file next to its package" aria-label="Save">💾<span className="word"> Save</span></button>}
        {gear(s.resources).voices && <SoundToggle />}
        {isHost && only !== "play" && s.world && <a className="btn small" href={`#/w/${s.world.testOf ?? s.world.id}`} title="Open this world in the workshop" aria-label="Build">🔧<span className="word"> Build</span></a>}
        <button className="small ghost" onClick={onLeave}>Leave</button>
      </>}>
        <span>/</span><b>{s.world?.name}</b>{!backend().here && <button className="badge accent mono invite" title="Friends join with this code. Click to copy a link." onClick={() => invite(s)}>{s.room.id}</button>}
        <span className="muted small ellipsis">{dm ? "You are the DM" : spectator ? "Table screen" : hero ? `You are ${hero.name}` : solo ? "Solo adventure" : s.you.name}</span>
      </TopBar>
      <div className={`table-view${dm ? " dm" : ""}`} style={{ flex: 1, minHeight: 0, gridTemplateColumns: spectator ? "1fr" : undefined }}>
        <div className="board">
          {map ? (
            <MapCanvas
              map={map} world={s.world} dm={dm} me={s.you.id} tool={tool} brush={{ code: 1, size: 2 }} selected={sel?.id ?? null}
              turnTokenId={turn?.tokenId ?? null} portraits={portraits} measureUnit={unit}
              canMove={(k) => !spectator && !aim && (dm || (k.charId ? (fight ? !!t && mineNow && t.me.id === k.id : k.charId === hero?.id) : k.owner === s.you!.id))}
              reach={steps} marks={t && mineNow && aim && aim.action.target !== "point" ? aimMarks(s, t, aim) : null} aim={t && mineNow && aim && s.ruleset && (aim.action.target === "point" || aim.action.area) ? aimShape(s.ruleset, t, aim.action) : null}
              fx={s.fx} follow={fight ? turn?.tokenId ?? null : myToken?.id ?? null}
              onSelect={onMap}
              onActivate={(o) => { if (o.type === "door") send({ t: "door.toggle", id: o.id }); if (o.type === "chest") send({ t: "chest.open", id: o.id }); }}
              onMoveToken={(id, x, y) => send({ t: "map.token.move", id, x, y })}
              onFog={(cells, reveal) => send({ t: "map.fog", cells, reveal })}
              onPlace={(x, y) => {
                if (dm) send({ t: "map.token", token: { name: "Foe", x, y, color: "#b0413e", kind: "monster", size: 1, hp: 10, maxHp: 10 } });
                else send({ t: "map.token", token: { name: s.you!.name, x, y, color: s.you!.color, kind: "pc", size: 1 } });
                setTool("select");
              }}
            />
          ) : (
            <div style={{ display: "grid", placeItems: "center", height: "100%" }} className="muted">{dm ? "Put a map on the table from the DM tab." : "The DM hasn't laid out a map yet."}</div>
          )}
          {map && !spectator && (
            <div className="board-tools">
              <div className="group">
                <button className={tool === "select" ? "active" : ""} onClick={() => setTool("select")} title="Select and move">✋</button>
                <button className={tool === "measure" ? "active" : ""} onClick={() => setTool("measure")} title="Measure">📏</button>
                {(dm || (!myToken && !playable)) && <button className={tool === "place" ? "active" : ""} onClick={() => setTool("place")} title={dm ? "Place a foe" : "Place your character"}>＋</button>}
              </div>
              {dm && map.fog.enabled && (
                <div className="group">
                  <button className={tool === "fog-reveal" ? "active" : ""} onClick={() => setTool("fog-reveal")} title="Reveal an area">☀</button>
                  <button className={tool === "fog-hide" ? "active" : ""} onClick={() => setTool("fog-hide")} title="Hide an area">☁</button>
                </div>
              )}
            </div>
          )}
          {map && !dm && !spectator && !playable && !myToken && tool !== "place" && (
            <div className="board-hud floating small" style={{ top: 12 }}>Your character isn't on the map. <button className="small primary" onClick={() => setTool("place")}>Place them</button></div>
          )}
          {tool === "place" && <div className="board-hud floating small" style={{ top: 12 }}>Click a space to place {dm ? "a foe" : "your character"}. <button className="small" onClick={() => setTool("select")}>Cancel</button></div>}
          {s.resources?.mode === "forge" && !s.resources.transition && quiets(s.resources, true) && (
            <div className="forge-banner floating small row nowrap">⚒ The forge is burning. {rests(s.resources, true)} until it's done. {dm && <button className="small" onClick={() => send({ t: "resources.mode", mode: "table" })}>Back to the table</button>}</div>
          )}
          {dm && s.room.lobby && playable && <div className="forge-banner floating small row nowrap">{inParty(s).length ? `Ready: ${inParty(s).map((c) => c.name).join(", ")}.` : "The players are choosing their heroes."}{waitingFor(s).length ? ` Waiting for ${waitingFor(s).join(", ")}.` : ""} <button className="small primary" onClick={() => send({ t: "lobby.begin" })}>Begin the story</button></div>}
          {!backstage && !!s.room.clocks?.length && <div className="clocks" style={fight ? { top: 64 } : undefined}>{s.room.clocks.map((c) => <div key={c.label} className={`clock floating${c.left <= 30 ? " soon" : ""}`}>{c.label} {clock(c.left)}</div>)}</div>}
          {fight && <FightBar s={s} />}
          {!dm && !backstage && !talking && <PartyStrip s={s} onPick={(id) => { setWho(id); setSide("hero"); }} />}
          {!talking && <SpeechBubble s={s} raised={!!t} />}
          {t && !spectator && <TurnHud s={s} t={t} send={send} aim={aim} setAim={setAim} />}
          {fight && !t && <div className="turn-hud waiting floating"><span className="pulse">●</span> {turn ? `${turn.name} is acting…` : "The fight is starting…"}</div>}
          {!spectator && <ReactionPrompt s={s} send={send} />}
          {talking && <Dialogue s={s} send={send} npc={talking} />}
          {selToken && !spectator && !aim && !talking && <TokenCard t={selToken} raised={!!t}
            attacks={t && mineNow && s.ruleset && selToken.monster ? t.sheet.actions.filter((a) => a.target === "foe" && needsTarget(a) && (a.targets ?? 1) === 1 && verdict(s.ruleset!, t, a).ok).map((a) => { const f = t.all.find((k) => k.id === selToken.id); const v = f ? targetOk(s, t, a, f) : { ok: false }; return { key: a.key, name: `${a.icon ?? ""} ${a.name}`, why: v.ok ? "" : v.reason ?? "", go: () => { send({ t: "pc.act", charId: t.ch.id, action: a.key, targets: [selToken.id] }); } }; }) : []} s={s} dm={dm} send={send} onClose={() => setSel(null)} />}
          {selObj && !spectator && !talking && <ObjectCard o={selObj} s={s} dm={dm} send={send} onClose={() => setSel(null)} />}
        </div>
        {!spectator && (
          <aside className="sidebar">
            <Tabs compact tabs={tabs} value={side} onChange={setSide} />
            <div className="sidebar-body" style={side === "log" ? { padding: 0, display: "flex", flexDirection: "column" } : undefined}>
              {side === "log" && <LogPanel s={s} send={send} solo={lead && !dm} dm={dm} top={!dm && (hero || !playable) ? <Scene s={s} send={send} onTalk={openTalk} onCamp={() => setSide("camp")} /> : null} />}
              {side === "hero" && s.ruleset && <SheetPanel s={s} send={send} who={who} setWho={setWho} onLevel={(c) => setLevel(c.id)} />}
              {side === "dice" && <DicePanel s={s} send={send} />}
              {side === "npcs" && (dm ? <NpcPanel s={s} send={send} dm={dm} solo={solo} talkTo={talkTo} setTalkTo={setTalkTo} /> : <People s={s} onTalk={openTalk} fight={!!fight} />)}
              {side === "party" && <PartyPanel s={s} send={send} dm={dm} />}
              {side === "camp" && <CampPanel s={s} send={send} dm={dm} />}
              {side === "story" && <StoryPanel s={s} send={send} dm={dm} solo={solo} />}
              {side === "dm" && dm && <DmPanel s={s} send={send} />}
            </div>
          </aside>
        )}
      </div>
      {picking && s.ruleset && s.room && <HeroPick s={s} send={send} onSkip={() => setLooking(true)} />}
      {levelling && s.ruleset && <LevelUp key={levelling.id} ch={levelling} rs={s.ruleset} send={send} onClose={() => setLevel(null)} />}
      {draft && s.ruleset && <Studio key={draft.id} s={s} send={send} ch={draft} />}
      {waiting && s.ruleset && <Lobby s={s} send={send} />}
      {saving && <SaveGame s={s} send={send} onClose={() => setSaving(false)} />}
      {s.resources?.transition && !(backstage && s.resources.transition.target === "forge") && <LoadingScreen state={s.resources} world={s.world} lore={s.lore} />}
      <AudioUnlock />
    </div>
  );
}

/** Names a save. The world, party, maps, story and any fight all go in it. */
function SaveGame({ s, send, onClose }: { s: TableState; send: Send; onClose: () => void }) {
  const q = s.quests.find((x) => x.state.status === "active"), here = q?.nodes.find((n) => q.state.current.includes(n.id))?.title ?? "";
  const [label, setLabel] = useState(here);
  return (
    <Modal title="Save the campaign" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={() => { send({ t: "game.save", label }); onClose(); }}>Save</button></>}>
      <form className="col" onSubmit={(e) => { e.preventDefault(); send({ t: "game.save", label }); onClose(); }}>
        <Field label="Name this save"><input autoFocus value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder="Before the bell tower" /></Field>
        <p className="small muted">Everything is kept: the story, the party and their bags, the maps, and a fight in the middle. It's one file next to the campaign's package. Pick it up again from the start page, on this machine or wherever you take the two files.</p>
      </form>
    </Modal>
  );
}

function AudioUnlock() {
  const a = useSignal(audio.state);
  if (!a.blocked) return null;
  return <div className="toasts" style={{ left: 16, right: "auto" }}><div className="toast">🔈 Click anywhere to hear the voices.</div></div>;
}

/** The party at a glance: who's hurt, and who has a level waiting. */
function PartyStrip({ s, onPick }: { s: TableState; onPick: (id: string) => void }) {
  const rs = s.ruleset, list = inParty(s);
  if (!rs || !list.length) return null;
  return (
    <div className="party-strip">
      {list.map((c) => <PartyMember key={c.id} c={c} s={s} onPick={onPick} />)}
    </div>
  );
}
function PartyMember({ c, s, onPick }: { c: Character; s: TableState; onPick: (id: string) => void }) {
  const sheet = useMemo(() => buildSheet(s.ruleset!, c), [s.ruleset, c]);
  return (
    <button onClick={() => onPick(c.id)} title={`${c.name}: open their sheet`} className={sheet.hp <= 0 ? "down" : ""}>
      <Avatar name={c.name} src={c.token ? assetUrl(c.token) : undefined} size={44} />
      <span><b>{shortName(c.name)}</b><span className="ps-hp"><i style={{ width: `${(sheet.hp / Math.max(1, sheet.maxHp)) * 100}%` }} /></span><small>{sheet.hp}/{sheet.maxHp}</small></span>
      {sheet.canLevel && <em title="A new level is ready">✦</em>}
    </button>
  );
}

function People({ s, onTalk, fight }: { s: TableState; onTalk: (id: string) => void; fight: boolean }) {
  const list = [...s.npcs].sort((a, b) => Number(!!b.here) - Number(!!a.here) || a.name.localeCompare(b.name));
  const story = s.quests.some((q) => q.state.status === "active");
  return (
    <div className="col" style={{ gap: 6 }}>
      {!list.length && <div className="muted small">You haven't met anyone yet.</div>}
      {list.map((n) => {
        const away = story && !n.here;
        return (
          <button key={n.id} className="person" disabled={fight || away} onClick={() => onTalk(n.id)} title={away ? "Not here right now" : `Talk to ${n.name}`}>
            <Avatar name={n.name} src={n.token ? assetUrl(n.token) : n.portrait ? assetUrl(n.portrait) : undefined} size={48} />
            <span className="grow"><b>{n.name}</b><small>{n.role}{away ? " · not here right now" : ""}</small>{n.stand?.need && <small style={{ color: "var(--accent-2)" }}>{n.stand.stage === "joined" ? "Travels with you" : n.stand.need}</small>}</span>
          </button>
        );
      })}
    </div>
  );
}

function SpeechBubble({ s, raised }: { s: TableState; raised?: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const live = s.live;
  const npc = live ? s.npcs.find((n) => n.id === live.npcId) : undefined;
  if (s.thinking && (!live || live.done)) {
    const who = s.thinking.npcId === "dm" ? "The game master" : s.npcs.find((n) => n.id === s.thinking!.npcId)?.name ?? s.thinking.speaker ?? "Someone";
    return <div className={`board-foot floating small pulse${raised ? " raised" : ""}`}>{who} is thinking…</div>;
  }
  const speaker = live?.speaker || npc?.name || "";
  // once a conversation is over its last line goes with it; the log keeps it
  if (!live || (live.done && now - live.at > (speaker === "Narrator" ? 25_000 : 5000)) || (live.done && npc && speaker !== "Narrator" && s.room?.activeNpcId !== npc.id)) return null;
  return (
    <div className={`board-foot floating row nowrap${raised ? " raised" : ""}`} style={{ maxWidth: "min(720px, 90%)", alignItems: "flex-start", gap: 12 }}>
      {speaker !== "Narrator" && <Avatar name={speaker} src={npc?.token ? assetUrl(npc.token) : npc?.portrait ? assetUrl(npc.portrait) : undefined} size={44} />}
      <div>
        <div style={{ fontWeight: 600, color: speaker === "Narrator" ? "var(--accent-2)" : "var(--teal)" }}>{speaker}</div>
        <div style={{ fontFamily: speaker === "Narrator" ? "var(--serif)" : undefined, fontStyle: speaker === "Narrator" ? "italic" : undefined }}>{live.chunks.join(" ")}{!live.done && <span className="pulse"> …</span>}</div>
      </div>
    </div>
  );
}


function TokenCard({ t, s, dm, send, onClose, attacks = [], raised }: { t: Token; s: TableState; dm: boolean; send: Send; onClose: () => void; attacks?: { key: string; name: string; why: string; go: () => void }[]; raised?: boolean }) {
  const [amt, setAmt] = useState("");
  const mine = dm || (!t.charId && t.owner === s.you?.id);
  const foe = t.monster ? s.ruleset?.bestiary?.find((b) => b.key === t.monster) : undefined;
  const conds = s.ruleset?.conditions ?? [];
  return (
    <div className={`floating col side-card${raised ? " raised" : ""}`} style={{ width: 300 }}>
      <div className="row nowrap"><span className="swatch" style={{ background: t.color, borderRadius: "50%" }} /><b className="grow ellipsis">{t.name}</b><button className="small ghost" onClick={onClose}>✕</button></div>
      {foe && <div className="small muted">{foe.summary}</div>}
      {typeof t.hp === "number" && <div className="small">{s.ruleset?.progression?.hpName ?? "HP"} <b>{t.hp}</b>{t.maxHp ? ` / ${t.maxHp}` : ""}</div>}
      {foe?.traits?.map((x) => <div key={x.key} className="small"><b>{x.name}.</b> {x.summary}</div>)}
      {!mine && <States s={s} id={t.id} />}
      {attacks.map((a) => <button key={a.key} className="small" disabled={!!a.why} title={a.why} style={{ justifyContent: "flex-start" }} onClick={() => { a.go(); onClose(); }}>{a.name}{a.why ? <span className="muted tiny ellipsis"> {a.why}</span> : null}</button>)}
      {mine && (
        <>
          <div className="row nowrap">
            <input type="number" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="Amount" style={{ width: 90 }} />
            <button className="small danger" disabled={!amt} onClick={() => { send({ t: "token.hp", id: t.id, amount: Number(amt) }); setAmt(""); }}>Damage</button>
            <button className="small" disabled={!amt} onClick={() => { send({ t: "token.hp", id: t.id, amount: -Number(amt) }); setAmt(""); }}>Heal</button>
          </div>
          {conds.length > 0 && (
            <select value="" onChange={(e) => e.target.value && send({ t: "token.conditions", id: t.id, conditions: [...(t.conditions ?? []), e.target.value] })}>
              <option value="">Add a condition…</option>
              {conds.filter((c) => !(t.conditions ?? []).includes(c.key)).map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
            </select>
          )}
        </>
      )}
      {!!t.conditions?.length && (
        <div className="row" style={{ gap: 4 }}>
          {t.conditions.map((c) => {
            const def = conds.find((x) => x.key === c);
            return <span key={c} className="chip" title={def?.summary}>{def?.name ?? c}{mine && <button onClick={() => send({ t: "token.conditions", id: t.id, conditions: t.conditions!.filter((x) => x !== c) })}>✕</button>}</span>;
          })}
        </div>
      )}
      {dm && (
        <div className="row">
          <button className="small" onClick={() => send({ t: "map.token", token: { ...t, hidden: !t.hidden } })}>{t.hidden ? "Show to players" : "Hide from players"}</button>
          <button className="small" onClick={() => { const n = prompt("Name", t.name); if (n) send({ t: "map.token", token: { ...t, name: n } }); }}>Rename</button>
          <button className="small danger" onClick={() => { send({ t: "map.token.remove", id: t.id }); onClose(); }}>Remove</button>
        </div>
      )}
      {!dm && mine && <button className="small ghost" onClick={() => { send({ t: "map.token.remove", id: t.id }); onClose(); }}>Take my token off the map</button>}
    </div>
  );
}

function ObjectCard({ o, s, dm, send, onClose }: { o: MapObject; s: TableState; dm: boolean; send: Send; onClose: () => void }) {
  const [mod, setMod] = useState("0");
  const c = o.props as unknown as Chest & { open?: boolean; text?: string; direction?: string; number?: number };
  return (
    <div className="floating col side-card" style={{ width: 320 }}>
      <div className="row nowrap"><b className="grow ellipsis">{o.name ?? o.type}</b>{o.hidden && <span className="badge bad">hidden</span>}<button className="small ghost" onClick={onClose}>✕</button></div>
      {o.type === "chest" && (
        <>
          <div className="small muted">{c.opened ? "Opened." : c.locked ? `Locked${c.lockDc ? `, DC ${c.lockDc}` : ""}.` : "Closed."}{dm && c.trapped ? " Trapped!" : ""}{dm ? ` Table: ${c.lootTable}` : ""}</div>
          {c.opened && c.contents && <LootView loot={c.contents} rs={s.ruleset ?? undefined} />}
          {!c.opened && (
            <div className="row nowrap">
              {c.locked && !dm && s.ruleset?.classes?.length ? <button className="small primary" onClick={() => send({ t: "chest.unlock", id: o.id })}>🎲 Pick the lock</button> : c.locked && !dm ? <>
                <input type="number" value={mod} onChange={(e) => setMod(e.target.value)} style={{ width: 70 }} title="Your bonus to pick locks" />
                <button className="small" onClick={() => send({ t: "chest.unlock", id: o.id, modifier: Number(mod) })}>Pick the lock</button>
              </> : <button className="small primary" onClick={() => send({ t: "chest.open", id: o.id })}>Open it</button>}
            </div>
          )}
          {dm && <div className="row"><button className="small" onClick={() => send({ t: "chest.reroll", id: o.id })}>New contents</button><button className="small" onClick={() => send({ t: "chest.reset", id: o.id })}>Close and refill</button><button className="small" onClick={() => send({ t: "map.object", object: { ...o, props: { ...o.props, locked: !c.locked } } })}>{c.locked ? "Unlock" : "Lock"}</button></div>}
          {!dm && !c.opened && <div className="muted tiny">Stand next to it first. What's inside goes into your bag.</div>}
        </>
      )}
      {o.type === "door" && (
        <div className="row">
          <button className="small primary" onClick={() => send({ t: "door.toggle", id: o.id })}>{c.open ? "Close the door" : "Open the door"}</button>
          {dm && <button className="small" onClick={() => send({ t: "map.object", object: { ...o, props: { ...o.props, locked: !c.locked } } })}>{c.locked ? "Unlock" : "Lock"}</button>}
          {dm && <button className="small" onClick={() => send({ t: "map.object", object: { ...o, hidden: !o.hidden } })}>{o.hidden ? "Reveal" : "Make secret"}</button>}
        </div>
      )}
      {o.type === "note" && <p className="small" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{c.text || "The writing is too faded to read."}</p>}
      {o.type === "stairs" && <div className="small muted">Stairs leading {c.direction ?? "on"}.</div>}
      {o.type === "objective" && <div className="small muted">Objective {c.number}. Control range {String(o.props.radius ?? 3)}".</div>}
      {o.type === "trap" && dm && <div className="small muted">Spot DC {String(o.props.dc)} · {String(o.props.damage)}</div>}
      {dm && o.type !== "chest" && o.type !== "door" && <button className="small" onClick={() => send({ t: "map.object", object: { ...o, hidden: !o.hidden } })}>{o.hidden ? "Show to players" : "Hide from players"}</button>}
    </div>
  );
}
