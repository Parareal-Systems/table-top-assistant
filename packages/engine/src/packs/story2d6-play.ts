// What makes the storybook rule set playable: four playbooks for small animals
// on a long road, their things, and the shapes in the wood. Our own text.
// Threats can be driven off or calmed: both take the fight out of them.

import type { ActionDef, ClassDef, ItemDef, MonsterDef, Progression, StatusDef, TurnRules, WeaponDef } from "../types.ts";

const INSPIRED: StatusDef = { key: "inspired", name: "Inspired", summary: "+1 to your next roll against a threat.", ends: "next-attack", mods: { rollBonus: 1 } };
const soothe = (name: string, stat: string, harm: number, range: number, summary: string, tip?: string): ActionDef => ({ key: "soothe", name, icon: "🎶", slot: "act", target: "foe", range, summary, ...(tip ? { tip } : {}), tags: ["soothe"], effect: { stat, harm } });

export const STORY_TURN: TurnRules = {
  slots: [
    { key: "act", name: "Big thing", max: 1, summary: "The main thing you do this turn: strike, sing, throw, help. Usually a roll.", color: "#e0a63c" },
    { key: "quick", name: "Small thing", max: 1, summary: "Something quick alongside it: a bite of something, a brave word, ducking behind a stone.", color: "#4fb0a5" },
  ],
  moveStat: "pace",
  moveName: "Steps",
  opportunityAttacks: false,
  downed: "out",
  resolution: { melee: "move", ranged: "move", check: "move" },
  initiative: "1d6",
  common: [
    soothe("Talk it down", "heart", 1, 4, "Speak softly to something frightening within 4 steps. Roll 2d6 + Heart: on a 7 or more some of the fight goes out of it.", "Works as well as hitting it, and nobody gets bitten on a weak hit."),
    { key: "scurry", name: "Scurry", icon: "💨", slot: "quick", target: "self", summary: "Move 3 steps further this turn.", effect: { move: "3" } },
    { key: "duck", name: "Duck behind something", icon: "🍄", slot: "quick", target: "self", summary: "Until your next turn, anything that comes at you rolls at -1.", tip: "When you can't think of anything better.", effect: { status: { key: "ducking", name: "Ducking", summary: "Threats roll at -1 against you.", ends: "turn-start", mods: { attacked: "disadvantage" } }, statusOn: "self" } },
    { key: "cheer", name: "Cheer a friend on", icon: "📣", slot: "act", target: "ally", range: 6, summary: "A friend within 6 steps gets back up if they're down, or gains +1 to their next roll.", tip: "The way to get a friend back on their feet.", effect: { revives: true, status: INSPIRED } },
  ],
  longRest: { name: "night by the fire", summary: "A safe place, something hot and a story: all your pluck comes back." },
  shortRest: { name: "sit-down", summary: "A few minutes on a mossy stone: some of your tricks come back." },
};

export const STORY_PROGRESSION: Progression = { levelName: "Chapter", xpName: "Experience", xp: [0, 4, 9, 15], hp: { kind: "stat", stat: "pluck" }, hpName: "Pluck", maxScore: 3 };

const grow = (recommended: string[]) => ({ key: "grow", title: "Grow a little", kind: "ability" as const, pick: 1, from: ["might", "grace", "wits", "heart", "spirit"], recommended, help: "One of your five sides gets +1, which counts on every roll you make with it. None goes above +3. Choose what you roll most, or what you wish you could do." });

