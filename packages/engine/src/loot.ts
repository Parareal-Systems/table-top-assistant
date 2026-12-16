// Weighted, nested loot tables.
//
// A chest stores a loot table key and a seed. Opening it rolls with a generator
// made from that seed, so the same chest always holds the same thing (the DM can
// prepare a dungeon and know what is in it), and a DM re-roll just changes the
// seed.

import { roll } from "./dice.ts";
import { createRng, type Rng } from "./rng.ts";
import type { LootLine, LootResult, LootTable, Ruleset } from "./types.ts";

const MAX_DEPTH = 6;

export function rollLoot(rs: Pick<Ruleset, "lootTables" | "items">, tableKey: string, seed: string, opts: { bonusRolls?: number } = {}): LootResult {
  const rng = createRng(`loot/${seed}`);
  const result: LootResult = { lines: [], coins: {}, seed, log: [] };
  rollTable(rs, tableKey, rng, result, 0, opts.bonusRolls ?? 0);
  // merge identical lines
  const merged = new Map<string, LootLine>();
  for (const l of result.lines) {
    const k = `${l.name}|${l.rarity ?? ""}`;
    const m = merged.get(k);
    if (m) m.qty += l.qty;
    else merged.set(k, { ...l });
  }
  result.lines = [...merged.values()];
  return result;
}

function rollTable(rs: Pick<Ruleset, "lootTables" | "items">, key: string, rng: Rng, out: LootResult, depth: number, bonus = 0): void {
  const table = rs.lootTables.find((t) => t.key === key);
  if (!table) { out.log.push(`no table "${key}"`); return; }
  if (depth > MAX_DEPTH) { out.log.push(`stopped at "${key}": tables nest too deep`); return; }
  const times = Math.max(0, roll(table.rolls || "1", { rng }).total + bonus);
  const used = new Set<number>();
  out.log.push(`${table.name}: ${times} roll${times === 1 ? "" : "s"}`);
  for (let i = 0; i < times; i++) {
    const pool = table.entries.map((e, idx) => ({ e, idx })).filter(({ idx }) => !(table.unique && used.has(idx)));
    if (!pool.length) break;
    const { e, idx } = rng.weighted(pool, ({ e }) => e.weight);
    used.add(idx);
    if (e.coins) {
      for (const [cur, dice] of Object.entries(e.coins)) {
        const v = Math.max(0, roll(dice, { rng }).total);
        out.coins[cur] = (out.coins[cur] ?? 0) + v;
        out.log.push(`  ${v} ${cur}`);
      }
    }
    if (e.table) {
      out.log.push(`  → ${e.table}`);
      rollTable(rs, e.table, rng, out, depth + 1);
    }
    if (e.item) {
      const qty = e.qty ? Math.max(1, roll(e.qty, { rng }).total) : 1;
      const item = rs.items.find((it) => it.key === e.item || it.name.toLowerCase() === e.item!.toLowerCase());
      out.lines.push({ name: item?.name ?? e.item, qty, rarity: e.rarity ?? item?.rarity, table: table.key, note: e.note, item });
      out.log.push(`  ${qty}× ${item?.name ?? e.item}`);
    }
  }
}

/** Every table that a table can reach, to warn about loops and missing keys. */
export function checkLootTables(tables: LootTable[]): string[] {
  const problems: string[] = [];
  const keys = new Set(tables.map((t) => t.key));
  for (const t of tables) {
    if (!t.entries.length) problems.push(`"${t.key}" has no entries`);
    for (const e of t.entries) {
      if (e.table && !keys.has(e.table)) problems.push(`"${t.key}" points at missing table "${e.table}"`);
      if (!e.table && !e.item && !e.coins) problems.push(`"${t.key}" has an entry with nothing in it`);
      if (!(e.weight > 0)) problems.push(`"${t.key}" has an entry with weight ${e.weight}`);
    }
  }
  const visiting = new Set<string>();
  const visit = (k: string, path: string[]) => {
    if (visiting.has(k)) { problems.push(`loop: ${[...path, k].join(" → ")}`); return; }
    visiting.add(k);
    for (const e of tables.find((t) => t.key === k)?.entries ?? []) if (e.table) visit(e.table, [...path, k]);
    visiting.delete(k);
  };
  for (const t of tables) visit(t.key, []);
  return [...new Set(problems)];
}

/** Chance of each entry on one roll of a table, for the editor. */
export function entryOdds(table: LootTable): number[] {
  const total = table.entries.reduce((a, e) => a + Math.max(0, e.weight), 0) || 1;
  return table.entries.map((e) => Math.max(0, e.weight) / total);
}
