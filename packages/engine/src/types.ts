// Shared document types. Everything here is plain JSON so it can be stored,
// exported, edited by hand and imported again.

import type { RollResult } from "./dice.ts";

export type Id = string;

// ------------------------------------------------------------------ rule sets

export interface AbilityDef { key: string; name: string; abbr?: string; /** formula of `score` */ modifier?: string }
export interface StatDef {
  key: string;
  name: string;
  type: "number" | "text" | "dice" | "list" | "bool";
  default?: unknown;
  /** formula over the other stats, makes the stat read-only */
  formula?: string;
  group?: string;
  help?: string;
}
export interface SkillDef { key: string; name: string; ability?: string; summary?: string }
export interface DamageTypeDef { key: string; name: string; color?: string }
export interface ConditionDef {
  key: string; name: string; summary: string; color?: string;
  /** What it does for as long as it lasts: added to every roll that isn't an attack, to rolls of one skill, and to how far they move. */
  mods?: { check?: number; skills?: Record<string, number>; speed?: number };
  /** It goes on hurting, every day or on every journey. With a roll, only if that fails. */
  harm?: { every: "day" | "journey"; damage: string; skill?: string; dc?: number };
  /** A night somewhere safe ends it. Otherwise it takes something that cures it. */
  rest?: boolean;
}
export interface CurrencyDef { key: string; name: string; /** value in the smallest unit */ value: number }
export interface RarityDef { key: string; name: string; color: string; weight?: number }

export interface ResolutionDef {
  key: string;
  name: string;
  kind: "d20-attack" | "d20-check" | "d6-pool-attack" | "quality-defense" | "band-check" | "d100-under";
  description?: string;
  /** Tunable numbers, read by the resolver of that kind. */
  params: Record<string, unknown>;
}

export interface LootEntry {
  weight: number;
  /** An item name, or an item key from the rule set's items. */
  item?: string;
  /** Roll on another table instead. */
  table?: string;
  /** Quantity, as dice notation. */
  qty?: string;
  /** Coins, as currency key -> dice notation. */
  coins?: Record<string, string>;
  rarity?: string;
  note?: string;
}
export interface LootTable {
  key: string;
  name: string;
  /** How many times to roll on the table, as dice notation. */
  rolls: string;
  entries: LootEntry[];
  /** Never give the same entry twice in one opening. */
  unique?: boolean;
}
export type EquipSlot = "weapon" | "offhand" | "armour" | "shield" | "worn";

/** How a weapon works. Each kind of game reads its own fields. */
export interface WeaponDef {
  kind: "melee" | "ranged";
  /** Normal range in the rule set's units (melee: reach). */
  range: number;
  longRange?: number;
  /** Also throwable: normal and long range. */
  thrown?: [number, number];
  /** d20 games: damage dice with type, e.g. "1d8[slashing]". */
  damage?: string;
  /** Damage when held in two hands. */
  versatile?: string;
  /** Ability behind it; "finesse" uses the better of two. */
  ability?: string;
  light?: boolean;
  twoHanded?: boolean;
  mastery?: "vex" | "sap" | "slow" | "graze" | "topple" | "push" | "nick";
  /** d6 wargames: the weapon profile. */
  profile?: { attacks: string | number; skill?: "BS" | "WS"; strength: number; ap: number; damage: string | number; keywords?: string[] };
  /** Story games: harm dealt, and the stat rolled. */
  harm?: number;
}

export interface ItemDef {
  key: string;
  name: string;
  rarity?: string;
  value?: string;
  /** Shown when you hover over the item, so every item has one. */
  description?: string;
  damage?: string;
  tags?: string[];
  /** One character or emoji, drawn on the item's tile. */
  icon?: string;
  slot?: EquipSlot;
  weapon?: WeaponDef;
  armour?: { base: number; dexMax?: number; strength?: number; noisy?: boolean };
  /** Bonuses while equipped (see ModKey in character.ts). */
  mods?: Record<string, number | string>;
  /** Needs attuning: only three such items can be worn at once. */
  attune?: boolean;
  /** What using it does. Items tagged "consumable" are used up by it. */
  use?: ActionDef;
  /** Charges, for wands and the like. */
  resources?: ResourceDef[];
  /** Where packs fill up (SurvivalDef.carry): the room one takes. Left out: 1. What's worn takes none. */
  bulk?: number;
  /** What it's worth in the camp's stores, and what it feeds on the road: { food: 1 }. */
  supply?: Record<string, number>;
}

// ------------------------------------------------------------------ actions

