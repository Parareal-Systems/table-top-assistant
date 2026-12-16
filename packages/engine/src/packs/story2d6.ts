// A light narrative rule set: 2d6 + stat with three bands of outcome, a Fate
// style ladder for one-off fortune rolls, and a percentile roll-under check, to
// show the engine running very different games. Our own text and design.

import type { Ruleset } from "../types.ts";
import { STORY_BESTIARY, STORY_CLASSES, STORY_GEAR, STORY_PROGRESSION, STORY_TURN } from "./story2d6-play.ts";

export const STORY2D6: Ruleset = {
  id: "story-2d6",
  name: "Story Moves (2d6)",
  version: "2.1.0",
  style: "narrative",
  description: "Fiction first. Roll 2d6 plus a stat: 10+ you do it, 7-9 you do it at a cost, 6- the DM makes a move. Harm is a short track, not hit points.",
  license: "Original rules text for this tool.",
  grid: { type: "hex", cellDistance: 1, unit: "steps", diagonal: "5-5-5" },
  abilities: [
    { key: "might", name: "Might", modifier: "score" },
    { key: "grace", name: "Grace", modifier: "score" },
    { key: "wits", name: "Wits", modifier: "score" },
    { key: "heart", name: "Heart", modifier: "score" },
    { key: "spirit", name: "Spirit", modifier: "score" },
  ],
  stats: [
    { key: "might", name: "Might", type: "number", default: 0, group: "Sides", help: "Strength and stubbornness: hitting, lifting, holding a door shut." },
    { key: "grace", name: "Grace", type: "number", default: 0, group: "Sides", help: "Quick paws: climbing, sneaking, throwing, not falling in." },
    { key: "wits", name: "Wits", type: "number", default: 0, group: "Sides", help: "Cleverness: spotting things, riddles, tricks and lies." },
    { key: "heart", name: "Heart", type: "number", default: 0, group: "Sides", help: "Warmth: comforting, persuading, understanding." },
    { key: "spirit", name: "Spirit", type: "number", default: 0, group: "Sides", help: "Old magic and courage: charms, songs, facing the dark." },
    { key: "pluck", name: "Pluck", type: "number", default: 6, group: "Condition", help: "How much you can take before you have to sit the rest out." },
    { key: "pace", name: "Pace", type: "number", default: 6, group: "Condition", help: "How many steps you move in a turn." },
    { key: "harm", name: "Harm (0-6)", type: "number", default: 0, group: "Condition" },
    { key: "armour", name: "Armour", type: "number", default: 0, group: "Condition" },
    { key: "xp", name: "Experience", type: "number", default: 0, group: "Growth" },
    { key: "bonds", name: "Bonds", type: "text", default: "", group: "Story" },
    { key: "skill", name: "Skill % (for percentile checks)", type: "number", default: 50, group: "Optional" },
  ],
  skills: [],
  damageTypes: [{ key: "harm", name: "Harm" }],
  conditions: [
    { key: "shaken", name: "Shaken", summary: "-1 to rolls that need a steady hand or nerve." },
    { key: "wounded", name: "Wounded", summary: "-1 to rolls that need the body." },
    { key: "inspired", name: "Inspired", summary: "+1 forward on the next roll that matters." },
  ],
  currency: [{ key: "coin", name: "Coin", value: 1 }],
  rarities: [{ key: "plain", name: "Plain", color: "#c8c8c8" }, { key: "fine", name: "Fine", color: "#4fc36b" }, { key: "storied", name: "Storied", color: "#f0a030" }],
  dice: { move: "2d6", fortune: "4dF", harm: "1d6", percentile: "1d100" },
  resolutions: [
    {
      key: "move", name: "Make a move", kind: "band-check",
      description: "2d6 + stat. 10+: full success. 7-9: success with a cost, a hard choice or a complication. 6-: miss, and the DM makes a move.",
      params: { dice: "2d6", bands: [
        { min: 12, label: "Critical", tone: "crit", text: "Success, and something extra." },
        { min: 10, max: 11, label: "Strong hit", tone: "success" },
        { min: 7, max: 9, label: "Weak hit", tone: "mixed", text: "Pick a cost or a complication." },
        { max: 6, label: "Miss", tone: "fail", text: "The DM makes a move." },
      ] },
    },
    {
      key: "fortune", name: "Fortune roll", kind: "band-check",
      description: "4dF + skill read on a ladder, for luck and long odds.",
      params: { dice: "4dF", bands: [
        { min: 5, label: "Legendary", tone: "crit" }, { min: 3, max: 4, label: "Great", tone: "success" },
        { min: 1, max: 2, label: "Good", tone: "success" }, { min: 0, max: 0, label: "Mediocre", tone: "mixed" },
        { max: -1, label: "Poor", tone: "fail" },
      ] },
    },
    {
      key: "percentile", name: "Percentile check", kind: "d100-under",
      description: "Roll under skill on d100. Half skill: hard success; a fifth: extreme. 01 is a critical; 100 (or 96+ under 50 skill) is a fumble. Bonus and penalty dice roll extra tens.",
      params: { extremeDivisor: 5, hardDivisor: 2, lowSkillThreshold: 50, fumbleLowSkill: 96, fumbleHigh: 100 },
    },
  ],
  items: STORY_GEAR,
  classes: STORY_CLASSES,
  turn: STORY_TURN,
  progression: STORY_PROGRESSION,
  bestiary: STORY_BESTIARY,
  lootTables: [
    { key: "chest-common", name: "Something useful", rolls: "1", entries: [{ weight: 3, coins: { coin: "2d6" } }, { weight: 3, item: "honey-cake", qty: "1d2" }, { weight: 2, item: "calming-tea" }, { weight: 1, item: "pepper-pouch" }, { weight: 1, item: "firefly-jar" }] },
    { key: "chest-rare", name: "Something storied", rolls: "1d2", entries: [{ weight: 3, coins: { coin: "4d6" } }, { weight: 2, item: "fine-blade" }, { weight: 1, item: "storied-cloak" }] },
  ],
  rules: [
    { id: "fiction", title: "Fiction first", category: "Core", body: "Say what your character does. If it is risky and uncertain, it is a move: roll. If not, it just happens." },
    { id: "harm", title: "Harm", category: "Core", body: "Harm runs 0 to 6. At 4 you are wounded, at 6 you are out of the scene. Armour takes that much off each blow." },
  ],
  npcFlavor: { tone: "character-driven adventure with heart" },
};
