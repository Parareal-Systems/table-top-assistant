// A 5E-compatible rule set built from the System Reference Document 5.2.1.
// Mechanics are summarised in our own words. The loot tables, gems and trinkets
// are our own design (the SRD has no treasure tables); item values follow the
// SRD 5.2.1 value-by-rarity table. See docs/research/dnd5e-srd.md.

import type { Ruleset } from "../types.ts";
import { SRD5_BESTIARY, SRD5_CLASSES, SRD5_GEAR, SRD5_POWERS, SRD5_PROGRESSION, SRD5_SKILL_HELP, SRD5_TURN } from "./srd5-play.ts";

const SKILLS: [string, string, string][] = [
  ["athletics", "Athletics", "str"],
  ["acrobatics", "Acrobatics", "dex"], ["sleight", "Sleight of Hand", "dex"], ["stealth", "Stealth", "dex"],
  ["arcana", "Arcana", "int"], ["history", "History", "int"], ["investigation", "Investigation", "int"], ["nature", "Nature", "int"], ["religion", "Religion", "int"],
  ["animal", "Animal Handling", "wis"], ["insight", "Insight", "wis"], ["medicine", "Medicine", "wis"], ["perception", "Perception", "wis"], ["survival", "Survival", "wis"],
  ["deception", "Deception", "cha"], ["intimidation", "Intimidation", "cha"], ["performance", "Performance", "cha"], ["persuasion", "Persuasion", "cha"],
];

