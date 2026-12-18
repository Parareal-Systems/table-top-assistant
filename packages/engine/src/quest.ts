// Quest lines as graphs.
//
// Nodes are beats (a scene, a choice, a fight, a reward, an ending). Edges carry
// a flag condition, so a branch only opens when the story allows it
// ("has_key & !alarm"). Entering a node applies its effects: set or clear flags,
// reveal lore, roll loot, narrate a line.

import { test } from "./expr.ts";
import type { QuestEdge, QuestLine, QuestNode } from "./types.ts";

export function flagVars(flags: Iterable<string>): (name: string) => number {
  const set = new Set(flags);
  return (name) => {
    if (set.has(name)) return 1;
    if (name.endsWith(".*")) {
      const ns = name.slice(0, -1);
      for (const f of set) if (f.startsWith(ns)) return 1;
    }
    return 0;
  };
}

/** Whether a condition over story flags holds. A flag's name may have dashes in it. */
export const testFlags = (condition: string | undefined | null, flags: Iterable<string>): boolean => test(condition, flagVars(flags), true);

/** Edges out of the current nodes, with whether each can be taken now. */
export function availableEdges(q: QuestLine, flags: Iterable<string>): { edge: QuestEdge; open: boolean; error?: string }[] {
  const set = new Set(flags);
  const current = new Set(q.state.current);
  return q.edges
    .filter((e) => current.has(e.from))
    .map((edge) => {
      try {
        return { edge, open: testFlags(edge.condition, set) };
      } catch (err) {
        return { edge, open: false, error: (err as Error).message };
      }
    });
}

export interface AdvanceResult {
  quest: QuestLine;
  entered: QuestNode;
  flags: string[];
  revealLore: string[];
  lootTable?: string;
  narrate?: string;
  xp: number;
}

/** Follows an edge (or jumps to a node, for the DM), applying the node's effects. */
export function advance(q: QuestLine, to: string, flags: string[], opts: { from?: string; force?: boolean } = {}): AdvanceResult {
  const node = q.nodes.find((n) => n.id === to);
  if (!node) throw new Error(`no node "${to}"`);
  if (!opts.force) {
    const ok = availableEdges(q, flags).some((a) => a.open && a.edge.to === to && (!opts.from || a.edge.from === opts.from));
    if (!ok) throw new Error(`"${node.title}" can't be reached from here yet`);
  }
  const from = opts.from ?? q.edges.find((e) => e.to === to && q.state.current.includes(e.from))?.from;
  const current = q.state.current.filter((c) => c !== from);
  if (!current.includes(to)) current.push(to);
  const visited = q.state.visited.includes(to) ? q.state.visited : [...q.state.visited, to];
  const fx = node.onEnter ?? {};
  const set = new Set(flags);
  for (const f of fx.setFlags ?? []) set.add(f);
  for (const f of fx.clearFlags ?? []) set.delete(f);
  const status = node.type === "ending" ? "complete" : q.state.status === "draft" ? "active" : q.state.status;
  return {
    quest: { ...q, state: { current: node.type === "ending" ? [to] : current, visited, status }, updated: Date.now() },
    entered: node,
    flags: [...set],
    revealLore: fx.revealLore ?? [],
    lootTable: fx.lootTable,
    narrate: fx.narrate,
    xp: fx.xp ?? 0,
  };
}

/** Starts (or restarts) a quest at its start node. */
export function startQuest(q: QuestLine): QuestLine {
  const start = q.nodes.find((n) => n.type === "start") ?? q.nodes[0];
  return { ...q, state: { current: start ? [start.id] : [], visited: start ? [start.id] : [], status: "active" }, updated: Date.now() };
}

/** Structural problems: unreachable nodes, dangling edges, bad conditions. */
export function checkQuest(q: QuestLine): string[] {
  const problems: string[] = [];
  const ids = new Set(q.nodes.map((n) => n.id));
  const starts = q.nodes.filter((n) => n.type === "start");
  if (starts.length === 0) problems.push("no start node");
  if (starts.length > 1) problems.push("more than one start node");
  for (const e of q.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) problems.push(`edge "${e.label || e.id}" goes ${ids.has(e.from) ? `to "${e.to}"` : `from "${e.from}"`}, and there is no such scene`);
    try { testFlags(e.condition, []); } catch (err) { problems.push(`edge "${e.label || e.id}": ${(err as Error).message}`); }
  }
  const start = starts[0] ?? q.nodes[0];
  if (start) {
    const seen = new Set([start.id]);
    const stack = [start.id];
    while (stack.length) {
      const c = stack.pop()!;
      for (const e of q.edges) if (e.from === c && !seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
    }
    for (const n of q.nodes) if (!seen.has(n.id)) problems.push(`"${n.title}" can't be reached from the start`);
  }
  for (const n of q.nodes) {
    if (n.type !== "ending" && !q.edges.some((e) => e.from === n.id)) problems.push(`"${n.title}" is a dead end (make it an ending, or add a way on)`);
  }
  return problems;
}
