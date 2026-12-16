// A generic grim-future d6 skirmish rule set: buckets of d6, a hit roll against
// the attacker's skill, a wound roll comparing Strength with Toughness, a save
// worsened by armour penetration, then damage model by model. The mechanics are
// the ones popular d6 wargames share, written in our own words. No faction,
// unit or datasheet from any published game is included: import your own.

import type { Ruleset } from "../types.ts";
import { DEFAULT_WOUND_TABLE } from "../rules.ts";
import { GRIM_BESTIARY, GRIM_CLASSES, GRIM_GEAR, GRIM_PROGRESSION, GRIM_SKILLS, GRIM_TURN } from "./grimdark-play.ts";

export const GRIMDARK: Ruleset = {
  id: "grimdark-d6",
  name: "Grimdark d6 Skirmish",
  version: "2.1.0",
  style: "wargame",
  description: "Squad-level battles in a grim far future. Hit, wound, save, damage with buckets of d6, weapon keywords, objectives and deployment zones on an inch-scale table. Bring your own army lists.",
  license: "Original rules text for this tool. Mechanics only; no third-party names or unit data.",
  grid: { type: "hex", cellDistance: 1, unit: "in" },
  abilities: [],
  stats: [
    { key: "M", name: "Move (in)", type: "number", default: 6, group: "Profile" },
    { key: "BS", name: "Shooting (hits on x+)", type: "number", default: 4, group: "Profile", help: "Roll this or more on a d6 to hit with a gun. Lower is better." },
    { key: "WS", name: "Melee (hits on x+)", type: "number", default: 4, group: "Profile", help: "Roll this or more on a d6 to hit up close. Lower is better." },
    { key: "T", name: "Toughness", type: "number", default: 4, group: "Profile" },
    { key: "Sv", name: "Save (x+)", type: "number", default: 4, group: "Profile" },
    { key: "invuln", name: "Invulnerable save (x+)", type: "number", default: 0, group: "Profile" },
    { key: "W", name: "Wounds", type: "number", default: 1, group: "Profile" },
    { key: "Ld", name: "Leadership (x+ on 2d6)", type: "number", default: 7, group: "Profile" },
    { key: "OC", name: "Objective control", type: "number", default: 1, group: "Profile" },
    { key: "fnp", name: "Feel no pain (x+)", type: "number", default: 0, group: "Profile" },
    { key: "models", name: "Models in unit", type: "number", default: 5, group: "Unit" },
    { key: "points", name: "Points", type: "number", default: 0, group: "Unit" },
    { key: "weapons", name: "Weapons (A, skill, S, AP, D, keywords)", type: "text", default: "", group: "Unit" },
    { key: "keywords", name: "Unit keywords", type: "list", default: [], group: "Unit" },
  ],
  skills: GRIM_SKILLS,
  damageTypes: [{ key: "normal", name: "Damage" }, { key: "mortal", name: "Mortal (no saves)", color: "#ff5050" }],
  conditions: [
    { key: "battle-shocked", name: "Battle-shocked", summary: "Failed a leadership test: objective control 0 and can't use tactical abilities until its next command phase." },
    { key: "engaged", name: "Engaged", summary: "Within 1 inch of an enemy: can't shoot except with pistols, and fights in the fight phase." },
    { key: "advanced", name: "Advanced", summary: "Moved an extra D6 inches: can't charge and can only shoot assault weapons." },
    { key: "fell-back", name: "Fell back", summary: "Left combat this turn: can't shoot or charge." },
    { key: "stationary", name: "Remained stationary", summary: "Did not move: heavy weapons get +1 to hit." },
  ],
  currency: [{ key: "req", name: "Requisition", value: 1 }],
  rarities: [
    { key: "standard", name: "Standard issue", color: "#c8c8c8" },
    { key: "master", name: "Master-crafted", color: "#4f8fe8" },
    { key: "relic", name: "Relic", color: "#f0a030" },
  ],
  dice: { "advance": "1d6", "charge": "2d6", "battle-shock": "2d6", "hit pool": "10d6>=4", "deep strike": "1d6" },
  resolutions: [
    {
      key: "shoot", name: "Shooting attack", kind: "d6-pool-attack",
      description: "Roll to hit (skill+), to wound (Strength against Toughness), the target saves (save worsened by AP, or its invulnerable save), then damage is applied one model at a time; damage beyond a model's wounds is lost. Unmodified 6s to hit and wound are criticals, unmodified 1s always fail, and hit and wound modifiers never go past +1 or -1.",
      params: { woundTable: DEFAULT_WOUND_TABLE, critHitOn: 6, critWoundOn: 6, modifierCap: 1, coverMode: "hit", coverBonus: 1, coverMinSave: 3, hazardousOn: 2 },
    },
    {
      key: "fight", name: "Melee attack", kind: "d6-pool-attack",
      description: "As shooting, using weapon skill. Lance weapons get +1 to wound on the charge.",
      params: { woundTable: DEFAULT_WOUND_TABLE, critHitOn: 6, critWoundOn: 6, modifierCap: 1, coverMode: "none", coverBonus: 0, coverMinSave: 3, hazardousOn: 2 },
    },
    {
      key: "skill-test", name: "Skill test", kind: "d20-check",
      description: "Roll 2D6, +2 if you're trained, and meet the target number. Easy 6, fair 8, hard 10.",
      params: { dice: "2d6", advantageDice: "3d6kh2", disadvantageDice: "3d6kl2" },
    },
    {
      key: "battle-shock", name: "Leadership test", kind: "d20-check",
      description: "Roll 2D6: equal or beat the unit's Leadership value or it is battle-shocked.",
      params: { dice: "2d6", advantageDice: "3d6kh2", disadvantageDice: "3d6kl2" },
    },
  ],
  keywords: [
    { key: "sustained hits", name: "Sustained Hits X", summary: "A critical hit scores X extra hits." },
    { key: "lethal hits", name: "Lethal Hits", summary: "A critical hit wounds automatically, no wound roll." },
    { key: "devastating wounds", name: "Devastating Wounds", summary: "A critical wound can't be saved at all, not even by an invulnerable save." },
    { key: "twin-linked", name: "Twin-linked", summary: "Re-roll the wound roll." },
    { key: "torrent", name: "Torrent", summary: "Hits automatically." },
    { key: "blast", name: "Blast", summary: "+1 attack for every five models in the target unit." },
    { key: "rapid fire", name: "Rapid Fire X", summary: "+X attacks at half range." },
    { key: "melta", name: "Melta X", summary: "+X damage at half range." },
    { key: "heavy", name: "Heavy", summary: "+1 to hit if the unit moved no more than 3 inches (tick 'Remained stationary')." },
    { key: "lance", name: "Lance", summary: "+1 to wound if the unit charged this turn." },
    { key: "ignores cover", name: "Ignores Cover", summary: "The target gets no benefit from cover." },
    { key: "anti", name: "Anti-KEYWORD N+", summary: "Against a target with KEYWORD, an unmodified wound roll of N+ is a critical wound." },
    { key: "hazardous", name: "Hazardous", summary: "After attacking, roll a D6: on a 1 or 2 (the resolution's hazardousOn) the bearer suffers the hazard." },
  ],
  items: GRIM_GEAR,
  classes: GRIM_CLASSES,
  turn: GRIM_TURN,
  progression: GRIM_PROGRESSION,
  bestiary: GRIM_BESTIARY,
  lootTables: [
    { key: "chest-common", name: "Supply crate", rolls: "1d2", entries: [
      { weight: 5, coins: { req: "1d6" } }, { weight: 3, item: "ammo-crate" }, { weight: 3, item: "medi-pack" },
      { weight: 2, item: "frag-cache" }, { weight: 3, item: "stim", qty: "1d2" }, { weight: 2, item: "frag-grenade", qty: "1d2" }, { weight: 1, item: "krak-charge" }, { weight: 1, item: "auspex" }, { weight: 1, item: "data-slate" },
    ] },
    { key: "chest-rare", name: "Sealed reliquary", rolls: "2", unique: true, entries: [
      { weight: 4, coins: { req: "2d6+2" } }, { weight: 2, item: "relic-blade" }, { weight: 2, item: "void-shard" }, { weight: 2, item: "plasma-caster" }, { weight: 2, item: "officers-sash" },
      { weight: 2, item: "auspex" }, { weight: 2, item: "data-slate" }, { weight: 2, table: "chest-common" },
    ] },
  ],
  rules: [
    { id: "turn", title: "Turn sequence", category: "Core", body: "Each player's turn: Command (gain command points, take leadership tests for units below half strength), Movement, Shooting, Charge, Fight. Then the other player takes theirs." },
    { id: "wound", title: "Wound roll", category: "Combat", body: "Strength at least double Toughness: 2+. Greater: 3+. Equal: 4+. Lower: 5+. Half or less: 6+." },
    { id: "saves", title: "Saves", category: "Combat", body: "Add the AP (a negative number) to the save roll: AP -2 turns a 3+ save into a 5+. An invulnerable save ignores AP; use whichever is better. A 1 always fails." },
    { id: "cover", title: "Cover", category: "Combat", body: "Shooting at a unit in or behind area terrain makes the attacker's hit skill 1 worse (a 3+ becomes a 4+). This is a change to the skill, so it is not limited by the +1/-1 cap on roll modifiers. Prefer the older rule, +1 to the armour save? Set the shoot resolution's coverMode to \"save\"." },
    { id: "objectives", title: "Objectives", category: "Mission", body: "A player controls an objective when the summed objective control of their models within 3 inches is higher than the opponent's." },
  ],
  npcFlavor: { tone: "grim gothic far future, industrial decay, zealotry and dark humour" },
};
