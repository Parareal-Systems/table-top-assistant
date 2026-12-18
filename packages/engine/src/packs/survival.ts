// Frontier survival: ordinary people on a hard edge of somewhere, a camp that
// needs feeding, and a road that takes its toll. Rolls and fights are those of
// the d6 skirmish rules. What's new is the survival part (see survival.ts) and
// callings that are trades, not troops. All names and texts are our own.

import type { ClassDef, ConditionDef, ItemDef, MonsterDef, Ruleset, SkillDef, SurvivalDef, TurnRules, WeaponDef } from "../types.ts";
import { makeItem, packed } from "../character.ts";
import { fairDc, fitCondition, points, skillFor } from "../survival.ts";
import { GRIM_TURN } from "./grimdark-play.ts";
import { GRIMDARK } from "./grimdark.ts";

const SKILLS: SkillDef[] = [
  { key: "athletics", name: "Athletics", summary: "Climbing, hauling, and keeping going when you'd rather not." },
  { key: "awareness", name: "Awareness", summary: "Spotting tracks, weather, and what somebody isn't saying." },
  { key: "command", name: "Leadership", summary: "Keeping people calm, fair and moving." },
  { key: "medicine", name: "Medicine", summary: "Wounds, fevers, and knowing which of the two will kill first." },
  { key: "tech", name: "Engineering", summary: "Making old machines work, and new ones out of them." },
  { key: "stealth", name: "Stealth", summary: "Going past without being met." },
  { key: "lore", name: "Fieldcraft", summary: "What grows, what's safe to drink, and how to sleep outside." },
];

const CONDITIONS: ConditionDef[] = [
  { key: "hungry", name: "Hungry", summary: "−1 to Athletics and Leadership. Ends once you've eaten.", color: "#c99a4a", mods: { skills: { athletics: -1, command: -1 } } },
  { key: "dehydrated", name: "Dehydrated", summary: "−1 to every roll, and 1 wound for each day it goes on. Ends once you've had enough to drink.", color: "#4f9fc8", mods: { check: -1 }, harm: { every: "day", damage: "1" } },
  { key: "exhausted", name: "Exhausted", summary: "Slower, and −1 to Athletics and Awareness. A night somewhere safe ends it.", color: "#8d86b0", mods: { speed: -2, skills: { athletics: -1, awareness: -1 } }, rest: true },
  { key: "exposed", name: "Chilled through", summary: "On every journey, hold out (Fieldcraft 8) or lose 1 wound. A night somewhere safe ends it.", color: "#7fb7c9", harm: { every: "journey", damage: "1", skill: "lore", dc: 8 }, rest: true },
  { key: "infected", name: "Infected wound", summary: "Every day, hold out (Medicine 8) or lose 1 wound. It takes medicine.", color: "#8fae4a", harm: { every: "day", damage: "1", skill: "medicine", dc: 8 } },
  { key: "contaminated", name: "Contaminated", summary: "Something got into you. −1 to Medicine and Awareness until you're treated.", color: "#a7c04a", mods: { skills: { medicine: -1, awareness: -1 } } },
  { key: "overloaded", name: "Overloaded", summary: "You carry more than you can: much slower, and −2 to Athletics and Stealth. Put something down.", color: "#b5764a", mods: { speed: -3, skills: { athletics: -2, stealth: -2 } } },
];

const TURN: TurnRules = {
  ...GRIM_TURN,
  slots: [
    { key: "shoot", name: "Shoot", max: 1, summary: "Fire one weapon or throw something. One each turn.", color: "#e0a63c" },
    { key: "fight", name: "Fight", max: 1, summary: "Strike at somebody next to you. One each turn, even if you also shot.", color: "#d0584c" },
    { key: "order", name: "Quick action", max: 1, summary: "Something that takes a moment: a dressing, a warning, getting behind cover. One each turn.", color: "#4fb0a5" },
  ],
  common: GRIM_TURN.common.map((a) => ({
    ...a, ...({
      advance: { name: "Run", summary: "Run instead of shooting: move another D6 + 2 inches." },
      "dig-in": { name: "Take cover", icon: "🧱", summary: "Get behind whatever there is: you count as in cover until your next turn." },
      aim: { summary: "Stand still and breathe out: +1 to hit with your next attack. Only if you haven't moved, and then you can't." },
      "drag-up": { name: "Get them up", summary: "Help somebody next to you who's down back to their feet with 1 wound.", tip: "Leaving people behind is how places like yours end." },
    } as Record<string, object>)[a.key],
  })),
  shortRest: { name: "breather", summary: "Ten minutes out of the wind. Some abilities come back; wounds don't." },
  longRest: { name: "night's rest", summary: "Everybody sleeps, and a day goes by. At the camp you eat from the stores and wounds begin to heal. In the open you eat what's in your packs, and sleep badly." },
};

