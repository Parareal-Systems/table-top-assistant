// What makes the grim far-future rule set playable: four kinds of trooper, their
// gear, foes and how a turn works. All names, ranks and lore are our own.

import type { ActionDef, ClassDef, ItemDef, MonsterDef, Progression, SkillDef, StatusDef, TurnRules, WeaponDef } from "../types.ts";

export const GRIM_SKILLS: SkillDef[] = [
  { key: "athletics", name: "Athletics", summary: "Climbing, hauling, running under fire." },
  { key: "awareness", name: "Awareness", summary: "Spotting movement, mines and lies." },
  { key: "command", name: "Command", summary: "Getting frightened people to do what's needed." },
  { key: "medicine", name: "Field medicine", summary: "Keeping people alive, and telling what killed them." },
  { key: "tech", name: "Rites of machinery", summary: "Waking, mending and persuading old machines." },
  { key: "stealth", name: "Stealth", summary: "Not being where they're shooting." },
  { key: "lore", name: "War lore", summary: "Old regiments, old wars, old oaths." },
];

const COVER: StatusDef = { key: "dug-in", name: "Dug in", summary: "Counts as in cover: harder to hit at range.", ends: "turn-start", mods: { cover: true } };

export const GRIM_TURN: TurnRules = {
  slots: [
    { key: "shoot", name: "Shoot", max: 1, summary: "Fire one weapon, or throw a grenade. One each turn.", color: "#e0a63c" },
    { key: "fight", name: "Fight", max: 1, summary: "Strike at a foe next to you. One each turn, even if you also shot.", color: "#d0584c" },
    { key: "order", name: "Order", max: 1, summary: "Something quick: an order, a stim, digging in, reloading. One each turn.", color: "#4fb0a5" },
  ],
  moveStat: "M",
  moveName: "Move",
  opportunityAttacks: false,
  downed: "out",
  resolution: { melee: "fight", ranged: "shoot", check: "skill-test" },
  initiative: "1d6",
  common: [
    { key: "advance", name: "Advance", icon: "💨", slot: "shoot", target: "self", summary: "Run instead of shooting: move another D6 + 2 inches.", tip: "To reach cover, or to get into arm's length.", effect: { move: "1d6+2" } },
    { key: "dig-in", name: "Dig in", icon: "🪖", slot: "order", target: "self", summary: "Press yourself into the dirt: you count as in cover until your next turn.", tip: "Do this every turn you have nothing better to do with your order.", effect: { status: COVER, statusOn: "self" } },
    { key: "aim", name: "Take aim", icon: "🎯", slot: "order", target: "self", stationary: true, summary: "Stand still and breathe out: +1 to hit with your next attack. Only if you haven't moved, and then you can't.", tip: "Worth it when you're already in a good spot.", effect: { status: { key: "aiming", name: "Aiming", summary: "+1 to hit.", ends: "next-attack", thisTurn: true, mods: { hitMod: 1 } }, statusOn: "self" } },
    { key: "drag-up", name: "Get up, trooper", icon: "🤝", slot: "fight", target: "ally", range: 1, summary: "Drag a fallen comrade next to you back to their feet with 1 wound.", tip: "Nobody gets left behind.", effect: { revives: true } },
  ],
  shortRest: { name: "breather", summary: "Ten minutes behind cover: some abilities come back." },
  longRest: { name: "resupply", summary: "Hot food, fresh charge packs and a medic: all wounds and abilities come back." },
};

export const GRIM_PROGRESSION: Progression = { levelName: "Rank", xpName: "Renown", xp: [0, 4, 10, 18], hp: { kind: "stat", stat: "W" }, hpName: "Wounds", skillBonus: 2 };

// ------------------------------------------------------------------ classes

const command = (max: number[]): NonNullable<ClassDef["levels"][0]["features"]>[0] => ({ key: "command-points", name: "Command points", summary: "Spent on orders. They come back for each fight.", resources: [{ key: "cp", name: "Command points", summary: "Spend them to give orders in a fight.", max, recharge: "fight" }] });
const trained = (recommended: string[]) => ({ key: "drill", title: "Cross-training", kind: "skill" as const, pick: 1, recommended, help: "One more skill you're good at: +2 on its tests. Pick something nobody else in the squad covers." });