/** A lasting effect on someone in a fight. */
export interface StatusDef {
  key: string;
  name: string;
  summary: string;
  ends: "turn-start" | "turn-end" | "source-turn-start" | "source-turn-end" | "next-attack" | "next-attacked" | "fight" | "long-rest";
  concentration?: boolean;
  bad?: boolean;
  /** Gone at the end of this turn even if it wasn't used. */
  thisTurn?: boolean;
  mods?: StatusMods;
}
export interface StatusMods {
  ac?: number;
  /** Sets base armour, e.g. "13 + dex_mod". */
  acBase?: string;
  /** Extra die on attack rolls / saving throws. */
  attackDie?: string;
  saveDie?: string;
  checkDie?: string;
  /** This creature's own attacks. */
  attack?: "advantage" | "disadvantage";
  /** Only against the creature that this names (a token id), when set. */
  against?: string;
  /** Attacks made against this creature. */
  attacked?: "advantage" | "disadvantage";
  speed?: number;
  /** Multiplies damage taken. */
  damageTaken?: number;
  noActions?: boolean;
  noReactions?: boolean;
  /** Wargames: cover, and hit roll changes. */
  cover?: boolean;
  hitMod?: number;
  rerollHits?: "ones" | "fails";
  fnp?: number;
  saveMod?: number;
  /** Turn slots that can't be used. */
  noSlots?: string[];
  /** Story games. */
  rollBonus?: number;
  soak?: number;
  maxHp?: number;
}

export interface ActionEffect {
  /** Dice with {placeholders}: "1d10[fire]", "2d8 + {cast_mod}". */
  damage?: string;
  heal?: string;
  tempHp?: string;
  /** Extra dice per slot level above the action's own. */
  perSlot?: string;
  /** Cantrips: damage from a given level on. */
  atLevel?: { level: number; damage: string }[];
  /** An attack roll with this bonus, e.g. "{spell_attack}". */
  attack?: string;
  save?: { ability: string; dc: string; half?: boolean; failStatus?: StatusDef };
  /** Separate hits: darts, rays. */
  count?: number;
  countPerSlot?: number;
  status?: StatusDef;
  statusOn?: "target" | "self";
  /** Extra turn slots ("one more action"), and what they can't pay for. */
  grant?: { slot: string; amount: number; not?: string[] };
  /** Extra movement: "speed", "half" or a formula in the rule set's units. */
  move?: string;
  /** Movement this turn doesn't provoke opportunity attacks. */
  disengage?: boolean;
  /** A check to make it work, e.g. Hide. */
  check?: { skill: string; dc: number };
  /** Wargame weapon profile, for grenades and the like. */
  profile?: NonNullable<WeaponDef["profile"]>;
  /** Story games: roll this stat and deal harm by outcome. */
  harm?: number;
  stat?: string;
  /** Gives back uses of a resource. */
  restore?: { resource: string; amount: number };
  /** Ends conditions and statuses with these keys. */
  cures?: string[];
  /** Gets a downed ally back up. */
  revives?: boolean;
  /** Healing shared out among hurt allies, none above half. */
  healPool?: string;
  /** Only works on monsters with this tag. */
  onlyTag?: string;
  push?: number;
  teleport?: number;
}

export interface ActionDef {
  key: string;
  name: string;
  icon?: string;
  /** What it does, in plain words. Shown on hover. */
  summary: string;
  /** When a newer player would want it. */
  tip?: string;
  /** Turn slot it uses: a key of the rule set's turn slots, or "free". */
  slot: string;
  /** Spell level; 0 is a cantrip. */
  level?: number;
  /** Who may learn it (class keys). */
  classes?: string[];
  tags?: string[];
  target: "self" | "ally" | "foe" | "any" | "point" | "party" | "none";
  /** In the rule set's units. */
  range?: number;
  /** Everyone within this radius of the target (or of you, when target is self). */
  area?: { radius: number; foesOnly?: boolean; cone?: boolean };
  /** How many allies can be picked. */
  targets?: number;
  cost?: { resource: string; amount: number };
  oncePerTurn?: boolean;
  /** Only if you haven't moved, and then you can't. */
  stationary?: boolean;
  /** Only on offer while you have this status. */
  requires?: string;
  /** Other powers learned along with this one. */
  brings?: string[];
  /** Reactions: what sets them off. */
  trigger?: "hit";
  reaction?: { ac?: number; halve?: boolean };
  effect: ActionEffect;
}

// ------------------------------------------------------------------ classes and levels