const KNIGHT: ClassDef = {
  key: "knight-errant", name: "Knight-Errant", icon: "🛡", difficulty: "easy",
  tagline: "Very small. Very brave.",
  summary: "You stand between your friends and whatever is coming, with a needle and a bottle-cap shield.",
  play: "Step up to the threat and strike. Use Stand Fast when a friend is in trouble.",
  base: { might: 2, grace: 0, wits: 0, heart: 1, spirit: 1, pluck: 7, armour: 0, pace: 5 },
  kit: [{ item: "needle-sword", equipped: true }, { item: "cap-shield", equipped: true }, { item: "honey-cake", qty: 2 }, { item: "keepsake" }], coins: { coin: 5 },
  levels: [
    { level: 1, features: [{ key: "stand-fast", name: "Stand Fast", summary: "Twice per scene, put yourself in front of a friend.", resources: [{ key: "stand-fast", name: "Stand Fast", summary: "Shield a friend.", max: [2, 2, 3, 3], recharge: "fight" }], actions: [{ key: "stand-fast", name: "Stand Fast", icon: "🛡", slot: "quick", target: "ally", range: 3, cost: { resource: "stand-fast", amount: 1 }, summary: "Until your next turn, a friend within 3 steps (or you) takes 1 less harm from every blow.", effect: { status: { key: "guarded", name: "Guarded", summary: "1 less harm from every blow.", ends: "source-turn-start", mods: { soak: 1 } } } }] }] },
    { level: 2, features: [], choices: [{ key: "vow", title: "Your vow", kind: "feature", pick: 1, recommended: ["gentle"], help: "What did you promise, and to whom?", options: [
      { key: "gentle", name: "To protect the small", summary: "+2 pluck.", why: "You can stand in front for longer.", recommended: true, mods: { pluck: 2 } },
      { key: "dragon", name: "To face the dragon", summary: "Your blows do 1 more harm.", why: "Things run away sooner.", mods: { harm: 1 } },
    ] }] },
    { level: 3, features: [], choices: [grow(["might", "heart"])] },
    { level: 4, features: [{ key: "storied", name: "They tell stories about you", summary: "Once per scene, do two big things in one turn.", resources: [{ key: "encore", name: "Storied", summary: "One more big thing.", max: "1", recharge: "fight" }], actions: [{ key: "encore", name: "Like in the stories", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "encore", amount: 1 }, summary: "Do one more big thing this turn. Once per scene.", effect: { grant: { slot: "act", amount: 1 } } }] }] },
  ],
};

const WAYFINDER: ClassDef = {
  key: "wayfinder", name: "Wayfinder", icon: "🧭", difficulty: "easy",
  tagline: "Never lost. Sometimes late.",
  summary: "Quick paws, a sling, and an eye for the path nobody else sees.",
  play: "Stay a few steps back and use your sling. Read the Ground first, then every friend does better.",
  base: { might: 0, grace: 2, wits: 1, heart: 1, spirit: 0, pluck: 6, armour: 0, pace: 7 },
  kit: [{ item: "river-sling", equipped: true }, { item: "thorn-knife", equipped: true }, { item: "reed-coat", equipped: true }, { item: "honey-cake", qty: 2 }, { item: "wax-map" }], coins: { coin: 6 },
  levels: [
    { level: 1, features: [{ key: "read-ground", name: "Read the Ground", summary: "Twice per scene, spot a threat's weak side.", resources: [{ key: "read-ground", name: "Read the Ground", summary: "Spot a weakness.", max: [2, 2, 3, 3], recharge: "fight" }], actions: [{ key: "read-ground", name: "Read the Ground", icon: "👣", slot: "quick", target: "foe", range: 12, cost: { resource: "read-ground", amount: 1 }, summary: "Point out a weakness: the next roll anyone makes against that threat gets +1.", effect: { status: { key: "read", name: "Weak side found", summary: "The next roll against it gets +1.", ends: "next-attacked", bad: true, mods: { attacked: "advantage" } } } }] }] },
    { level: 2, features: [], choices: [{ key: "road", title: "Roads you've walked", kind: "feature", pick: 1, recommended: ["river"], help: "Where did you learn to travel?", options: [
      { key: "river", name: "The long river", summary: "+1 step and +1 pluck.", why: "A bit of everything.", recommended: true, mods: { pace: 1, pluck: 1 } },
      { key: "high", name: "The high crags", summary: "Your throws and blows do 1 more harm.", why: "Things run away sooner.", mods: { harm: 1 } },
    ] }] },
    { level: 3, features: [], choices: [grow(["grace", "wits"])] },
    { level: 4, features: [{ key: "shortcut", name: "I know a shortcut", summary: "Once per scene, be somewhere else.", resources: [{ key: "shortcut", name: "Shortcut", summary: "Appear elsewhere.", max: "1", recharge: "fight" }], actions: [{ key: "shortcut", name: "I know a shortcut", icon: "🚪", slot: "quick", target: "point", range: 10, cost: { resource: "shortcut", amount: 1 }, summary: "Turn up at any free spot within 10 steps. Once per scene.", effect: { teleport: 10 } }] }] },
  ],
};