// ------------------------------------------------------------------ gear

const gun = (key: string, name: string, icon: string, value: string, description: string, range: number, profile: NonNullable<WeaponDef["profile"]>, bulk = 1): ItemDef => ({ key, name, icon, rarity: "standard", value, description, slot: "weapon", tags: ["weapon", "ranged"], weapon: { kind: "ranged", range, profile }, bulk });
const blade = (key: string, name: string, icon: string, value: string, description: string, profile: NonNullable<WeaponDef["profile"]>, bulk = 1): ItemDef => ({ key, name, icon, rarity: "standard", value, description, slot: "weapon", tags: ["weapon", "melee"], weapon: { kind: "melee", range: 1, profile }, bulk });

const ITEMS: ItemDef[] = [
  gun("sidearm", "Old sidearm", "🔫", "3 scrip", "It has been taken apart more often than it has been fired. One shot, Strength 4.", 12, { attacks: 1, skill: "BS", strength: 4, ap: 0, damage: 1, keywords: ["Pistol"] }),
  gun("hunting-rifle", "Hunting rifle", "🎯", "6 scrip", "One careful shot at up to 30 inches: Strength 5, armour piercing 1, 2 damage. Everybody hears it.", 30, { attacks: 1, skill: "BS", strength: 5, ap: -1, damage: 2 }, 2),
  gun("flare-gun", "Flare gun", "🎇", "3 scrip", "Meant for calling help. One shot, Strength 3, and it burns whatever it meets.", 12, { attacks: 1, skill: "BS", strength: 3, ap: -1, damage: 1, keywords: ["Ignores Cover"] }),
  blade("pipe-spear", "Pipe spear", "🔱", "1 scrip", "A length of pipe with an opinion. Two blows, Strength 4.", { attacks: 2, skill: "WS", strength: 4, ap: 0, damage: 1 }),
  blade("wrecking-bar", "Wrecking bar", "🔧", "2 scrip", "Opens crates, doors and arguments. Two blows, Strength 5.", { attacks: 2, skill: "WS", strength: 5, ap: 0, damage: 1 }),
  blade("work-knife", "Work knife", "🔪", "1 scrip", "For rope, bread and the worst of days. Two blows, Strength 3.", { attacks: 2, skill: "WS", strength: 3, ap: 0, damage: 1 }, 0.5),
  blade("plasma-cutter", "Plasma cutter", "🔥", "8 scrip", "Made for hull plates. One blow, Strength 8, armour piercing 3, 2 damage, and now and then it bites its owner.", { attacks: 1, skill: "WS", strength: 8, ap: -3, damage: 2, keywords: ["Hazardous"] }, 2),
  { key: "padded-coat", name: "Padded coat", icon: "🦺", rarity: "standard", value: "3 scrip", slot: "armour", description: "Three coats that became one. It's why your save is what it is.", tags: ["armour"] },
  { key: "storm-cloak", name: "Storm cloak", icon: "🧥", rarity: "standard", value: "3 scrip", slot: "worn", description: "Waxed, patched and heavier when wet. Worn, it helps against the weather, and at night in the open.", tags: ["gear", "weather"] },
  { key: "breather", name: "Breather", icon: "😷", rarity: "standard", value: "4 scrip", slot: "worn", mods: { "skill.lore": 1 }, description: "Keeps most of the air out that you don't want. +1 to Fieldcraft while worn.", tags: ["gear"] },
  { key: "field-glasses", name: "Field glasses", icon: "🔭", rarity: "master", value: "6 scrip", slot: "worn", mods: { "skill.awareness": 1 }, description: "One lens is cracked. The other one has saved lives. +1 to Awareness while worn.", tags: ["gear"] },
  { key: "big-pack", name: "Frame pack", icon: "🎒", rarity: "master", value: "8 scrip", slot: "worn", mods: { packRoom: 2 }, description: "Aluminium, straps and somebody else's name. Worn, it holds 2 more.", tags: ["gear"] },
  { key: "tool-roll", name: "Tool roll", icon: "🧰", rarity: "standard", value: "5 scrip", slot: "worn", mods: { "skill.tech": 1 }, description: "Everything has its loop, and most of them are full. +1 to Engineering while worn.", tags: ["gear"] },
  { key: "ration", name: "Ration", icon: "🥫", rarity: "standard", value: "1 scrip", bulk: 0.5, supply: { food: 1 }, description: "A day's food for one person on the road. At the camp it goes into the pot for everybody.", tags: ["food"] },
  { key: "water-bottle", name: "Water", icon: "💧", rarity: "standard", value: "1 scrip", bulk: 0.5, supply: { water: 1 }, description: "A day's clean water for one person on the road.", tags: ["water"] },
  { key: "fuel-can", name: "Fuel can", icon: "⛽", rarity: "standard", value: "3 scrip", bulk: 1, supply: { fuel: 1 }, description: "A night's heat for the whole camp. It sloshes when you try to be quiet.", tags: ["fuel"] },
  { key: "salvage", name: "Salvage", icon: "🔩", rarity: "standard", value: "1 scrip", bulk: 1, supply: { materials: 1 }, description: "Wire, plate, screws: next month's repairs.", tags: ["materials"] },
  { key: "medicine", name: "Medicine", icon: "💊", rarity: "standard", value: "5 scrip", bulk: 0.5, supply: { medicine: 1 }, description: "Cures an infected wound or whatever else got into you. One use. The camp would like it as well.", tags: ["consumable", "medical"], use: { key: "medicine", name: "Medicine", icon: "💊", slot: "order", target: "ally", range: 2, summary: "You or somebody within 2 inches is no longer infected or contaminated. One use.", effect: { cures: ["infected", "contaminated"] } } },
  { key: "dressing", name: "Field dressing", icon: "🩹", rarity: "standard", value: "2 scrip", bulk: 0.5, description: "Restores D3 wounds to you or somebody within 2 inches, even if they're down. One use.", tags: ["consumable", "medical"], use: { key: "dressing", name: "Field dressing", icon: "🩹", slot: "order", target: "ally", range: 2, summary: "Restore D3 wounds to yourself or somebody within 2 inches, even if they're down. One use.", effect: { heal: "1d3", revives: true } } },
  { key: "hot-drink", name: "Flask of something hot", icon: "☕", rarity: "standard", value: "1 scrip", bulk: 0.5, description: "Nobody asks what's in it. You're no longer chilled through or exhausted. One use.", tags: ["consumable"], use: { key: "hot-drink", name: "Something hot", icon: "☕", slot: "order", target: "ally", range: 1, summary: "You or somebody next to you is no longer chilled through or exhausted. One use.", effect: { cures: ["exposed", "exhausted"] } } },
  { key: "old-map", name: "Folded map", icon: "🗺", rarity: "master", value: "5 scrip", bulk: 0, description: "Older than the trouble. Somebody has marked a place and crossed it out again.", tags: ["lore"] },
  { key: "keepsake", name: "Keepsake", icon: "📿", rarity: "standard", value: "a promise", bulk: 0, description: "It weighs nothing, and nobody leaves it behind.", tags: ["gear"] },
];