export interface ResourceDef {
  key: string;
  name: string;
  summary: string;
  /** Formula, or uses by level (index 0 is level 1). */
  max: string | number[];
  recharge: "turn" | "fight" | "short" | "long";
  /** Uses that come back on a short rest when the rest need a long one. */
  shortRest?: number;
}

export interface FeatureDef {
  key: string;
  name: string;
  summary: string;
  tip?: string;
  mods?: Record<string, number | string>;
  resources?: ResourceDef[];
  actions?: ActionDef[];
  /** Spells or orders that come with it. */
  powers?: string[];
}

export interface ChoiceOption extends FeatureDef {
  /** Why you'd pick it, in one line. */
  why?: string;
  recommended?: boolean;
}

export interface ChoiceDef {
  key: string;
  title: string;
  /** Explains the choice to someone making it for the first time. */
  help: string;
  pick: number;
  kind: "feature" | "ability" | "skill" | "expertise" | "power";
  options?: ChoiceOption[];
  /** skill/expertise/power/ability: the keys on offer. Powers may name a level cap instead. */
  from?: string[];
  maxLevel?: number;
  minLevel?: number;
  recommended?: string[];
}

export interface LevelDef { level: number; features?: FeatureDef[]; choices?: ChoiceDef[] }

export interface ClassDef {
  key: string;
  name: string;
  icon: string;
  tagline: string;
  summary: string;
  /** What a turn with this character is like, for newcomers. */
  play: string;
  difficulty: "easy" | "medium" | "involved";
  /** Starting ability scores and stats. */
  base: Record<string, number>;
  hitDie?: string;
  saves?: string[];
  skills?: { pick: number; from: string[]; recommended: string[] };
  castAbility?: string;
  /** Item keys; the ones marked are worn or held from the start. */
  kit: { item: string; qty?: number; equipped?: boolean }[];
  coins?: Record<string, number>;
  levels: LevelDef[];
}

export interface TurnSlotDef { key: string; name: string; max: number; summary: string; color?: string }

/** How a turn works in this game. */
export interface TurnRules {
  slots: TurnSlotDef[];
  /** Stat that says how far you move, in the rule set's units. */
  moveStat: string;
  moveName: string;
  opportunityAttacks?: boolean;
  downed: "death-saves" | "out";
  oneSlotSpellPerTurn?: boolean;
  resolution: { melee: string; ranged: string; check: string; save?: string };
  initiative: string;
  /** Actions everyone has. */
  common: ActionDef[];
  shortRest?: { name: string; summary: string };
  longRest: { name: string; summary: string };
}

export type HpRule = { kind: "hit-die" } | { kind: "stat"; stat: string } | { kind: "fixed"; value: number };

export interface Progression {
  /** "Level", "Rank", "Chapter". */
  levelName: string;
  xpName: string;
  /** Total needed for each level (index 0 is level 1). */
  xp: number[];
  /** Files may say it short: "W" for a stat, "hit-die", or a number. Read it with `hpRule`. */
  hp: HpRule | string | number;
  hpName: string;
  /** Bonus for a trained skill where there is no proficiency bonus. */
  skillBonus?: number;
  maxScore?: number;
}

// ------------------------------------------------------------------ monsters

export interface MonsterAttack {
  name: string;
  kind: "melee" | "ranged";
  range: number;
  longRange?: number;
  bonus?: number;
  damage?: string;
  profile?: { attacks: string | number; skill: number; strength: number; ap: number; damage: string | number; keywords?: string[] };
  harm?: number;
  onHit?: { text: string; status?: StatusDef; save?: { ability: string; dc: number } };
}

export interface MonsterDef {
  key: string;
  name: string;
  summary: string;
  color: string;
  size?: number;
  xp: number;
  maxHp: number;
  /** ac, speed, T, Sv, soak ... read like a character's stats. */
  stats: Record<string, unknown>;
  saves?: Record<string, number>;
  /** Attacks per turn. */
  multiattack?: number;
  attacks: MonsterAttack[];
  traits?: { key: string; name: string; summary: string }[];
  tags?: string[];
  /** Sprite file name in a sample's art. */
  art?: string;
}

export interface RuleEntry { id: string; title: string; category: string; body: string }

// ------------------------------------------------------------------ survival