const HEARTHWITCH: ClassDef = {
  key: "hearthwitch", name: "Hearthwitch", icon: "🍵", difficulty: "medium",
  tagline: "Tea first. Then magic.",
  summary: "Little magics of kettle, herb and lantern. Best at mending friends and calming frightened things.",
  play: "Put the Kettle On for whoever is worst off, and sing to the rest.",
  base: { might: 0, grace: 0, wits: 1, heart: 1, spirit: 2, pluck: 6, armour: 0, pace: 5 },
  kit: [{ item: "ember-ladle", equipped: true }, { item: "herb-satchel" }, { item: "honey-cake", qty: 2 }, { item: "calming-tea", qty: 2 }], coins: { coin: 4 },
  levels: [
    { level: 1, features: [{ key: "kettle", name: "Put the Kettle On", summary: "Three times per scene, give a friend their pluck back.", resources: [{ key: "kettle", name: "Cups of tea", summary: "Each restores 2 pluck.", max: [3, 3, 4, 4], recharge: "fight" }], actions: [{ key: "kettle", name: "Put the Kettle On", icon: "🫖", slot: "quick", target: "ally", range: 4, cost: { resource: "kettle", amount: 1 }, summary: "You or a friend within 4 steps gets 2 pluck back, even if they're down.", tip: "It's only a small thing, so you can still sing.", effect: { heal: "2" } }] },
      { key: "lullaby", name: "Lantern Lullaby", summary: "You calm things with Spirit, from further away.", actions: [{ ...soothe("Lantern Lullaby", "spirit", 2, 8, "Sing to a threat within 8 steps. Roll 2d6 + Spirit: on a 7 or more, 2 harm's worth of the fight goes out of it.", "Your best move against nearly everything."), key: "lullaby" }] }] },
    { level: 2, features: [], choices: [{ key: "charm", title: "A new charm", kind: "feature", pick: 1, recommended: ["bigger-pot"], help: "Something your grandmother wrote in the margin.", options: [
      { key: "bigger-pot", name: "A bigger pot", summary: "Two more cups of tea per scene.", why: "More of what your friends need.", recommended: true, mods: { "uses.kettle": 2 } },
      { key: "ward", name: "Salt on the step", summary: "+1 armour.", why: "If things keep reaching you.", mods: { soak: 1 } },
    ] }] },
    { level: 3, features: [], choices: [grow(["spirit", "heart"])] },
    { level: 4, features: [{ key: "great-hush", name: "The Great Hush", summary: "Once per scene, everything listens.", resources: [{ key: "great-hush", name: "The Great Hush", summary: "Every threat near you falters.", max: "1", recharge: "fight" }], actions: [{ key: "great-hush", name: "The Great Hush", icon: "🌙", slot: "quick", target: "self", area: { radius: 8, foesOnly: true }, cost: { resource: "great-hush", amount: 1 }, summary: "Every threat within 8 steps loses its next turn. Once per scene.", effect: { status: { key: "hushed", name: "Listening", summary: "Loses its next turn.", ends: "turn-end", bad: true, mods: { noActions: true } } } }] }] },
  ],
};

const TRICKSTER: ClassDef = {
  key: "trickster", name: "Trickster", icon: "🃏", difficulty: "medium",
  tagline: "It was like that when I got here.",
  summary: "Too quick to catch and too charming to blame. You win by making things look the other way.",
  play: "Misdirect first, then do something clever while it's confused.",
  base: { might: 0, grace: 2, wits: 2, heart: 0, spirit: 0, pluck: 5, armour: 0, pace: 7 },
  kit: [{ item: "thorn-knife", equipped: true }, { item: "pepper-pouch", qty: 2 }, { item: "honey-cake" }, { item: "keepsake" }], coins: { coin: 11 },
  levels: [
    { level: 1, features: [{ key: "misdirect", name: "Look Over There!", summary: "Three times per scene, a threat attacks badly on its next turn.", resources: [{ key: "misdirect", name: "Tricks", summary: "Misdirect a threat.", max: [3, 3, 4, 4], recharge: "fight" }], actions: [{ key: "misdirect", name: "Look Over There!", icon: "👉", slot: "quick", target: "foe", range: 8, cost: { resource: "misdirect", amount: 1 }, summary: "A threat within 8 steps rolls at -2 until the end of its next turn.", effect: { status: { key: "misdirected", name: "Misdirected", summary: "-2 to its rolls.", ends: "turn-end", bad: true, mods: { rollBonus: -2 } } } }] }] },
    { level: 2, features: [], choices: [{ key: "trick", title: "A new trick", kind: "feature", pick: 1, recommended: ["slippery"], help: "Where did you pick that up?", options: [
      { key: "slippery", name: "Slippery", summary: "+2 pluck and +1 step.", why: "You're easy to hurt, and this helps.", recommended: true, mods: { pluck: 2, pace: 1 } },
      { key: "sharp", name: "Surprisingly sharp", summary: "Your blows do 1 more harm.", why: "For when talking fails.", mods: { harm: 1 } },
    ] }] },
    { level: 3, features: [], choices: [grow(["wits", "grace"])] },
    { level: 4, features: [{ key: "twice", name: "Two places at once", summary: "Once per scene, do two big things in one turn.", resources: [{ key: "encore", name: "Two places at once", summary: "One more big thing.", max: "1", recharge: "fight" }], actions: [{ key: "encore", name: "Two places at once", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "encore", amount: 1 }, summary: "Do one more big thing this turn. Once per scene.", effect: { grant: { slot: "act", amount: 1 } } }] }] },
  ],
};

