// Shapes the server sends that are not engine documents.

import type { LootResult, Npc, QuestLine, QuestNode, ResolutionStep, RollResult, TurnState } from "@tta/engine";

export interface Member { id: string; name: string; role: "dm" | "player" | "spectator"; color: string; online: boolean; lastSeen: number }

export interface LogEntry {
  id: string;
  at: number;
  type: "roll" | "resolution" | "chat" | "loot" | "npc" | "narration" | "system" | "quest" | "dm";
  by: string;
  text: string;
  data?: {
    result?: RollResult; color?: string; npcId?: string; kind?: string; steps?: ResolutionStep[]; outcome?: Record<string, unknown>;
    options?: string[]; roll?: { what: string; dc?: number } | null; questId?: string; nodeId?: string;
    tone?: "good" | "bad"; levelUp?: boolean; need?: boolean;
  } & Partial<LootResult>;
  private?: boolean;
  audio?: { url: string; duration: number }[];
}

export interface InitEntry { id: string; name: string; value: number; tokenId?: string }

/** An NPC as the server shows them to this client: what can be asked now, and
 *  how things stand. The hidden need is only here once it has been found out. */
export interface NpcView extends Npc {
  ask?: { key: string; ask: string; done: boolean; reveals: boolean }[];
  stand?: { stage: "stranger" | "warming" | "opening" | "needs" | "willing" | "joined"; trust: number; trustNeeded: number; need?: string; task?: string; give?: string; canGive?: boolean };
  /** In the scene the party is in. */
  here?: boolean;
}
export type SceneCheck = NonNullable<QuestNode["checks"]>[number] & { tried?: string[] };
export interface QuestView extends QuestLine { options?: { from: string; to: string; label: string }[] }
export interface ReactPrompt { id: string; charId: string; text: string; options: { key: string; name: string; summary: string }[]; until: number }
export interface Fx { id: number; tokenId: string; amount: number; at: number }

export interface RoomView {
  id: string;
  name: string;
  mode: "party" | "solo-dm" | "solo-player";
  worldId: string;
  mapId?: string;
  members: Member[];
  initiative: { entries: InitEntry[]; turn: number; round: number };
  scene: string;
  activeNpcId?: string | null;
  vision: number;
  fight?: { title: string; turn: TurnState | null } | null;
  /** Countdowns the players can see. */
  clocks?: { label: string; left: number }[];
  /** Fights that were lost or run from, and can be faced again from here. */
  retry?: { id: string; title: string }[];
  /** This client moves the story along: the DM, or the players without one. */
  lead?: boolean;
  /** People are still getting their heroes ready; the story hasn't begun. */
  lobby?: boolean;
  /** Somewhere the party can take a long rest. */
  safe?: boolean;
  pin?: string;
  dmKey?: string;
}

export type StepState = "pending" | "running" | "done" | "failed" | "skipped";
export interface Step { key: string; label: string; state: StepState; detail?: string; progress?: number | null }
export interface ParleyModel {
  current: string | null; status: string; progress: number | null; error?: string | null; selected?: string | null;
  items?: { id: string; status: string; size_gb?: number | null; hosted?: boolean; provider?: string }[];
}
export interface ParleyStatus {
  up: boolean; error?: string;
  model: ParleyModel | null;
  hold: { held: boolean; by: string | null; reason: string | null } | null;
  voice: { up: boolean; held?: boolean; breeze?: boolean };
}
export interface ResourceState {
  mode: "table" | "forge";
  transition: null | { target: "table" | "forge"; reason: string; steps: Step[]; startedAt: number; estimateSec: number };
  error: string | null;
  services: { parley: (ParleyStatus & { ready: boolean; drafts: boolean }) | null; ollama?: { up: boolean; error?: string; model: string; items: { id: string; size_gb: number | null; hosted: boolean }[]; ready: boolean; shares: boolean } | null; forge: { up: boolean; mock: boolean; ready: boolean; busy?: number; problem?: string | null } | null };
  /** Which of Parley's two gave up the GPU to the forge, and which would have to. */
  resting: { llm: boolean; voice: boolean };
  shares: { llm: boolean; voice: boolean };
  timings: Record<string, number>;
  checkedAt: number;
}

export interface Job {
  id: string; worldId: string; kind: "texture" | "portrait" | "creature" | "prop" | "mesh" | "cover"; title: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  input: { subject?: string; terrainKey?: string; npcId?: string; imageAssetId?: string; faces?: number };
  result?: { assetId?: string; note?: string }; error?: string; log: string[]; created: number; started?: number; finished?: number; updated: number;
}

export interface AssetDoc {
  id: string; worldId: string; kind: "texture" | "portrait" | "mesh" | "image" | "audio" | "upload"; file: string; mime: string;
  title: string; prompt?: string; source: string; tags: string[]; ref?: string; updated: number;
}

export interface MapSummary { id: string; name: string; kind: string; width?: number; height?: number; seed?: string; updated?: number }

export interface RoomListing { id: string; name: string; worldId: string; mode: RoomView["mode"]; dmKey: string; pin: string; members: Member[]; updated: number }