/** Something a camp has in store and uses up. */
export interface SupplyDef {
  key: string; name: string; icon?: string; summary?: string;
  start: number;
  /** Used each day, as a formula over `people` and what's built (`built_filter_bank` is 1 or 0). Below zero, it's made. */
  daily?: string;
  /** What each traveller uses a day on the road, out of their own pack. */
  each?: number;
  max?: number;
  /** When there isn't enough: what the party suffers from until there is again, and what else it does. */
  short?: { condition?: string; text?: string; change?: Record<string, number> };
}
/** Something that goes up and down between 0 and its end: morale, threat. */
export interface TrackDef {
  key: string; name: string; icon?: string; summary?: string;
  start: number; max: number;
  /** High is good (morale), so 0 is its bad end. Otherwise (threat) it's the top. */
  good?: boolean;
  /** Back to its start on another map. */
  resets?: "map";
  /** What happens at the bad end, and where it stands after that. */
  end?: { text: string; change?: Record<string, number>; to?: number };
}
export interface BuildDef { key: string; name: string; icon?: string; summary: string; cost: Record<string, number>; /** At once, besides what the supplies' formulas make of it. */ change?: Record<string, number> }
export interface RecipeDef { key: string; name?: string; icon?: string; summary?: string; cost: Record<string, number>; item: string; qty?: number; /** Only with this built. */ needs?: string }
/** Keeping a place and its people alive: what's in store, what the days and the road take, what can be built. */
export interface SurvivalDef {
  /** What the place is called. */
  camp: string;
  people: number;
  supplies: SupplyDef[];
  tracks?: TrackDef[];
  builds?: BuildDef[];
  recipes?: RecipeDef[];
  /** Room in a pack, as a formula over the hero's stats, and the condition of somebody who carries more. */
  carry?: { slots: string; over: string };
  /** On every journey: at `on` or less on the die, one of these happens, and whoever fails the roll suffers from it. `gear` is a tag of things to wear that help. */
  weather?: { die: string; on: number; gear?: string; events: { text: string; skill: string; dc: number; condition: string }[] };
  /** What a night gives back: dice, or everything if left out. In the open there can be a roll against a condition as well. */
  nights?: { safe?: string; open?: { heal?: string; skill?: string; dc?: number; condition?: string; gear?: string } };
}
/** How the camp stands in a running world. */
export interface CampState { day: number; stock: Record<string, number>; built: string[]; /** Tracks that came to their bad end and went back, until every trigger has seen it. */ reached?: Record<string, number> }

export interface Ruleset {
  id: Id;
  name: string;
  version: string;
  /** What kind of game: drives which panels the table shows. */
  style: "rpg" | "wargame" | "narrative";
  description: string;
  license?: string;
  attribution?: string;
  /** New maps in a world with these rules get this grid; each map can have its own. */
  grid: { type: "square" | "hex" | "none"; /** in-world size of one cell */ cellDistance: number; unit: string; diagonal?: "5-5-5" | "5-10-5" | "euclid" };
  abilities: AbilityDef[];
  stats: StatDef[];
  skills: SkillDef[];
  damageTypes: DamageTypeDef[];
  conditions: ConditionDef[];
  currency: CurrencyDef[];
  rarities: RarityDef[];
  /** Named dice formulas: attack, advantage, initiative, ... */
  dice: Record<string, string>;
  resolutions: ResolutionDef[];
  items: ItemDef[];
  lootTables: LootTable[];
  /** Playable characters. Rule sets without these still work as reference. */
  classes?: ClassDef[];
  turn?: TurnRules;
  progression?: Progression;
  /** Spells, orders, charms: learned through level choices. */
  powers?: ActionDef[];
  bestiary?: MonsterDef[];
  /** Weapon or ability keywords the resolvers understand, with help text. */
  keywords?: { key: string; name: string; summary: string }[];
  rules: RuleEntry[];
  /** Supplies, days, hunger and a camp to keep going. Any kind of game can have it. */
  survival?: SurvivalDef;
  /** Name pools and traits for the NPC generator. */
  npcFlavor?: { cultures?: string[]; roles?: string[]; tone?: string };
}

// ------------------------------------------------------------------ worlds