const FIDDLER: ClassDef = {
  key: "fiddler", name: "Fiddler", icon: "🎻", difficulty: "easy",
  tagline: "There's a tune for that.",
  summary: "Music that lifts friends up and takes the edge off dreadful things.",
  play: "Play for your friends, then play for the thing in the dark.",
  base: { might: 0, grace: 1, wits: 0, heart: 2, spirit: 1, pluck: 6, armour: 0, pace: 6 },
  kit: [{ item: "old-fiddle" }, { item: "thorn-knife", equipped: true }, { item: "reed-coat", equipped: true }, { item: "honey-cake" }], coins: { coin: 2 },
  levels: [
    { level: 1, features: [{ key: "reel", name: "A Rousing Reel", summary: "Three times per scene, lift everyone's spirits.", resources: [{ key: "reel", name: "Reels", summary: "Each gives friends +1 to their next roll.", max: [3, 3, 4, 4], recharge: "fight" }], actions: [{ key: "reel", name: "A Rousing Reel", icon: "🎻", slot: "quick", target: "ally", targets: 4, range: 8, cost: { resource: "reel", amount: 1 }, summary: "Up to four friends within 8 steps get +1 to their next roll against a threat.", effect: { status: INSPIRED } }] },
      { key: "air", name: "Slow Air", summary: "You calm things with Heart, from further away.", actions: [{ ...soothe("Slow Air", "heart", 2, 8, "Play to a threat within 8 steps. Roll 2d6 + Heart: on a 7 or more, 2 harm's worth of the fight goes out of it."), key: "air" }] }] },
    { level: 2, features: [{ key: "weathered", name: "Weathered", summary: "+2 pluck.", mods: { pluck: 2 } }] },
    { level: 3, features: [], choices: [grow(["heart", "spirit"])] },
    { level: 4, features: [{ key: "last-verse", name: "The last verse", summary: "Once per scene, play two big things in one turn.", resources: [{ key: "encore", name: "The last verse", summary: "One more big thing.", max: "1", recharge: "fight" }], actions: [{ key: "encore", name: "The last verse", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "encore", amount: 1 }, summary: "Do one more big thing this turn. Once per scene.", effect: { grant: { slot: "act", amount: 1 } } }] }] },
  ],
};

export const STORY_CLASSES: ClassDef[] = [KNIGHT, WAYFINDER, HEARTHWITCH, TRICKSTER, FIDDLER];

// ------------------------------------------------------------------ things

const tool = (key: string, name: string, icon: string, rarity: string, value: string, description: string, w: WeaponDef): ItemDef => ({ key, name, icon, rarity, value, description, slot: "weapon", tags: ["weapon", w.kind], weapon: w });