const SERGEANT: ClassDef = {
  key: "sergeant", name: "Line Sergeant", icon: "🎖", difficulty: "easy",
  tagline: "First over the top, last back.",
  summary: "A steady all-rounder who makes everyone around them better.",
  play: "Give an order to whoever has the best shot, then shoot, then fight if someone is in reach.",
  base: { M: 6, T: 4, Sv: 4, invuln: 0, W: 6, Ld: 6, OC: 2, BS: 3, WS: 3, fnp: 0 },
  skills: { pick: 2, from: GRIM_SKILLS.map((s) => s.key), recommended: ["command", "awareness"] },
  kit: [{ item: "bolt-carbine", equipped: true }, { item: "trench-blade", equipped: true }, { item: "flak-plate", equipped: true }, { item: "frag-grenade", qty: 2 }, { item: "stim" }, { item: "ration-tin", qty: 2 }],
  coins: { req: 3 },
  levels: [
    { level: 1, features: [command([2, 2, 3, 3]), { key: "orders", name: "Orders", summary: "Spend a command point to make an ally shoot straighter.", actions: [
      { key: "order-fire", name: "Order: pick your targets!", icon: "📣", slot: "order", target: "ally", range: 12, cost: { resource: "cp", amount: 1 }, summary: "You or an ally within 12 inches re-rolls missed hits on the next attack. Costs a command point.", tip: "Give it to whoever fires the most shots.", effect: { status: { key: "ordered-fire", name: "Picked targets", summary: "Re-roll missed hits on the next attack.", ends: "next-attack", mods: { rerollHits: "fails" } } } },
    ] }] },
    { level: 2, features: [{ key: "hold-line", name: "Hold the line!", summary: "A new order that hardens a comrade.", actions: [
      { key: "order-hold", name: "Order: hold the line!", icon: "🛡", slot: "order", target: "ally", range: 12, cost: { resource: "cp", amount: 1 }, summary: "You or an ally shrugs off each wound on a 5 or 6 until your next turn. Costs a command point.", effect: { status: { key: "holding", name: "Holding the line", summary: "Ignore each wound on a 5+.", ends: "source-turn-start", mods: { fnp: 5 } } } }] }],
      choices: [{ key: "style", title: "How you lead", kind: "feature", pick: 1, recommended: ["veteran"], help: "What has the war made of you?", options: [
        { key: "veteran", name: "Scarred veteran", summary: "+2 wounds.", why: "You'll last longer. Never a wrong choice.", recommended: true, mods: { W: 2 } },
        { key: "duellist", name: "Trench duellist", summary: "One more blow with melee weapons: +1 Strength in melee.", why: "If you like getting close.", mods: { meleeStrength: 1 } },
      ] }] },
    { level: 3, features: [{ key: "volley", name: "Double volley", summary: "Once per fight, shoot twice in a turn.", resources: [{ key: "volley", name: "Double volley", summary: "One extra shooting attack.", max: [0, 0, 1, 1], recharge: "fight" }], actions: [{ key: "volley", name: "Double volley", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "volley", amount: 1 }, summary: "Shoot once more this turn. Once per fight.", tip: "Save it for the biggest thing on the field.", effect: { grant: { slot: "shoot", amount: 1 } } }] }], choices: [trained(["tech"])] },
    { level: 4, features: [{ key: "iron-will", name: "Iron will", summary: "A 5+ invulnerable save: some shots just don't take you.", mods: { "invuln": 5 } }, { key: "tough", name: "Hard to kill", summary: "+1 wound.", mods: { W: 1 } }] },
  ],
};