export interface World {
  id: Id;
  name: string;
  tagline: string;
  rulesetId: Id;
  /** Art direction that is put into every generated picture's prompt. */
  artDirection: string;
  /** Tone and setting notes that go into every generated NPC and lore entry. */
  tone: string;
  seed: string;
  /** Terrain key -> texture asset id (overrides the built-in procedural look). */
  textures: Record<string, Id>;
  /** Story flags that are true right now. */
  flags: string[];
  /** In-world lines shown on loading screens, written ahead of time by the LLM. */
  tales: string[];
  /** Cover picture, and pictures of the monsters in the bestiary. */
  art?: { cover?: Id; monsters: Record<string, { token?: Id; sprite?: Id }> };
  /** "When this is true, do that": see triggers.ts. */
  triggers?: Trigger[];
  /** How far the triggers have got. */
  story?: StoryState;
  /** Where the rules have survival in them: how the camp is doing. */
  camp?: CampState;
  /** A throwaway copy for trying a campaign out: the world it was copied from. */
  testOf?: Id;
  /** The campaign package this world was made from: where its saves go. */
  campaign?: { key: string; version: string; title: string };
  /** The bundle this world is the workshop's copy of: opened from it, or last packed into it. */
  bundle?: { key: string; version: string };
  created: number;
  updated: number;
}

export interface LoreEntry {
  id: Id;
  worldId: Id;
  title: string;
  category: "place" | "faction" | "person" | "history" | "item" | "creature" | "religion" | "custom" | "rule";
  /** Words that make an NPC remember this entry when they come up. */
  keys: string[];
  tags: string[];
  body: string;
  /** dm: only the DM sees it, and NPCs only know it if they are in `knownBy`. */
  visibility: "public" | "dm";
  /** NPC ids that know a DM-only entry. */
  knownBy?: Id[];
  links?: Id[];
  updated: number;
}

export interface NpcStats { [key: string]: unknown }

export interface Npc {
  id: Id;
  worldId: Id;
  name: string;
  /** "innkeeper", "cult enforcer", "squad sergeant" */
  role: string;
  ancestry: string;
  appearance: string;
  personality: string;
  /** How they talk: accent, pace, verbal tics. */
  voiceStyle: string;
  motivation: string;
  /** Only the DM and the NPC itself know these. */
  secrets: string;
  greeting: string;
  faction?: string;
  location?: string;
  /** Lore ids this NPC knows. */
  knows: Id[];
  stats: NpcStats;
  /** The Parley voice name, such as "breeze: Warm_Low". */
  voice?: string;
  /** A voice effect: "tiny", "giant", "radio", "bigger+elder", or "none".
   *  Left out, it follows from what they are. */
  fx?: string;
  /** Who to cast when no voice is picked yet. */
  casting?: { sex: "woman" | "man"; age: number };
  disposition: "friendly" | "neutral" | "hostile";
  tags: string[];
  /** Linked Parley character id. */
  parleyId?: number;
  /** Linked Parley scenario id (holds the lore this NPC knows). */
  parleyScenarioId?: number;
  /** The players have met this NPC: its public card shows at the table. */
  known?: boolean;
  portrait?: Id;
  /** Waist-up figure on a transparent background, shown while they talk. */
  sprite?: Id;
  /** Round head crop for map tokens and lists. */
  token?: Id;
  mesh?: Id;
  /** They can join the party, once their need is found out and met. */
  recruit?: RecruitDef;
  /** How things stand between them and the party. */
  bond?: Bond;
  /** Things they sell: item key and price. */
  shop?: { item: string; price: number; currency: string }[];
  /** Things worth asking about, offered as suggestions in conversation. */
  topics?: NpcTopic[];
  updated: number;
}

export interface NpcTopic {
  key: string;
  /** What the player says. */
  ask: string;
  /** Said word for word when no language model is running. */
  reply: string;
  /** Trust gained the first time. */
  trust?: number;
  /** Trust needed before it's on offer. */
  needs?: number;
  /** Flag expression: when it's on offer. */
  when?: string;
  /** Asking this brings the hidden need into the open. */
  reveals?: boolean;
  setFlags?: string[];
}

export interface RecruitDef {
  classKey: string;
  level: number;
  /** Choices and kit for their sheet, as for any character. */
  character: Partial<Character>;
  /** The hidden need. The players never see this text until they discover it. */
  need: string;
  /** Shown as the task once discovered. */
  task: string;
  /** What they let slip early on. */
  hints: string[];
  /** Trust needed before they open up (each good exchange is worth 1). */
  trust: number;
  /** Words that only come up when the need itself is being talked about. */
  revealWords: string[];
  /** Flag expression that is true once the need is met. */
  met: string;
  /** Item the party hands over, if the need is for a thing. */
  item?: string;
  /** Button text for meeting the need. */
  give: string;
  joinLine: string;
  /** How they take it when the party brings what they need. */
  thanks: string;
}

export interface Bond {
  trust: number;
  /** Somebody has walked up to them. */
  talked?: boolean;
  discovered?: boolean;
  met?: boolean;
  recruited?: boolean;
  characterId?: Id;
  /** Topics already asked. */
  asked?: string[];
}