// ------------------------------------------------------------------ callings

const all = SKILLS.map((s) => s.key), once = (max: number[]) => ({ max, recharge: "long" as const });
const second = (recommended: string[]) => ({ key: "knack", title: "A second trade", kind: "skill" as const, pick: 1, recommended, help: "One more thing you're good at: +2 on its rolls. Pick what nobody else in the group covers." });
const food = [{ item: "ration" }, { item: "water-bottle" }], base = { M: 6, T: 4, Sv: 5, invuln: 0, W: 5, Ld: 7, OC: 1, BS: 4, WS: 4, fnp: 0 };

const CALLINGS: ClassDef[] = [
  {
    key: "leader", name: "Organiser", icon: "🧭", difficulty: "easy", tagline: "Somebody has to count the tins.", summary: "Keeps people fed, calm and going the same way.",
    play: "Call the shots for whoever has the best one, and talk before anybody shoots.", base: { ...base, Ld: 6 }, skills: { pick: 2, from: all, recommended: ["command", "awareness"] },
    kit: [{ item: "sidearm", equipped: true }, { item: "padded-coat", equipped: true }, { item: "storm-cloak", equipped: true }, ...food, { item: "hot-drink" }], coins: { scrip: 4 },
    levels: [
      { level: 1, features: [{ key: "steady", name: "Steady now", summary: "Twice per fight, an ally re-rolls missed hits on the next attack.", resources: [{ key: "steady", name: "Steady now", summary: "A word at the right moment.", max: [2, 2, 3, 3], recharge: "fight" }], actions: [{ key: "steady", name: "Steady now", icon: "📣", slot: "order", target: "ally", range: 12, cost: { resource: "steady", amount: 1 }, summary: "You or an ally within 12 inches re-rolls missed hits on the next attack.", effect: { status: { key: "steadied", name: "Steadied", summary: "Re-roll missed hits on the next attack.", ends: "next-attack", mods: { rerollHits: "fails" } } } }] }] },
      { level: 2, features: [{ key: "seasoned", name: "Seasoned", summary: "+1 wound.", mods: { W: 1 } }], choices: [second(["lore", "medicine"])] },
      { level: 3, features: [{ key: "respected", name: "Respected", summary: "+2 to Leadership.", mods: { "skill.command": 2 } }] },
      { level: 4, features: [{ key: "tough", name: "Hard to kill", summary: "+2 wounds.", mods: { W: 2 } }] },
    ],
  },
  {
    key: "scout", name: "Scout", icon: "🥾", difficulty: "easy", tagline: "Been there. Wouldn't stay.", summary: "Finds the way, sees trouble first, and goes round it.",
    play: "Stay at the edge, take aim, and move when something notices you.", base: { ...base, M: 7, BS: 3 }, skills: { pick: 2, from: all, recommended: ["awareness", "stealth"] },
    kit: [{ item: "sidearm", equipped: true }, { item: "work-knife", equipped: true }, { item: "storm-cloak", equipped: true }, { item: "field-glasses", equipped: true }, ...food, { item: "ration" }], coins: { scrip: 2 },
    levels: [
      { level: 1, features: [{ key: "light-feet", name: "Light feet", summary: "+1 to Stealth.", mods: { "skill.stealth": 1 } }] },
      { level: 2, features: [{ key: "seasoned", name: "Seasoned", summary: "+1 wound.", mods: { W: 1 } }], choices: [second(["lore", "athletics"])] },
      { level: 3, features: [{ key: "quick", name: "Quick", summary: "+1 inch of movement, and +1 to Awareness.", mods: { M: 1, "skill.awareness": 1 } }] },
      { level: 4, features: [{ key: "dead-eye", name: "Dead eye", summary: "One more shot with every ranged weapon.", mods: { extraShots: 1 } }] },
    ],
  },
  {
    key: "medic", name: "Medic", icon: "✚", difficulty: "medium", tagline: "Hold still. No, really.", summary: "Keeps a bad day from being somebody's last.",
    play: "Stay close, patch whoever is worst off, and save the medicine for fevers.", base: { ...base, Ld: 6 }, skills: { pick: 2, from: all, recommended: ["medicine", "lore"] },
    kit: [{ item: "sidearm", equipped: true }, { item: "padded-coat", equipped: true }, { item: "storm-cloak", equipped: true }, { item: "dressing", qty: 2 }, { item: "medicine" }, ...food], coins: { scrip: 3 },
    levels: [
      { level: 1, features: [{ key: "patch", name: "Patch up", summary: "Twice a day, restore D3 wounds to somebody next to you.", resources: [{ key: "patch", name: "Patches", summary: "Clean bandages, boiled each night.", ...once([2, 2, 3, 4]) }], actions: [{ key: "patch", name: "Patch up", icon: "✚", slot: "order", target: "ally", range: 2, cost: { resource: "patch", amount: 1 }, summary: "Restore D3 wounds to yourself or somebody within 2 inches, even if they're down.", effect: { heal: "1d3", revives: true } }] }] },
      { level: 2, features: [{ key: "seasoned", name: "Seasoned", summary: "+1 wound.", mods: { W: 1 } }], choices: [second(["awareness", "command"])] },
      { level: 3, features: [{ key: "clean-hands", name: "Clean hands", summary: "Once a day, cure an infection or whatever else got into somebody, without medicine.", resources: [{ key: "clean-hands", name: "Clean hands", summary: "Hot water and patience.", ...once([0, 0, 1, 2]) }], actions: [{ key: "clean-hands", name: "Clean hands", icon: "🫧", slot: "order", target: "ally", range: 2, cost: { resource: "clean-hands", amount: 1 }, summary: "You or somebody within 2 inches is no longer infected or contaminated.", effect: { cures: ["infected", "contaminated"] } }] }] },
      { level: 4, features: [{ key: "unflinching", name: "Unflinching", summary: "+2 wounds.", mods: { W: 2 } }] },
    ],
  },
  {
    key: "mechanic", name: "Mechanic", icon: "🔧", difficulty: "easy", tagline: "It's not broken. It's resting.", summary: "Opens what's shut, mends what isn't, and carries the tools for both.",
    play: "Get close, hit it with something heavy, and look at what's left for parts.", base: { ...base, T: 5, W: 6, WS: 3 }, skills: { pick: 2, from: all, recommended: ["tech", "athletics"] },
    kit: [{ item: "wrecking-bar", equipped: true }, { item: "padded-coat", equipped: true }, { item: "tool-roll", equipped: true }, ...food, { item: "salvage" }], coins: { scrip: 2 },
    levels: [
      { level: 1, features: [{ key: "strong-back", name: "Strong back", summary: "Your pack holds 2 more.", mods: { packRoom: 2 } }] },
      { level: 2, features: [{ key: "seasoned", name: "Seasoned", summary: "+1 wound.", mods: { W: 1 } }], choices: [second(["lore", "awareness"])] },
      { level: 3, features: [{ key: "heavy-hand", name: "Heavy hand", summary: "+1 Strength with melee weapons.", mods: { meleeStrength: 1 } }] },
      { level: 4, features: [{ key: "stubborn", name: "Stubborn", summary: "+1 wound, and ignore each wound on a 6.", mods: { W: 1, fnp: 6 } }] },
    ],
  },
  {
    key: "hunter", name: "Hunter", icon: "🏹", difficulty: "easy", tagline: "Knows when not to shoot.", summary: "Brings home meat, and people.",
    play: "Find a clear view, stand still, and make the one shot count.", base: { ...base, BS: 3, T: 4 }, skills: { pick: 2, from: all, recommended: ["lore", "awareness"] },
    kit: [{ item: "hunting-rifle", equipped: true }, { item: "work-knife", equipped: true }, { item: "storm-cloak", equipped: true }, ...food], coins: { scrip: 2 },
    levels: [
      { level: 1, features: [{ key: "mark", name: "Wait for it", summary: "Twice per fight, your next attack re-rolls every miss.", resources: [{ key: "mark", name: "Wait for it", summary: "The moment before.", max: [2, 2, 2, 3], recharge: "fight" }], actions: [{ key: "mark", name: "Wait for it", icon: "🎯", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "mark", amount: 1 }, summary: "Your next attack re-rolls every miss.", effect: { status: { key: "waiting", name: "Waiting for it", summary: "Re-roll missed hits on the next attack.", ends: "next-attack", mods: { rerollHits: "fails" } }, statusOn: "self" } }] }] },
      { level: 2, features: [{ key: "seasoned", name: "Seasoned", summary: "+1 wound.", mods: { W: 1 } }], choices: [second(["stealth", "athletics"])] },
      { level: 3, features: [{ key: "woodwise", name: "At home outside", summary: "+2 to Fieldcraft.", mods: { "skill.lore": 2 } }] },
      { level: 4, features: [{ key: "second-shot", name: "Second shot", summary: "One more shot with every ranged weapon.", mods: { extraShots: 1 } }] },
    ],
  },
];