const MARKSMAN: ClassDef = {
  key: "marksman", name: "Marksman", icon: "🎯", difficulty: "easy",
  tagline: "One breath, one shot, one less.",
  summary: "Deadly at long range, and fragile up close.",
  play: "Find a spot with a clear view, take aim, and shoot. Move only when something gets near.",
  base: { M: 6, T: 3, Sv: 5, invuln: 0, W: 5, Ld: 7, OC: 1, BS: 2, WS: 4, fnp: 0 },
  skills: { pick: 2, from: GRIM_SKILLS.map((s) => s.key), recommended: ["stealth", "awareness"] },
  kit: [{ item: "long-las", equipped: true }, { item: "service-pistol", equipped: true }, { item: "trench-blade", equipped: true }, { item: "camo-cloak", equipped: true }, { item: "stim" }, { item: "ration-tin", qty: 2 }],
  coins: { req: 4 },
  levels: [
    { level: 1, features: [{ key: "kill-shot", name: "Kill shot", summary: "Twice per fight, mark a target: your next attack on it re-rolls every miss.", resources: [{ key: "kill-shot", name: "Kill shots", summary: "Re-roll misses against a marked target.", max: [2, 2, 2, 3], recharge: "fight" }], actions: [{ key: "kill-shot", name: "Kill shot", icon: "☠", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "kill-shot", amount: 1 }, summary: "Re-roll missed hits on your next attack this turn. Twice per fight.", tip: "Together with Take aim, you hardly ever miss.", effect: { status: { key: "kill-shot", name: "Kill shot", summary: "Re-roll missed hits.", ends: "next-attack", thisTurn: true, mods: { rerollHits: "fails" } }, statusOn: "self" } }] }] },
    { level: 2, features: [{ key: "ghost", name: "Ghost step", summary: "+1 inch of movement.", mods: { M: 1 } }], choices: [{ key: "style", title: "How you hunt", kind: "feature", pick: 1, recommended: ["steady"], help: "Every marksman finds their own way to stay alive.", options: [
      { key: "steady", name: "Double tap", summary: "One more shot with every ranged weapon.", why: "Simply more damage.", recommended: true, mods: { extraShots: 1 } },
      { key: "shadow", name: "Shadow", summary: "+2 to Stealth tests and +1 wound.", why: "If you scout ahead of the squad.", mods: { "skill.stealth": 2, W: 1 } },
    ] }] },
    { level: 3, features: [{ key: "tougher", name: "Seasoned", summary: "+1 wound.", mods: { W: 1 } }], choices: [trained(["tech", "lore"])] },
    { level: 4, features: [{ key: "quick-hands", name: "Two in the air", summary: "Once per fight, shoot twice in a turn.", resources: [{ key: "volley", name: "Two in the air", summary: "One extra shooting attack.", max: [0, 0, 0, 1], recharge: "fight" }], actions: [{ key: "volley", name: "Two in the air", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "volley", amount: 1 }, summary: "Shoot once more this turn. Once per fight.", effect: { grant: { slot: "shoot", amount: 1 } } }] }] },
  ],
};

const MEDIC: ClassDef = {
  key: "medic", name: "Field Medic", icon: "✚", difficulty: "medium",
  tagline: "They can all still walk. Mostly.",
  summary: "Keeps the squad on its feet, and shoots back when there's time.",
  play: "Stay close behind the others. Patch whoever is worst off with your order, and shoot with what's left of your turn.",
  base: { M: 6, T: 4, Sv: 4, invuln: 0, W: 5, Ld: 6, OC: 1, BS: 3, WS: 4, fnp: 0 },
  skills: { pick: 2, from: GRIM_SKILLS.map((s) => s.key), recommended: ["medicine", "lore"] },
  kit: [{ item: "bolt-carbine", equipped: true }, { item: "bone-saw", equipped: true }, { item: "flak-plate", equipped: true }, { item: "medi-pack", qty: 2 }, { item: "stim", qty: 2 }, { item: "ration-tin", qty: 2 }],
  coins: { req: 3 },
  levels: [
    { level: 1, features: [{ key: "patch", name: "Patch up", summary: "Three times per fight, restore D3 + 1 wounds to someone next to you.", resources: [{ key: "patch", name: "Patches", summary: "Dressings ready to hand. They're restocked between fights.", max: [3, 3, 4, 4], recharge: "fight" }], actions: [{ key: "patch", name: "Patch up", icon: "✚", slot: "order", target: "ally", range: 2, cost: { resource: "patch", amount: 1 }, summary: "Restore D3 + 1 wounds to yourself or someone within 2 inches, even if they're down.", tip: "Get the fallen up first.", effect: { heal: "1d3+1" } }] }] },
    { level: 2, features: [], choices: [{ key: "style", title: "Your calling", kind: "feature", pick: 1, recommended: ["chirurgeon"], help: "What kind of medic are you?", options: [
      { key: "chirurgeon", name: "Chirurgeon", summary: "One more patch per fight.", why: "More of what you're best at.", recommended: true, mods: { "uses.patch": 1 } },
      { key: "combat", name: "Combat medic", summary: "+1 wound and one more shot with ranged weapons.", why: "If the squad already stays alive and needs firepower.", mods: { W: 1, extraShots: 1 } },
    ] }] },
    { level: 3, features: [{ key: "combat-drugs", name: "Combat drugs", summary: "Once per fight, dose an ally so each wound is ignored on a 5 or 6.", resources: [{ key: "drugs", name: "Combat drugs", summary: "One dose per fight.", max: [0, 0, 1, 2], recharge: "fight" }], actions: [{ key: "drugs", name: "Combat drugs", icon: "💉", slot: "order", target: "ally", range: 2, cost: { resource: "drugs", amount: 1 }, summary: "Until the fight ends, they ignore each wound on a 5 or 6.", effect: { status: { key: "drugged", name: "Dosed", summary: "Ignore each wound on a 5+.", ends: "fight", mods: { fnp: 5 } } } }] }], choices: [trained(["tech", "awareness"])] },
    { level: 4, features: [{ key: "unflinching", name: "Unflinching", summary: "+2 wounds.", mods: { W: 2 } }] },
  ],
};