export const STORY_GEAR: ItemDef[] = [
  tool("needle-sword", "Darning-needle sword", "🪡", "plain", "4 coins", "Straight, bright and longer than you are. Roll with Might, 2 harm.", { kind: "melee", range: 1, ability: "might", harm: 2 }),
  tool("thorn-knife", "Blackthorn knife", "🗡", "plain", "2 coins", "Good for cheese, rope and emergencies. Roll with Grace, 1 harm, and it can be thrown 4 steps.", { kind: "melee", range: 1, ability: "grace", harm: 1, thrown: [4, 4] }),
  tool("river-sling", "River-stone sling", "🪨", "plain", "3 coins", "A strip of leather and a pocketful of pebbles. Roll with Grace, 2 harm, up to 10 steps away.", { kind: "ranged", range: 10, ability: "grace", harm: 2 }),
  tool("ember-ladle", "Ember ladle", "🥄", "plain", "3 coins", "Still glowing from this morning's fire. Roll with Spirit, 1 harm.", { kind: "melee", range: 1, ability: "spirit", harm: 1 }),
  tool("fine-blade", "A fine blade", "⚔", "fine", "15 coins", "Someone made this with love and a very small hammer. Roll with Might, 3 harm.", { kind: "melee", range: 1, ability: "might", harm: 3 }),
  { key: "cap-shield", name: "Bottle-cap shield", icon: "🛡", rarity: "plain", value: "3 coins", slot: "shield", mods: { soak: 1 }, description: "Crimped at the edges and polished every evening. Takes 1 harm off every blow.", tags: ["armour"] },
  { key: "reed-coat", name: "Waxed reed coat", icon: "🧥", rarity: "plain", value: "4 coins", slot: "armour", mods: { soak: 0, pluck: 1 }, description: "Keeps out rain, and a little of the fear. +1 pluck while you wear it.", tags: ["armour"] },
  { key: "storied-cloak", name: "A cloak with a story", icon: "🧣", rarity: "storied", value: "a story", slot: "worn", mods: { soak: 1 }, description: "Every patch is from somebody's adventure. Takes 1 harm off every blow. Tell its story when it does.", tags: ["armour"] },
  { key: "keepsake", name: "Keepsake from home", icon: "🧸", rarity: "plain", value: "everything", description: "You know what it is, and who gave it to you. Hold it when it's dark.", tags: ["keepsake"] },
  { key: "honey-cake", name: "Honey cake", icon: "🍯", rarity: "plain", value: "1 coin", description: "Sticky, and slightly squashed. Eat it as a small thing to get 2 pluck back, or feed it to a friend beside you.", tags: ["consumable"], use: { key: "honey-cake", name: "Honey cake", icon: "🍯", slot: "quick", target: "ally", range: 1, summary: "You or a friend beside you gets 2 pluck back. Then it's gone.", effect: { heal: "2" } } },
  { key: "calming-tea", name: "Flask of calming tea", icon: "🍵", rarity: "plain", value: "2 coins", description: "Chamomile, moss and something that hums. Roll it towards a threat up to 4 steps away: it loses its next turn to the smell.", tags: ["consumable"], use: { key: "calming-tea", name: "Calming tea", icon: "🍵", slot: "quick", target: "foe", range: 4, summary: "A threat within 4 steps stops to breathe it in, and loses its next turn. Then it's gone.", effect: { status: { key: "calmed", name: "Breathing in", summary: "Loses its next turn.", ends: "turn-end", bad: true, mods: { noActions: true } } } } },
  { key: "pepper-pouch", name: "Pepper pouch", icon: "🌶", rarity: "plain", value: "1 coin", description: "Throw it and run. A threat within 4 steps sneezes, and rolls at -1 for the rest of the scene.", tags: ["consumable"], use: { key: "pepper-pouch", name: "Pepper pouch", icon: "🌶", slot: "quick", target: "foe", range: 4, summary: "A threat within 4 steps rolls at -1 for the rest of the scene. Then it's gone.", effect: { status: { key: "sneezing", name: "Sneezing", summary: "-1 to its rolls.", ends: "fight", bad: true, mods: { rollBonus: -1 } } } } },
  { key: "herb-satchel", name: "Herb satchel", icon: "🌿", rarity: "plain", value: "3 coins", description: "Comfrey, yarrow, mint, and a label that just says \"no\".", tags: ["gear"] },
  { key: "wax-map", name: "Waxed map", icon: "🗺", rarity: "plain", value: "3 coins", description: "The Lantern Road as it was when your aunt walked it. Two of the lanterns have moved.", tags: ["gear"] },
  { key: "old-fiddle", name: "Old fiddle", icon: "🎻", rarity: "storied", value: "not for sale", description: "Three strings and a replacement. It knows more tunes than its owner.", tags: ["gear"] },
  { key: "firefly-jar", name: "Jar of fireflies", icon: "🫙", rarity: "fine", value: "5 coins", description: "They came along by choice, and they like stories. Bright enough to read by.", tags: ["gear"] },
];

// ------------------------------------------------------------------ the dark in the wood

export const STORY_BESTIARY: MonsterDef[] = [
  { key: "bramble-wolf", name: "Bramble Wolf", art: "bramble-wolf", color: "#5d6b3a", xp: 1, maxHp: 3, summary: "Thorns in the shape of a wolf. It isn't cruel. It's lost.", tags: ["wood"],
    stats: { pace: 6, soak: 0 }, attacks: [{ name: "Thorny snap", kind: "melee", range: 1, bonus: 0, harm: 2 }] },
];
