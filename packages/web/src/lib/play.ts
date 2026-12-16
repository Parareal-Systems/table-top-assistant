// What the player's own turn looks like from here. The server has the last
// word on every move; this only works out what to offer and what to explain.

import { buildSheet, checkAction, clearLine, isDown, moveField, speedOf, type Character, type Fighter, type MapDoc, type Ruleset, type Sheet, type SheetAction, type TurnState } from "@tta/engine";
import type { TableState } from "./table.ts";

export const inParty = (s: TableState): Character[] => s.party.filter((c) => c.inParty);

/** May this browser act for the character? Mirrors the server's rule. */
export function controls(s: TableState, ch: Character): boolean {
  if (!s.you || s.you.role === "spectator") return false;
  if (s.you.role === "dm" || s.room?.mode === "solo-player") return true;
  if (ch.playedBy === s.you.id) return true;
  const owner = s.room?.members.find((m) => m.id === ch.playedBy);
  return ch.kind === "companion" && (!owner || !owner.online);
}

/** The character this player thinks of as theirs. */
export function myHero(s: TableState): Character | undefined {
  const p = inParty(s);
  return p.find((c) => c.kind === "pc" && c.playedBy === s.you?.id) ?? (s.room?.mode === "solo-player" ? p.find((c) => c.kind === "pc") : undefined);
}

export function fighters(s: TableState): Fighter[] {
  const rs = s.ruleset;
  if (!s.map || !rs) return [];
  return s.map.tokens.filter((t) => t.charId || (t.monster && !t.idle)).map((t) => {
    const ch = t.charId ? s.party.find((c) => c.id === t.charId) : undefined;
    return {
      id: t.id, name: t.name, side: ch || t.side === "friend" ? "party" : "foe", x: t.x, y: t.y, size: t.size, grid: s.map!.grid, hp: t.hp ?? 0, maxHp: t.maxHp ?? 0, tempHp: ch?.tempHp ?? 0,
      effects: t.effects ?? [], conditions: t.conditions ?? [], reacted: !!t.reacted, ch, monster: t.monster ? rs.bestiary?.find((b) => b.key === t.monster) : undefined,
    } as Fighter;
  });
}

export interface Turn { turn: TurnState; ch: Character; sheet: Sheet; me: Fighter; all: Fighter[]; /** A foe has a clear view of you. */ seen: boolean }

/** The turn being played now, when it's a character's. */
export function currentTurn(s: TableState): Turn | null {
  const turn = s.room?.fight?.turn, rs = s.ruleset;
  if (!turn?.charId || !rs || !s.map) return null;
  const all = fighters(s), me = all.find((f) => f.ch?.id === turn.charId);
  if (!me?.ch) return null;
  return { turn, ch: me.ch, sheet: buildSheet(rs, me.ch), me, all, seen: all.some((f) => f.side === "foe" && !isDown(f) && clearLine(s.map!, f, me)) };
}

export function verdict(rs: Ruleset, t: Turn, a: SheetAction): { ok: boolean; reason: string } {
  const v = checkAction(rs, t.me, a, t.turn, t.sheet, { foes: t.all.filter((f) => f.side === "foe" && !isDown(f)), seen: t.seen });
  return { ok: v.ok, reason: v.reason ?? "" };
}

/** Cells in reach this turn. */
export function reach(rs: Ruleset, map: MapDoc, t: Turn): Set<number> {
  if (isDown(t.me) || speedOf(rs, t.me) <= 0) return new Set();
  const at = (p: { x: number; y: number }) => p.y * map.width + p.x;
  const stand = t.me.conditions.includes("prone") ? Math.floor(t.turn.moveMax / 2) : 0;
  const budget = Math.floor((t.turn.move - stand) / rs.grid.cellDistance);
  if (budget <= 0) return new Set();
  const others = t.all.filter((f) => f.id !== t.me.id && !isDown(f));
  const field = moveField(map, t.me, budget, new Set(others.filter((f) => f.side === "foe").map(at)));
  const out = new Set(field.cost.keys());
  out.delete(at(t.me));
  for (const f of others) out.delete(at(f));
  return out;
}

export const signed = (n: number) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);

/** The chance a check comes off, in percent, or null where that isn't a plain roll against a number. */
export function checkChance(rs: Ruleset, mod: number, dc: number): number | null {
  const def = rs.resolutions.find((r) => r.key === rs.turn?.resolution.check);
  if (!def) return null;
  if (def.kind === "band-check") { // two dice; a partial success still counts
    let n = 0;
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b + mod >= 7) n++;
    return Math.round((n / 36) * 100);
  }
  if (rs.style === "wargame") {
    let n = 0;
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b + mod >= dc) n++;
    return Math.round((n / 36) * 100);
  }
  return Math.max(5, Math.min(95, (21 + mod - dc) * 5));
}