// ------------------------------------------------------------------ what's out there

const BEASTS: MonsterDef[] = [
  { key: "ridge-stalker", name: "Ridge Stalker", color: "#8d9b74", xp: 1, maxHp: 3, summary: "Lean, grey and patient. It follows for hours and tries whoever walks last.", tags: ["beast"], stats: { M: 8, T: 3, Sv: 6 }, attacks: [{ name: "Claws", kind: "melee", range: 1, profile: { attacks: 2, skill: 4, strength: 4, ap: 0, damage: 1 } }] },
  { key: "dust-swarm", name: "Dust Swarm", color: "#b09a6a", xp: 1, maxHp: 2, summary: "Thousands of small dry things that all want the water in you.", tags: ["beast"], stats: { M: 6, T: 2, Sv: 7 }, attacks: [{ name: "Bites", kind: "melee", range: 1, profile: { attacks: 4, skill: 5, strength: 3, ap: 0, damage: 1 } }] },
  { key: "scavenger", name: "Desperate Scavenger", color: "#82766a", xp: 1, maxHp: 3, summary: "Somebody whose camp didn't make it. They'd rather not shoot, and they will.", tags: ["human"], stats: { M: 6, T: 4, Sv: 6 }, attacks: [{ name: "Scrap pistol", kind: "ranged", range: 12, profile: { attacks: 1, skill: 4, strength: 4, ap: 0, damage: 1 } }, { name: "Knife", kind: "melee", range: 1, profile: { attacks: 1, skill: 4, strength: 4, ap: 0, damage: 1 } }] },
  { key: "stray-machine", name: "Stray Machine", color: "#9c9b8c", xp: 2, maxHp: 5, summary: "It still has its orders, and you aren't in them.", tags: ["machine"], stats: { M: 5, T: 5, Sv: 4 }, attacks: [{ name: "Arc welder", kind: "ranged", range: 12, profile: { attacks: 1, skill: 4, strength: 5, ap: -1, damage: 1 } }, { name: "Grab arm", kind: "melee", range: 1, profile: { attacks: 2, skill: 4, strength: 5, ap: 0, damage: 1 } }] },
];