export const SRD5: Ruleset = {
  id: "srd5-lite",
  name: "5E-compatible (SRD 5.2.1) Lite",
  version: "2.1.0",
  style: "rpg",
  description: "Fifth-edition style d20 play: ability checks, attacks against AC, typed damage with resistances, advantage and disadvantage, and SRD magic items in our own chest tables.",
  license: "CC-BY-4.0",
  attribution: "This work includes material from the System Reference Document 5.2.1 (\"SRD 5.2.1\") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.",
  grid: { type: "hex", cellDistance: 5, unit: "ft", diagonal: "5-5-5" },
  abilities: [
    { key: "str", name: "Strength", abbr: "STR", modifier: "floor((score - 10) / 2)" },
    { key: "dex", name: "Dexterity", abbr: "DEX", modifier: "floor((score - 10) / 2)" },
    { key: "con", name: "Constitution", abbr: "CON", modifier: "floor((score - 10) / 2)" },
    { key: "int", name: "Intelligence", abbr: "INT", modifier: "floor((score - 10) / 2)" },
    { key: "wis", name: "Wisdom", abbr: "WIS", modifier: "floor((score - 10) / 2)" },
    { key: "cha", name: "Charisma", abbr: "CHA", modifier: "floor((score - 10) / 2)" },
  ],
  stats: [
    { key: "level", name: "Level / CR", type: "number", default: 1, group: "Core" },
    { key: "proficiency", name: "Proficiency bonus", type: "number", formula: "2 + floor((max(level, 1) - 1) / 4)", group: "Core" },
    { key: "ac", name: "Armor Class", type: "number", default: 10, group: "Defense" },
    { key: "hp", name: "Hit points", type: "number", default: 8, group: "Defense" },
    { key: "max_hp", name: "Max hit points", type: "number", default: 8, group: "Defense" },
    { key: "temp_hp", name: "Temporary HP", type: "number", default: 0, group: "Defense" },
    { key: "speed", name: "Speed (ft)", type: "number", default: 30, group: "Core" },
    { key: "attack_bonus", name: "Attack bonus", type: "number", default: 2, group: "Offense" },
    { key: "damage", name: "Damage", type: "dice", default: "1d6[bludgeoning]", group: "Offense" },
    { key: "resistances", name: "Resistances", type: "list", default: [], group: "Defense" },
    { key: "vulnerabilities", name: "Vulnerabilities", type: "list", default: [], group: "Defense" },
    { key: "immunities", name: "Immunities", type: "list", default: [], group: "Defense" },
    { key: "passive_perception", name: "Passive Perception", type: "number", formula: "10 + wis_mod", group: "Core" },
  ],
  skills: SKILLS.map(([key, name, ability]) => ({ key, name, ability, summary: SRD5_SKILL_HELP[key] })),
  damageTypes: [
    { key: "acid", name: "Acid", color: "#9acd32" }, { key: "bludgeoning", name: "Bludgeoning", color: "#a0a0a0" },
    { key: "cold", name: "Cold", color: "#7fd3ff" }, { key: "fire", name: "Fire", color: "#ff7a33" },
    { key: "force", name: "Force", color: "#c08cff" }, { key: "lightning", name: "Lightning", color: "#ffe14d" },
    { key: "necrotic", name: "Necrotic", color: "#5f7a5f" }, { key: "piercing", name: "Piercing", color: "#c9c2b0" },
    { key: "poison", name: "Poison", color: "#5fbf5f" }, { key: "psychic", name: "Psychic", color: "#ff7ad9" },
    { key: "radiant", name: "Radiant", color: "#fff3a8" }, { key: "slashing", name: "Slashing", color: "#d9d9d9" },
    { key: "thunder", name: "Thunder", color: "#7a8cff" },
  ],
  conditions: [
    { key: "blinded", name: "Blinded", summary: "Can't see. Fails checks that need sight. Attacks against it have advantage; its attacks have disadvantage." },
    { key: "charmed", name: "Charmed", summary: "Can't attack or harm the charmer, who has advantage on social checks against it." },
    { key: "deafened", name: "Deafened", summary: "Can't hear. Fails checks that need hearing." },
    { key: "exhaustion", name: "Exhaustion", summary: "Levels 1 to 6. Each level: -2 to every d20 test and -5 ft speed. Level 6 is death. A long rest removes one level." },
    { key: "frightened", name: "Frightened", summary: "Disadvantage on checks and attacks while it can see the source; can't move closer to it." },
    { key: "grappled", name: "Grappled", summary: "Speed 0. Disadvantage on attacks against anyone but the grappler. Escape with an action." },
    { key: "incapacitated", name: "Incapacitated", summary: "No actions, bonus actions or reactions. Concentration ends. Can't speak." },
    { key: "invisible", name: "Invisible", summary: "Attacks against it have disadvantage; its attacks have advantage, unless the other side can see it." },
    { key: "paralyzed", name: "Paralyzed", summary: "Incapacitated, speed 0, fails Str and Dex saves. Attacks against it have advantage; a hit from within 5 ft is a critical." },
    { key: "petrified", name: "Petrified", summary: "Turned to stone: incapacitated, speed 0, fails Str and Dex saves, resists all damage." },
    { key: "poisoned", name: "Poisoned", summary: "Disadvantage on attack rolls and ability checks." },
    { key: "prone", name: "Prone", summary: "Crawls, or spends half its speed to stand. Its attacks have disadvantage. Attacks within 5 ft have advantage, further away disadvantage." },
    { key: "restrained", name: "Restrained", summary: "Speed 0. Attacks against it have advantage; its attacks and Dex saves have disadvantage." },
    { key: "stunned", name: "Stunned", summary: "Incapacitated, fails Str and Dex saves. Attacks against it have advantage." },
    { key: "unconscious", name: "Unconscious", summary: "Incapacitated and prone, drops what it holds, fails Str and Dex saves. Attacks have advantage; hits within 5 ft are criticals." },
  ],
  currency: [
    { key: "cp", name: "Copper", value: 1 }, { key: "sp", name: "Silver", value: 10 }, { key: "ep", name: "Electrum", value: 50 },
    { key: "gp", name: "Gold", value: 100 }, { key: "pp", name: "Platinum", value: 1000 },
  ],
  rarities: [
    { key: "mundane", name: "Mundane", color: "#b8b2a6" },
    { key: "common", name: "Common", color: "#e8e8e8" },
    { key: "uncommon", name: "Uncommon", color: "#4fc36b" },
    { key: "rare", name: "Rare", color: "#4f8fe8" },
    { key: "very-rare", name: "Very rare", color: "#a35ee8" },
    { key: "legendary", name: "Legendary", color: "#f0a030" },
  ],
  dice: {
    attack: "1d20",
    advantage: "2d20kh1",
    disadvantage: "2d20kl1",
    initiative: "1d20+{dex_mod}",
    "death save": "1d20",
    "ability score": "4d6dl1",
    "hit die (d8)": "1d8+{con_mod}",
  },
  resolutions: [
    {
      key: "attack", name: "Attack", kind: "d20-attack",
      description: "d20 + attack bonus against AC. A natural 20 always hits and doubles the damage dice; a natural 1 always misses. Resistance halves (rounded down) before vulnerability doubles, per damage type.",
      params: { attackDice: "1d20", advantageDice: "2d20kh1", disadvantageDice: "2d20kl1", critOn: 20, fumbleOn: 1, critRule: "double-dice", naturalCritAlwaysHits: true, naturalFumbleAlwaysMisses: true, resistance: 0.5, vulnerability: 2, immunity: 0 },
    },
    {
      key: "check", name: "Ability check", kind: "d20-check",
      description: "d20 + modifier, meet or beat the DC. Natural 20s and 1s do nothing special on checks. Typical DCs: very easy 5, easy 10, medium 15, hard 20, very hard 25, nearly impossible 30.",
      params: { dice: "1d20", advantageDice: "2d20kh1", disadvantageDice: "2d20kl1" },
    },
    {
      key: "save", name: "Saving throw", kind: "d20-check",
      description: "d20 + save modifier against the effect's DC.",
      params: { dice: "1d20", advantageDice: "2d20kh1", disadvantageDice: "2d20kl1" },
    },
  ],
  items: SRD5_GEAR,
  classes: SRD5_CLASSES,
  turn: SRD5_TURN,
  progression: SRD5_PROGRESSION,
  powers: SRD5_POWERS,
  bestiary: SRD5_BESTIARY,
  lootTables: [
    {
      key: "chest-common", name: "Ordinary chest", rolls: "1d3",
      entries: [
        { weight: 6, table: "coins-small" },
        { weight: 3, table: "adventuring-gear" },
        { weight: 2, table: "trinkets" },
        { weight: 2, item: "potion-healing", qty: "1d2" },
        { weight: 1, table: "gems-minor" },
        { weight: 1, table: "magic-minor" },
      ],
    },
    {
      key: "chest-rare", name: "Treasure hoard", rolls: "2d2", unique: true,
      entries: [
        { weight: 4, table: "coins-large" },
        { weight: 3, table: "gems-minor" },
        { weight: 2, table: "art" },
        { weight: 3, table: "magic-minor" },
        { weight: 1, table: "magic-major" },
        { weight: 2, item: "potion-greater", qty: "1d2" },
      ],
    },
    { key: "coins-small", name: "A few coins", rolls: "1", entries: [{ weight: 5, coins: { cp: "3d6", sp: "2d6" } }, { weight: 3, coins: { sp: "4d6", gp: "1d6" } }, { weight: 1, coins: { gp: "2d6" } }] },
    { key: "coins-large", name: "A heap of coins", rolls: "1", entries: [{ weight: 4, coins: { sp: "6d6*10", gp: "4d6*10" } }, { weight: 2, coins: { gp: "8d6*10", pp: "1d6" } }, { weight: 1, coins: { gp: "12d6*10", pp: "3d6" } }] },
    {
      key: "adventuring-gear", name: "Adventuring gear", rolls: "1",
      entries: [
        { weight: 3, item: "torch", qty: "1d4" }, { weight: 2, item: "rope" }, { weight: 3, item: "rations", qty: "1d4" },
        { weight: 1, item: "healer-kit" }, { weight: 1, item: "caltrops" },
      ],
    },
    {
      key: "trinkets", name: "Curious trinkets", rolls: "1",
      entries: [{ weight: 1, item: "trinket-whistle" }, { weight: 1, item: "trinket-eye" }, { weight: 1, item: "trinket-key" }, { weight: 1, item: "trinket-map" }, { weight: 1, item: "trinket-ring" }, { weight: 1, item: "trinket-beetle" }, { weight: 1, item: "trinket-letter" }, { weight: 1, item: "trinket-flower" }, { weight: 1, item: "trinket-die" }, { weight: 1, item: "trinket-locket" }],
    },
    { key: "gems-minor", name: "Gems", rolls: "1d2", entries: [{ weight: 5, item: "gem-10", qty: "1d4" }, { weight: 3, item: "gem-50", qty: "1d2" }, { weight: 2, item: "gem-100" }, { weight: 1, item: "gem-500" }] },
    { key: "art", name: "Art objects", rolls: "1", entries: [{ weight: 3, item: "art-25", qty: "1d2" }, { weight: 1, item: "art-250" }] },
    {
      key: "magic-minor", name: "Minor magic", rolls: "1",
      entries: [
        { weight: 4, item: "potion-healing", qty: "1d2" }, { weight: 3, item: "scroll-1" }, { weight: 2, item: "potion-greater" },
        { weight: 1, item: "weapon-1" }, { weight: 1, item: "bag-holding" }, { weight: 1, item: "boots-elvenkind" },
        { weight: 1, item: "goggles-night" }, { weight: 1, item: "rope-climbing" }, { weight: 1, item: "wand-missiles" }, { weight: 1, item: "cloak-protection" },
      ],
    },
    {
      key: "magic-major", name: "Major magic", rolls: "1",
      entries: [
        { weight: 3, item: "potion-superior" }, { weight: 2, item: "scroll-3" }, { weight: 2, item: "weapon-2" },
        { weight: 1, item: "ring-protection" }, { weight: 1, item: "amulet-health" }, { weight: 1, item: "flame-tongue" },
      ],
    },
  ],
  rules: [
    { id: "adv", title: "Advantage and disadvantage", category: "Core", body: "Roll two d20s and keep the higher (advantage) or lower (disadvantage). Having both cancels out, however many sources of each there are." },
    { id: "crit", title: "Critical hits", category: "Combat", body: "A natural 20 on an attack roll hits whatever the target's AC, and the attack's damage dice are rolled twice (modifiers once). A natural 1 always misses." },
    { id: "find-your-feet", title: "Find your feet (house rule)", category: "House rules", body: "Until you've had your first turn in a fight, foes can't land a critical hit on you and can't take you below 1 hit point. If your table likes it rougher, delete this rule from the rule set and the app stops applying it." },
    { id: "damage-types", title: "Resistance and vulnerability", category: "Combat", body: "Work each damage type on its own. Immunity makes it 0. Resistance halves it, rounded down; vulnerability then doubles it. Several resistances to the same type count once." },
    { id: "cover", title: "Cover", category: "Combat", body: "Half cover: +2 AC and Dex saves. Three-quarters cover: +5. Total cover: can't be targeted directly. Only the best cover counts." },
    { id: "concentration", title: "Concentration", category: "Magic", body: "Taking damage while concentrating: Constitution save, DC 10 or half the damage (rounded down), whichever is higher, up to 30." },
    { id: "death-saves", title: "Death saving throws", category: "Combat", body: "At 0 HP, roll a d20 at the start of each turn: 10 or more is a success, less is a failure. Three successes: stable. Three failures: dead. A natural 20 brings you back with 1 HP; a natural 1 counts as two failures." },
  ],
  npcFlavor: { tone: "classic heroic fantasy" },
};