const BREACHER: ClassDef = {
  key: "breacher", name: "Breacher", icon: "🔨", difficulty: "easy",
  tagline: "Doors are a suggestion.",
  summary: "Slow, armoured, and terrible at arm's length.",
  play: "Get close. Scattergun first, hammer second, every turn. Let the others worry about the far side of the field.",
  base: { M: 5, T: 5, Sv: 3, invuln: 0, W: 7, Ld: 7, OC: 2, BS: 4, WS: 3, fnp: 0 },
  skills: { pick: 2, from: GRIM_SKILLS.map((s) => s.key), recommended: ["athletics", "tech"] },
  kit: [{ item: "scattergun", equipped: true }, { item: "breach-hammer", equipped: true }, { item: "siege-plate", equipped: true }, { item: "krak-charge" }, { item: "stim" }, { item: "ration-tin", qty: 2 }],
  coins: { req: 2 },
  levels: [
    { level: 1, features: [{ key: "charge", name: "Charge!", summary: "Twice per fight, cover ground fast.", resources: [{ key: "charge", name: "Charges", summary: "Bursts of speed.", max: [2, 2, 3, 3], recharge: "fight" }], actions: [{ key: "charge", name: "Charge!", icon: "🐂", slot: "order", target: "self", cost: { resource: "charge", amount: 1 }, summary: "Move another 2D6 inches and hit harder: +1 to hit with your next attack.", tip: "Straight into the nearest foe.", effect: { move: "2d6", status: { key: "charging", name: "Charging", summary: "+1 to hit.", ends: "next-attack", thisTurn: true, mods: { hitMod: 1 } }, statusOn: "self" } }] }] },
    { level: 2, features: [], choices: [{ key: "style", title: "What you're known for", kind: "feature", pick: 1, recommended: ["bulwark"], help: "Harder to kill, or harder to stop?", options: [
      { key: "bulwark", name: "Bulwark", summary: "+2 wounds.", why: "You'll be drawing the fire anyway.", recommended: true, mods: { W: 2 } },
      { key: "wrecker", name: "Wrecker", summary: "+1 Strength in melee.", why: "For things with thick hides.", mods: { meleeStrength: 1 } },
    ] }] },
    { level: 3, features: [{ key: "again", name: "And again!", summary: "Once per fight, fight twice in a turn.", resources: [{ key: "again", name: "And again!", summary: "One extra melee attack.", max: [0, 0, 1, 1], recharge: "fight" }], actions: [{ key: "again", name: "And again!", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "again", amount: 1 }, summary: "Fight once more this turn. Once per fight.", effect: { grant: { slot: "fight", amount: 1 } } }] }], choices: [trained(["command"])] },
    { level: 4, features: [{ key: "unstoppable", name: "Unstoppable", summary: "Ignore each wound on a 6, and +1 wound.", mods: { fnp: 6, W: 1 } }] },
  ],
};