export const FRONTIER: SurvivalDef = {
  camp: "The camp", people: 12,
  supplies: [
    { key: "food", name: "Food", icon: "🥫", start: 30, daily: "ceil(people / 4) - 2 * built_grow_beds", each: 1, summary: "What's in the pot. Everything is stretched here: a day's food for one on the road feeds four at home.", short: { condition: "hungry", text: "The pot is scraped before everybody has had some.", change: { morale: -1 } } },
    { key: "water", name: "Water", icon: "💧", start: 30, daily: "ceil(people / 4) - 4 * built_filter_bank", each: 1, summary: "Clean enough to drink.", short: { condition: "dehydrated", text: "The tap coughs and runs dry.", change: { morale: -1 } } },
    { key: "fuel", name: "Fuel", icon: "⛽", start: 8, daily: "1", summary: "For the heaters and the lamps.", short: { condition: "exposed", text: "The heaters go out, one after another.", change: { morale: -1 } } },
    { key: "medicine", name: "Medicine", icon: "💊", start: 2, summary: "For what doesn't get better by itself." },
    { key: "materials", name: "Materials", icon: "🔩", start: 4, summary: "Whatever can be made into something else." },
  ],
  tracks: [
    { key: "morale", name: "Morale", icon: "🕯", start: 6, max: 10, good: true, summary: "Whether people still think this will work.", end: { text: "In the morning there are empty beds. Two people have packed what was theirs and gone.", change: { people: -2 }, to: 3 } },
    { key: "threat", name: "Threat", icon: "👁", start: 0, max: 3, resets: "map", summary: "How much of what's out here knows about you. Noise raises it. It starts over somewhere else.", end: { text: "You've been heard. Something is on its way, and it isn't slow.", to: 1 } },
  ],
  builds: [
    { key: "grow-beds", name: "Grow beds", icon: "🌱", summary: "The camp needs 2 food a day less.", cost: { materials: 3, water: 5 }, change: { morale: 1 } },
    { key: "filter-bank", name: "Filter bank", icon: "🚰", summary: "Makes 4 water a day.", cost: { materials: 3, fuel: 1 }, change: { morale: 1 } },
    { key: "workshop", name: "Workshop", icon: "🛠", summary: "Better things can be made here.", cost: { materials: 4 } },
    { key: "infirmary", name: "Infirmary", icon: "🛏", summary: "Two people who were too ill to work are on their feet again.", cost: { materials: 2, medicine: 2 }, change: { people: 2, morale: 1 } },
  ],
  recipes: [
    { key: "pack-ration", item: "ration", cost: { food: 1 }, summary: "From the stores, for the road." },
    { key: "fill-bottle", item: "water-bottle", cost: { water: 1 }, summary: "From the tank, for the road." },
    { key: "take-medicine", item: "medicine", cost: { medicine: 1 }, summary: "From the cabinet." },
    { key: "make-dressing", item: "dressing", cost: { materials: 1 }, summary: "Boiled cloth and clean hands." },
    { key: "make-cloak", item: "storm-cloak", cost: { materials: 2 }, needs: "workshop" },
    { key: "make-pack", item: "big-pack", cost: { materials: 3 }, needs: "workshop" },
  ],
  carry: { slots: "5 + packRoom", over: "overloaded" },
  weather: { die: "1d6", on: 2, gear: "weather", events: [
    { text: "The wind turns, and the cold comes with it.", skill: "lore", dc: 8, condition: "exposed" },
    { text: "Rain, then sleet, then no way to tell.", skill: "athletics", dc: 8, condition: "exposed" },
    { text: "Dust hides the road, and you walk most of it twice.", skill: "awareness", dc: 8, condition: "exhausted" },
  ] },
  nights: { safe: "1d3", open: { skill: "lore", dc: 7, condition: "exhausted", gear: "weather" } },
};