// ------------------------------------------------------------------ characters

export interface InventoryItem {
  id: Id;
  /** Key in the rule set's items, when it is one of those. */
  key?: string;
  name: string;
  qty: number;
  equipped?: boolean;
  attuned?: boolean;
  /** Kept on the item itself so an exported character explains its own gear. */
  description: string;
  rarity?: string;
  value?: string;
  note?: string;
}

export interface Character {
  id: Id;
  worldId: Id;
  rulesetId: Id;
  kind: "pc" | "companion";
  name: string;
  classKey: string;
  ancestry: string;
  background: string;
  appearance: string;
  story: string;
  level: number;
  xp: number;
  abilities: Record<string, number>;
  skills: string[];
  expertise: string[];
  /** Level-up picks: "2:style" -> chosen option keys. */
  choices: Record<string, string[]>;
  powers: string[];
  /** Hit die results for level 2 and up. */
  hpRolls: number[];
  hp: number;
  tempHp: number;
  /** Uses spent of each limited resource. */
  used: Record<string, number>;
  inventory: InventoryItem[];
  coins: Record<string, number>;
  conditions: string[];
  /** Lasting effects: spells, stances, marks. */
  effects?: Status[];
  deathSaves: { success: number; fail: number };
  dead?: boolean;
  /** Round portrait, sprite: asset ids. */
  token?: Id;
  sprite?: Id;
  color?: string;
  /** The NPC this companion came from. */
  npcId?: Id;
  /** Room member who plays them. */
  playedBy?: string;
  /** Travelling with the party. The others wait to be picked. */
  inParty?: boolean;
  /** Being made or changed by its player, and not in the party yet. `was` is the
   *  ready-made hero it started from, to put back if they pick another. */
  draft?: { was?: Character };
  /** Every picture painted of them, so a player can go back to an earlier one. */
  looks?: { sprite: Id; token?: Id }[];
  notes: string;
  created: number;
  updated: number;
}

// ------------------------------------------------------------------ maps

export interface TerrainDef {
  /** Index in the cell array. 0 is always "unknown" (fog). */
  code: number;
  key: string;
  name: string;
  color: string;
  blocksMove?: boolean;
  blocksSight?: boolean;
  /** "wall" cells draw with a raised edge, "liquid" cells shimmer. */
  look?: "floor" | "wall" | "liquid" | "natural" | "void";
  /** Cover the terrain gives, for wargames. */
  cover?: "none" | "light" | "heavy";
  /** Prompt used when a texture is generated for it. */
  texturePrompt?: string;
}

export type MapObjectType = "chest" | "door" | "stairs" | "trap" | "light" | "note" | "objective" | "feature";

export interface MapObject {
  id: Id;
  type: MapObjectType;
  x: number;
  y: number;
  name?: string;
  /** Hidden objects are only sent to the DM. */
  hidden?: boolean;
  props: Record<string, unknown>;
}

export interface Chest {
  lootTable: string;
  seed: string;
  opened: boolean;
  locked?: boolean;
  trapped?: boolean;
  lockDc?: number;
  /** What came out, once opened. */
  contents?: LootResult;
  rerolls?: number;
}

export interface Token {
  id: Id;
  name: string;
  x: number;
  y: number;
  /** Size in cells. */
  size: number;
  color: string;
  kind: "pc" | "npc" | "monster" | "unit" | "marker";
  /** Player id that may move it; DM moves anything. */
  owner?: Id;
  npcId?: Id;
  image?: Id;
  hp?: number;
  maxHp?: number;
  /** The character sheet behind a party token. */
  charId?: Id;
  /** Key in the rule set's bestiary. */
  monster?: string;
  /** Placed on the map ahead of time, and not in a fight right now. */
  idle?: boolean;
  /** Creatures that fight together. Scenes and triggers call them by this name. */
  group?: string;
  /** Friends fight on the party's side. Left out, a creature is a foe. */
  side?: "foe" | "friend";
  /** Attacks on sight within this many cells. Without it, it waits for a trigger. */
  watch?: number;
  /** Where it goes back to when the party loses. */
  home?: { x: number; y: number };
  /** The party got away from it: it won't go for them again until they've been out of its sight. */
  calm?: boolean;
  /** Lasting effects in a fight. */
  effects?: Status[];
  reacted?: boolean;
  conditions?: string[];
  hidden?: boolean;
  /** Free-form stats for quick combat lookups (ac, toughness, save ...). */
  stats?: Record<string, unknown>;
}