const GUNNER: ClassDef = {
  key: "gunner", name: "Heavy Gunner", icon: "🔩", difficulty: "easy",
  tagline: "Somebody has to carry it.",
  summary: "More shots than anyone else, and slow to move with them.",
  play: "Pick a spot, dig in or take aim, and keep firing.",
  base: { M: 5, T: 4, Sv: 4, invuln: 0, W: 6, Ld: 7, OC: 1, BS: 4, WS: 4, fnp: 0 },
  skills: { pick: 2, from: GRIM_SKILLS.map((s) => s.key), recommended: ["athletics", "lore"] },
  kit: [{ item: "heavy-stubber", equipped: true }, { item: "trench-blade", equipped: true }, { item: "flak-plate", equipped: true }, { item: "stim" }, { item: "ration-tin", qty: 2 }],
  coins: { req: 1 },
  levels: [
    { level: 1, features: [{ key: "suppress", name: "Suppressing fire", summary: "Twice per fight, pin a foe down.", resources: [{ key: "suppress", name: "Suppressing fire", summary: "Pin a foe.", max: [2, 2, 3, 3], recharge: "fight" }], actions: [{ key: "suppress", name: "Suppressing fire", icon: "🌧", slot: "order", target: "foe", range: 30, cost: { resource: "suppress", amount: 1 }, summary: "A foe within 30 inches keeps its head down: -1 to hit and 3 inches slower on its next turn.", tip: "Use it on the one that scares you most.", effect: { status: { key: "suppressed", name: "Suppressed", summary: "-1 to hit, 3 inches slower.", ends: "turn-end", bad: true, mods: { hitMod: -1, speed: -3 } } } }] }] },
    { level: 2, features: [{ key: "belt", name: "Fresh belt", summary: "One more shot with every ranged weapon.", mods: { extraShots: 1 } }] },
    { level: 3, features: [{ key: "stubborn", name: "Stubborn", summary: "+2 wounds.", mods: { W: 2 } }], choices: [trained(["awareness"])] },
    { level: 4, features: [{ key: "volley", name: "Burn the barrel", summary: "Once per fight, shoot twice in a turn.", resources: [{ key: "volley", name: "Burn the barrel", summary: "One extra shooting attack.", max: [0, 0, 0, 1], recharge: "fight" }], actions: [{ key: "volley", name: "Burn the barrel", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "volley", amount: 1 }, summary: "Shoot once more this turn. Once per fight.", effect: { grant: { slot: "shoot", amount: 1 } } }] }] },
  ],
};

export const GRIM_CLASSES: ClassDef[] = [SERGEANT, MARKSMAN, MEDIC, BREACHER, GUNNER];

// ------------------------------------------------------------------ gear

const gun = (key: string, name: string, icon: string, rarity: string, value: string, description: string, w: Partial<WeaponDef> & { profile: NonNullable<WeaponDef["profile"]> }): ItemDef => ({ key, name, icon, rarity, value, description, slot: "weapon", tags: ["weapon", w.kind ?? "ranged"], weapon: { kind: "ranged", range: 24, ...w } });
const grenade = (key: string, name: string, icon: string, summary: string, profile: NonNullable<ActionDef["effect"]["profile"]>, radius: number): ActionDef => ({ key, name, icon, slot: "shoot", target: "point", range: 8, area: { radius }, summary, tip: "It doesn't care who is standing there.", effect: { profile } });