export const SURVIVAL: Ruleset = {
  ...structuredClone(GRIMDARK),
  id: "survival-d6", name: "Frontier Survival d6", version: "1.0.0", style: "wargame",
  description: "Ordinary people keeping a camp alive: food, water and fuel run down every day, packs fill up, weather and wounds wear you out, and what you bring home decides what comes next. 2d6 rolls, and quick, dangerous d6 fights when talking fails.",
  stats: structuredClone(GRIMDARK.stats.filter((s) => s.group === "Profile")).concat([{ key: "packRoom", name: "Extra room in the pack", type: "number", default: 0, group: "Profile", help: "Added to the 5 that everybody can carry." }]),
  skills: SKILLS, conditions: CONDITIONS, currency: [{ key: "scrip", name: "Scrip", value: 1 }], items: ITEMS, classes: CALLINGS.map((c) => ({ ...c, base: { ...c.base, packRoom: 0 } })), turn: TURN, bestiary: BEASTS, powers: [],
  progression: { levelName: "Standing", xpName: "Experience", xp: [0, 4, 10, 18], hp: { kind: "stat", stat: "W" }, hpName: "Wounds", skillBonus: 2 },
  lootTables: [
    { key: "chest-common", name: "Somebody's stash", rolls: "1d2", entries: [
      { weight: 4, item: "ration", qty: "1d3" }, { weight: 4, item: "water-bottle", qty: "1d3" }, { weight: 4, item: "salvage", qty: "1d2" }, { weight: 2, item: "fuel-can" }, { weight: 2, item: "dressing" }, { weight: 1, item: "medicine" }, { weight: 2, item: "hot-drink" }, { weight: 2, coins: { scrip: "1d4" } }, { weight: 1, item: "keepsake" },
    ] },
    { key: "chest-rare", name: "Sealed locker", rolls: "2", unique: true, entries: [
      { weight: 2, item: "medicine", qty: "1d2" }, { weight: 2, item: "fuel-can", qty: "1d2" }, { weight: 1, item: "big-pack" }, { weight: 1, item: "field-glasses" }, { weight: 1, item: "hunting-rifle" }, { weight: 1, item: "plasma-cutter" }, { weight: 1, item: "old-map" }, { weight: 2, coins: { scrip: "2d4" } }, { weight: 2, table: "chest-common" },
    ] },
  ],
  rules: [
    { id: "rolls", title: "Rolling", category: "Core", body: "Roll 2D6, add 2 if you're trained, take off what hunger, thirst and the rest cost you, and meet the number. Easy 6, fair 8, hard 10." },
    { id: "days", title: "Days", category: "Survival", body: "A night's rest brings the next day. The camp uses its stores whether you're there or not. At the camp you eat from them. On the road everybody needs a ration and water out of their own pack; who has some left shares." },
    { id: "short", title: "Going without", category: "Survival", body: "When something runs out at the camp, morale drops, and you go hungry, thirsty or cold until there is enough again. Thirst costs a wound for every day it goes on." },
    { id: "packs", title: "Packs", category: "Survival", body: "A pack holds 5. Most things take 1, food, water and small things a half, long guns and heavy tools 2. What you wear takes none. Carry more, and you're slow and clumsy until you put something down." },
    { id: "road", title: "The road", category: "Survival", body: "On every journey roll a D6. On a 1 or 2 the weather turns, and whoever fails a roll suffers for it. A storm cloak helps: roll three dice and keep the best two." },
    { id: "healing", title: "Healing", category: "Survival", body: "Wounds heal slowly: D3 for a night at the camp, none in the open. Dressings and medics do better. An infected wound gets worse until somebody has medicine for it." },
    { id: "camp", title: "The camp", category: "Camp", body: "What you bring home goes into the stores. With materials you can build what makes tomorrow easier, and make things for the road." },
    { id: "threat", title: "Threat", category: "Survival", body: "Noise raises it: shots, forced doors, running machines. At 3 something comes. It starts over in another place." },
    ...structuredClone(GRIMDARK.rules.filter((r) => r.category === "Combat")),
  ],
  npcFlavor: { tone: "grounded frontier survival: worn tools, hard weather, small kindnesses, people who count everything", roles: ["cook", "water keeper", "mechanic", "lookout", "trader", "midwife", "teacher without a school"] },
  survival: FRONTIER,
};