/** A status in play: who put it there, and when it ends. */
export interface Status extends StatusDef { by?: Id }

/** A named part of a map. The generator names rooms; `drawn` ones are locations
 *  a DM marked out for scenes and triggers, and players never see those. */
export interface Room { x: number; y: number; w: number; h: number; name?: string; kind?: string; drawn?: boolean }

export interface MapDoc {
  id: Id;
  worldId: Id;
  name: string;
  kind: "dungeon" | "cave" | "overland" | "town" | "wilds" | "battlefield" | "blank";
  seed: string;
  width: number;
  height: number;
  /** Pixels per cell when drawn at zoom 1. */
  cellPx: number;
  grid: "square" | "hex" | "none";
  terrain: TerrainDef[];
  /** width*height terrain codes, row-major. */
  cells: number[];
  /** Optional variety per cell 0-255 (for decals, tree density, ...). */
  detail?: number[];
  rooms: Room[];
  objects: MapObject[];
  tokens: Token[];
  fog: { enabled: boolean; /** width*height of 0/1, 1 = revealed */ revealed: number[] };
  notes: string;
  /** Generator parameters, so the map can be regenerated. */
  params?: Record<string, unknown>;
  updated: number;
}

// ------------------------------------------------------------------ loot

export interface LootLine { name: string; qty: number; rarity?: string; table: string; note?: string; item?: ItemDef }
export interface LootResult { lines: LootLine[]; coins: Record<string, number>; seed: string; log: string[] }

// ------------------------------------------------------------------ quests

export type QuestNodeType = "start" | "scene" | "choice" | "combat" | "social" | "explore" | "reward" | "ending";

export interface QuestEffects {
  setFlags?: string[];
  clearFlags?: string[];
  revealLore?: Id[];
  lootTable?: string;
  /** Things picked up here, the first time. */
  items?: { item: string; qty?: number }[];
  xp?: number;
  /** Narrated aloud (by Parley's narrator) when the node starts. */
  narrate?: string;
  /** Survival: supplies and tracks that change, the first time. */
  stock?: Record<string, number>;
  /** Survival: getting here is a journey of so many days, every time; 0 is a short one. The weather may have its say. */
  journey?: number;
}

export interface QuestNode {
  id: Id;
  type: QuestNodeType;
  title: string;
  /** What the players experience. */
  text: string;
  /** Secret notes for the DM. */
  dmNotes: string;
  npcIds: Id[];
  mapId?: Id;
  onEnter: QuestEffects;
  /** A fight here: started by the players or on arrival. */
  encounter?: Encounter;
  /** Rolls the scene offers. */
  checks?: NodeCheck[];
  /** The party can take a long rest here. */
  safe?: boolean;
  /** Room name or kind where the party stands when they arrive. */
  arriveAt?: string;
  x: number;
  y: number;
}

export interface Encounter {
  title: string;
  intro: string;
  monsters: { key: string; count: number; /** More for each companion along. */ perCompanion?: number }[];
  /** Room name or kind the monsters wait in; default is near the party. */
  at?: string;
  setFlags?: string[];
  xp?: number;
  /** Won here, unless the story has already given it (a flag). */
  items?: { item: string; qty?: number; unless?: string }[];
  victory: string;
}

export interface NodeCheck {
  id: Id;
  label: string;
  /** Skill or ability key. */
  skill: string;
  dc: number;
  /** Flag expression: when it's on offer. */
  when?: string;
  success: { text: string; setFlags?: string[]; items?: { item: string; qty?: number }[]; xp?: number; stock?: Record<string, number> };
  /** `conditions` are for whoever tried, `days` go by for everybody (survival). */
  failure: { text: string; setFlags?: string[]; damage?: string; stock?: Record<string, number>; conditions?: string[]; days?: number };
  /** Anyone can read this before rolling. */
  hint?: string;
}

export interface QuestEdge {
  id: Id;
  from: Id;
  to: Id;
  label: string;
  /** Flag expression, e.g. "has_key & !alarm". Empty means always. */
  condition: string;
}

export interface QuestLine {
  id: Id;
  worldId: Id;
  title: string;
  summary: string;
  nodes: QuestNode[];
  edges: QuestEdge[];
  /** Progress through the graph. */
  state: { current: Id[]; visited: Id[]; status: "draft" | "active" | "complete" | "failed" };
  updated: number;
}

// ------------------------------------------------------------------ table play

export interface RollRecord {
  id: Id;
  at: number;
  by: string;
  label: string;
  notation: string;
  result: RollResult;
  /** Only the DM (and the roller) see private rolls. */
  private?: boolean;
}