export const GRIM_GEAR: ItemDef[] = [
  gun("bolt-carbine", "Bolt carbine", "🔫", "standard", "3 req", "The infantry's workhorse: 2 shots, and a third within 12 inches. Strength 4, armour piercing 1.", { range: 24, profile: { attacks: 2, skill: "BS", strength: 4, ap: -1, damage: 1, keywords: ["Rapid Fire 1"] } }),
  gun("long-las", "Long-las", "🔭", "standard", "5 req", "A rifle as tall as its owner. One shot at up to 36 inches that goes through most things: Strength 5, armour piercing 2, 2 damage.", { range: 36, profile: { attacks: 1, skill: "BS", strength: 5, ap: -2, damage: 2, keywords: ["Ignores Cover"] } }),
  gun("service-pistol", "Service pistol", "🔫", "standard", "1 req", "The only gun that works with someone's hands around your throat. 1 shot, Strength 4.", { range: 12, profile: { attacks: 1, skill: "BS", strength: 4, ap: 0, damage: 1, keywords: ["Pistol"] } }),
  gun("scattergun", "Trench scattergun", "💥", "standard", "3 req", "Three shots of hot iron, best inside 12 inches. Strength 4, and it can't miss a barn.", { range: 12, profile: { attacks: 3, skill: "BS", strength: 4, ap: 0, damage: 1, keywords: ["Sustained Hits 1"] } }),
  gun("heavy-stubber", "Heavy stubber", "🔩", "standard", "6 req", "Belt-fed and bad-tempered. Four shots at up to 30 inches, Strength 5.", { range: 30, profile: { attacks: 4, skill: "BS", strength: 5, ap: 0, damage: 1, keywords: ["Heavy"] } }),
  gun("plasma-caster", "Bottled-sun caster", "☀", "master", "12 req", "Holds a very small, very angry star. 1 shot, Strength 8, armour piercing 3, 2 damage.", { range: 18, profile: { attacks: 1, skill: "BS", strength: 8, ap: -3, damage: 2 } }),
  gun("trench-blade", "Trench blade", "🗡", "standard", "1 req", "Sharpened entrenching steel. 2 blows, Strength 4.", { kind: "melee", range: 1, profile: { attacks: 2, skill: "WS", strength: 4, ap: 0, damage: 1 } }),
  gun("bone-saw", "Bone saw", "🪚", "standard", "1 req", "Meant for other things. 2 blows, Strength 4.", { kind: "melee", range: 1, profile: { attacks: 2, skill: "WS", strength: 4, ap: 0, damage: 1 } }),
  gun("breach-hammer", "Breach hammer", "🔨", "standard", "4 req", "Opens bulkheads, and whoever is behind them. 2 blows, Strength 7, armour piercing 2, 2 damage.", { kind: "melee", range: 1, profile: { attacks: 2, skill: "WS", strength: 7, ap: -2, damage: 2 } }),
  gun("relic-blade", "Relic blade of a forgotten order", "⚔", "relic", "25 req", "The order's name has been filed off. Somebody was ashamed, or afraid. 4 blows, Strength 5, armour piercing 2, 2 damage.", { kind: "melee", range: 1, profile: { attacks: 4, skill: "WS", strength: 5, ap: -2, damage: 2 } }),
  { key: "flak-plate", name: "Flak plate", icon: "🦺", rarity: "standard", value: "2 req", slot: "armour", description: "Layered plates over a padded coat. It's why your save is what it is: wear it.", tags: ["armour"] },
  { key: "siege-plate", name: "Siege plate", icon: "🛡", rarity: "standard", value: "6 req", slot: "armour", description: "A walking bunker door. Heavy, hot, and why you're still here.", tags: ["armour"] },
  { key: "camo-cloak", name: "Cinder cloak", icon: "🧥", rarity: "standard", value: "3 req", slot: "worn", mods: { "skill.stealth": 1 }, description: "Ash-grey weave that drinks the light. +1 to Stealth tests.", tags: ["gear"] },
  { key: "void-shard", name: "Humming void shard", icon: "🔷", rarity: "relic", value: "30 req", slot: "worn", mods: { "set.invuln": 5 }, description: "Wear it and bullets sometimes arrive somewhere else. A 5+ invulnerable save, which armour piercing doesn't touch.", tags: ["relic"] },
  { key: "officers-sash", name: "Officer's sash", icon: "🎗", rarity: "master", value: "8 req", slot: "worn", mods: { "skill.command": 1, W: 1 }, description: "Red once. People stand straighter around it. +1 wound and +1 to Command tests.", tags: ["gear"] },
  { key: "auspex", name: "Battered auspex", icon: "📟", rarity: "master", value: "8 req", slot: "worn", mods: { "skill.awareness": 2 }, description: "It pings when something breathes. +2 to Awareness tests while worn.", tags: ["gear"] },
  { key: "medi-pack", name: "Field medi-pack", icon: "🩹", rarity: "standard", value: "2 req", description: "Dressings, clamps and a prayer card. Restores D3 + 1 wounds to you or someone within 2 inches, even if they're down. One use.", tags: ["consumable"], use: { key: "medi-pack", name: "Field medi-pack", icon: "🩹", slot: "order", target: "ally", range: 2, summary: "Restore D3 + 1 wounds to yourself or someone within 2 inches. One use.", effect: { heal: "1d3+1" } } },
  { key: "stim", name: "Stim", icon: "💉", rarity: "standard", value: "1 req", description: "Your heart will complain later. Restores 2 wounds, as your order for the turn. One use.", tags: ["consumable"], use: { key: "stim", name: "Stim", icon: "💉", slot: "order", target: "self", summary: "Restore 2 wounds to yourself. One use.", effect: { heal: "2" } } },
  { key: "frag-grenade", name: "Frag grenade", icon: "💣", rarity: "standard", value: "1 req", description: "Pull, count, throw up to 8 inches. D3 + 1 attacks at Strength 4 on everyone within 2 inches, friends too. One use.", tags: ["consumable"], use: grenade("frag-grenade", "Frag grenade", "💣", "Throw up to 8 inches: D3 + 1 attacks at Strength 4 on everyone within 2 inches of where it lands. One use.", { attacks: "1d3+1", strength: 4, ap: 0, damage: 1 }, 2) },
  { key: "krak-charge", name: "Krak charge", icon: "🧨", rarity: "standard", value: "3 req", description: "For armour, doors and large mistakes. One attack at Strength 9, armour piercing 3, D3 + 1 damage, within 8 inches. One use.", tags: ["consumable"], use: { key: "krak-charge", name: "Krak charge", icon: "🧨", slot: "shoot", target: "foe", range: 8, summary: "One attack at Strength 9, armour piercing 3, D3 + 1 damage. One use.", effect: { profile: { attacks: 1, strength: 9, ap: -3, damage: "1d3+1" } } } },
  { key: "frag-cache", name: "Grenade cache", icon: "📦", rarity: "standard", value: "4 req", description: "A crate with the good kind of rattle. One big blast: 2D3 attacks at Strength 4 on everyone within 3 inches of where you lob it. One use.", tags: ["consumable"], use: grenade("frag-cache", "Grenade cache", "📦", "Lob the lot: 2D3 attacks at Strength 4 on everyone within 3 inches. One use.", { attacks: "2d3", strength: 4, ap: 0, damage: 1 }, 3) },
  { key: "ammo-crate", name: "Ammunition crate", icon: "🧱", rarity: "standard", value: "2 req", description: "Blessed, oiled and counted twice. Re-roll missed hits on your next attack. One use.", tags: ["consumable"], use: { key: "ammo-crate", name: "Fresh ammunition", icon: "🧱", slot: "order", target: "ally", range: 2, summary: "You or someone within 2 inches re-rolls missed hits on the next attack. One use.", effect: { status: { key: "fresh-ammo", name: "Fresh ammunition", summary: "Re-roll missed hits.", ends: "next-attack", mods: { rerollHits: "fails" } } } } },
  { key: "data-slate", name: "Encrypted data-slate", icon: "📱", rarity: "master", value: "5 req", description: "Coordinates to something worth finding, if you can find someone to read them.", tags: ["lore"] },
  { key: "ration-tin", name: "Ration tin", icon: "🥫", rarity: "standard", value: "a favour", description: "Grey paste. The label says \"meat\" with the quotation marks.", tags: ["gear"] },
];

// ------------------------------------------------------------------ foes

export const GRIM_BESTIARY: MonsterDef[] = [
  { key: "reaver", name: "Ash Reaver", art: "reaver", color: "#a8553c", xp: 1, maxHp: 2, summary: "Deserters who went out into the ash and came back as something else.", tags: ["infantry"],
    stats: { M: 6, T: 4, Sv: 5 }, attacks: [
      { name: "Autogun", kind: "ranged", range: 24, profile: { attacks: 2, skill: 4, strength: 4, ap: 0, damage: 1 } },
      { name: "Hooked blade", kind: "melee", range: 1, profile: { attacks: 2, skill: 4, strength: 4, ap: 0, damage: 1 } }] },
  { key: "rust-hound", name: "Rust Hound", art: "rust-hound", color: "#b0743a", xp: 1, maxHp: 3, summary: "A mine-dog the war forgot to switch off. Fast, and all teeth.", tags: ["beast"],
    stats: { M: 9, T: 3, Sv: 5 }, attacks: [{ name: "Grinder jaws", kind: "melee", range: 1, profile: { attacks: 3, skill: 4, strength: 4, ap: -1, damage: 1 } }] },
];
