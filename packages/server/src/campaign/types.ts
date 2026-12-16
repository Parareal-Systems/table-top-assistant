// What a campaign bundle holds. Everything refers to everything else by short
// keys; install.ts turns them into real documents.

import type { Character, Encounter, LoreEntry, MapDoc, NewCharacter, NodeCheck, Npc, QuestEffects, QuestNode, RecruitDef, Trigger } from "@tta/engine";

export interface CampaignNpc extends Pick<Npc, "name" | "role" | "ancestry" | "appearance" | "personality" | "voiceStyle" | "motivation" | "secrets" | "greeting" | "disposition">, Partial<Pick<Npc, "faction" | "location" | "casting" | "voice" | "fx" | "shop" | "topics" | "known">> {
  /** Also the key of their picture. */
  key: string;
  /** Lore keys they know beyond what everybody does. */
  knows?: string[];
  recruit?: RecruitDef;
}

export interface CampaignScene extends Pick<QuestNode, "type" | "title" | "text"> {
  id: string;
  dmNotes?: string;
  npcs?: string[];
  map?: string;
  arriveAt?: string;
  safe?: boolean;
  enter?: Omit<QuestEffects, "revealLore"> & { revealLore?: string[] };
  checks?: NodeCheck[];
  encounter?: Encounter;
  /** Where it sits on the story graph. Left out, it is laid out by itself. */
  x?: number;
  y?: number;
}

/** A location: a rectangle, or the space around a named place. */
export interface CampaignArea { name: string; x?: number; y?: number; w?: number; h?: number; around?: string; /** Cells on each side of the place. */ radius?: number }
/** Creatures (or one of the people) standing on a map before anybody gets there. */
export interface CampaignUnit { creature?: string; /** One of the people. */ npc?: string; at?: string; x?: number; y?: number; count?: number; name?: string; group?: string; side?: "foe" | "friend"; /** Attacks on sight within this many cells. */ watch?: number; hidden?: boolean }
export interface CampaignMap {
  key: string; name: string; kind: MapDoc["kind"]; seed: string; width: number; height: number; /** Left out: the rules' own, which is hexagons. */ grid?: MapDoc["grid"]; theme?: string; rename?: Record<string, string>;
  /** Extra chests and notes, next to a named place. */
  chests?: { at: string; name: string; loot: string; locked?: number; hidden?: boolean }[];
  areas?: CampaignArea[];
  units?: CampaignUnit[];
  /** A map drawn in the workshop: used as it is, instead of making one from the seed. */
  doc?: MapDoc;
}

export interface CampaignHero extends Omit<NewCharacter, "worldId"> {
  key: string;
  color: string;
  /** Extra gear on top of what the calling starts with. */
  items?: (string | { item: string; qty?: number })[];
  coins?: Record<string, number>;
  /** A character played before, brought in from a party file. */
  document?: Character;
}

export interface CampaignData {
  /** Also the key of its art set. */
  key: string;
  title: string;
  tagline: string;
  blurb: string;
  /** "Fantasy", "Grim far future" */
  genre: string;
  rulesetId: string;
  length: string;
  tone: string;
  seed: string;
  tales: string[];
  maps: CampaignMap[];
  lore: { key: string; title: string; category: LoreEntry["category"]; keys: string[]; body: string; secret?: boolean; knownBy?: string[] }[];
  npcs: CampaignNpc[];
  /** Ready-made heroes. `key` is their picture. */
  heroes: CampaignHero[];
  quest: { title: string; summary: string; nodes: CampaignScene[]; /** from, to, what the players do, when. */ edges: [string, string, string, string?][] };
  /** "When this is true, do that." They name maps, people, lore and scenes by key. */
  triggers?: (Omit<Trigger, "on" | "when" | "do"> & Partial<Pick<Trigger, "on" | "when" | "do">>)[];
}

export interface CampaignArt {
  key: string;
  artDirection: string;
  /** For the ground textures, when the palette above would tint everything. */
  ground?: string;
  cover: string;
  /** Characters and creatures: each becomes a transparent sprite and a round token. */
  figures: { key: string; kind: "person" | "creature"; subject: string }[];
  /** Terrain key -> what to paint. */
  textures: Record<string, string>;
}