/** Room in a pack, in rules that never counted: everybody can carry what their calling starts with, and a bit more. */
function roomIn(rs: Ruleset): string {
  const kits = (rs.classes ?? []).map((c) => packed(rs, { inventory: c.kit.map((k) => ({ ...makeItem(rs, k.item, k.qty ?? 1), equipped: k.equipped })) })), strong = rs.abilities.some((a) => a.key === "str");
  return `${Math.max(8, ...kits.map((n) => Math.ceil(n) + (strong ? 3 : 2)))}${strong ? " + str_mod" : ""} + packRoom`;
}

/** Survival for rules that had none: ours, as far as these rules know its skills, with the conditions and things it needs. */
export function withSurvival(rs: Ruleset): Ruleset {
  const s = structuredClone(SURVIVAL.survival!), any = skillFor(rs, undefined), dc = fairDc(rs);
  const kept = SURVIVAL.items.filter((i) => i.supply || s.recipes!.some((r) => r.item === i.key));
  // what's said about them has to be true here as well
  const reach = 2 * rs.grid.cellDistance, hp = rs.progression?.hpName ?? "HP", say = (x: string, skill?: string) => x.replace(/\(\w+ \d+\)/, () => `(${[...rs.skills, ...rs.abilities].find((k) => k.key === skill)?.name ?? "a roll"} ${dc})`).replace(/\b1 wound\b/g, points(rs, 1)).replace(/\bD3 wounds\b/g, `D3 ${/^[A-Z]+$/.test(hp) ? hp : hp.toLowerCase()}`).replace(/within \d+ inches/g, `within ${reach} ${rs.grid.unit === "in" ? "inches" : rs.grid.unit}`);
  const conditions = structuredClone(SURVIVAL.conditions).filter((c) => !rs.conditions.some((x) => x.key === c.key)).map((c) => { const f = fitCondition(rs, c), harm = f.harm && { ...f.harm, ...(f.harm.skill ? { dc } : {}) }; return { ...f, summary: say(f.summary, harm?.skill), harm }; });
  s.weather!.events = any ? s.weather!.events.map((e) => ({ ...e, skill: skillFor(rs, e.skill)!, dc })) : [];
  s.nights = { open: any ? { ...s.nights!.open, skill: skillFor(rs, s.nights!.open!.skill), dc } : undefined };
  s.carry = { ...s.carry!, slots: roomIn(rs) };
  // something quick on their own turn: what has the same name here, or the last thing there is that isn't an answer to somebody else's
  const slots = rs.turn?.slots ?? [], quick = (slot: string) => slots.find((t) => t.key === slot)?.key ?? slots.filter((t) => t.key !== "reaction").at(-1)?.key ?? "free";
  const items = structuredClone(kept).filter((i) => !rs.items.some((x) => x.key === i.key)).map((i) => ({ ...i, ...(i.description ? { description: say(i.description) } : {}), ...(i.use ? { use: { ...i.use, slot: quick(i.use.slot), ...(i.use.range ? { range: i.use.range * rs.grid.cellDistance } : {}), summary: say(i.use.summary) } } : {}) }));
  const room = SURVIVAL.stats.find((x) => x.key === "packRoom")!, has = rs.stats.some((x) => x.key === room.key);
  return {
    ...rs, survival: s, conditions: [...rs.conditions, ...conditions], items: [...rs.items, ...items],
    stats: has ? rs.stats : [...rs.stats, { ...room, help: "Added to what everybody can carry." }], classes: rs.classes?.map((c) => ({ ...c, base: { packRoom: 0, ...c.base } })),
  };
}