export interface ResolutionRecord {
  id: Id;
  at: number;
  by: string;
  label: string;
  kind: ResolutionDef["kind"];
  summary: string;
  steps: ResolutionStep[];
  outcome: Record<string, unknown>;
  private?: boolean;
}

export interface ResolutionStep {
  label: string;
  /** Dice shown for this step. */
  dice?: number[];
  /** Which of `dice` passed. */
  pass?: boolean[];
  /** Which of `dice` were criticals. */
  crit?: boolean[];
  text: string;
}

// ------------------------------------------------------------------ triggers

/** One condition. `not` turns it round. In a campaign's files `map`, `npc`,
 *  `lore` and `scene` are keys; in a running world they are ids. */
export type TriggerWhen = { not?: boolean } & (
  | { k: "area"; map: Id; area: string; who: "any" | "all" | "left" }
  | { k: "beaten"; what: string; /** Left out: every one of a group, or one of a kind. */ count?: number }
  | { k: "npc"; npc: Id; is: "talked" | "discovered" | "met" | "recruited"; /** Asked about this in particular. */ topic?: string }
  | { k: "has"; item: string; qty?: number }
  | { k: "opened"; map: Id; object: string }
  | { k: "flag"; expr: string }
  | { k: "scene"; scene: Id; is: "here" | "been" }
  | { k: "round"; n: number }
  | { k: "timer"; timer: string }
  | { k: "fired"; trigger: Id }
  | { k: "stock"; what: string; is: "under" | "over"; n: number }
  | { k: "day"; n: number }
);

/** One thing to do. They run in order; what comes after a fight waits until it is won. */
export type TriggerDo =
  | { k: "narrate"; text: string }
  | { k: "say"; npc: Id; text: string }
  | { k: "flags"; set?: string[]; clear?: string[] }
  | { k: "spawn"; map: Id; area?: string; creature: string; count: number; perCompanion?: number; group?: string; side?: "foe" | "friend"; watch?: number }
  | { k: "fight"; title: string; intro?: string; victory?: string; /** Creatures already on the map. */ group?: string; monsters?: Encounter["monsters"]; area?: string; xp?: number; items?: { item: string; qty?: number }[] }
  | { k: "give"; items?: { item: string; qty?: number }[]; coins?: Record<string, number>; xp?: number }
  | { k: "lore"; lore: Id }
  | { k: "reveal"; map: Id; area: string }
  | { k: "door"; map: Id; object: string; to: "open" | "closed" | "locked" | "unlocked" }
  | { k: "object"; map: Id; object: string; to: "shown" | "hidden" }
  | { k: "terrain"; map: Id; area: string; terrain: string }
  | { k: "move"; map: Id; area?: string }
  | { k: "scene"; scene: Id }
  | { k: "timer"; timer: string; /** 0 stops it. */ seconds: number; /** Shown to the players with the time left. */ label?: string }
  | { k: "harm"; dice: string; text?: string; /** Only heroes standing here. */ map?: Id; area?: string }
  | { k: "remove"; group: string }
  | { k: "switch"; trigger: Id; on: boolean }
  | { k: "wait"; seconds: number }
  | { k: "stock"; what: string; n: number }
  | { k: "condition"; condition: string; text?: string; /** Only heroes standing here. */ map?: Id; area?: string };

export interface Trigger {
  id: Id;
  name: string;
  /** Switched off triggers do nothing until a trigger or the DM turns them on. */
  on: boolean;
  /** Only while this map is on the table. */
  map?: Id;
  /** Every time its conditions become true, not just the first. */
  repeat?: boolean;
  /** One true condition is enough. */
  any?: boolean;
  /** Without conditions it goes off when the story begins. */
  when: TriggerWhen[];
  do: TriggerDo[];
  notes?: string;
}

export interface StoryState {
  /** Trigger id -> how often it has gone off. */
  fired: Record<Id, number>;
  /** Triggers whose conditions are true right now, so a repeating one waits for the next time. */
  held: Id[];
  /** Triggers switched on or off while playing. */
  on: Record<Id, boolean>;
  /** Creatures beaten, by kind and by group. */
  beaten: Record<string, number>;
  /** Locations somebody has stood in: "map/area". */
  been: string[];
  /** Countdowns: seconds left; 0 has run out. */
  timers: Record<string, { left: number; label?: string }>;
  /** Triggers part of the way through: after a wait, or after a lost fight. */
  later: { trigger: Id; step: number; left?: number }[];
}
