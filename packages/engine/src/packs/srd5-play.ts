// What makes the 5E-compatible rule set playable: classes to level 5, spells,
// gear, monsters and how a turn works. Mechanics follow the SRD 5.2.1 (CC-BY-4.0,
// attribution in srd5.ts), summarised in our own words and trimmed to what this
// table can run. The Drowned Sexton is our own.

import type { ActionDef, ClassDef, FeatureDef, ItemDef, LevelDef, MonsterDef, Progression, StatusDef, TurnRules, WeaponDef } from "../types.ts";

// ------------------------------------------------------------------ the turn

const HIDDEN: StatusDef = { key: "hidden", name: "Hidden", summary: "Your next attack has advantage, and attacks against you have disadvantage until then.", ends: "next-attack", mods: { attack: "advantage", attacked: "disadvantage" } };

const dash = (slot: string): ActionDef => ({ key: slot === "action" ? "dash" : `dash-${slot}`, name: slot === "action" ? "Dash" : "Dash (Cunning Action)", icon: "💨", slot, target: "self", summary: "Move again: your full speed is added to this turn's movement.", tip: "When the fight is too far away, or you need to be.", effect: { move: "speed" } });
const disengage = (slot: string): ActionDef => ({ key: slot === "action" ? "disengage" : `disengage-${slot}`, name: slot === "action" ? "Disengage" : "Disengage (Cunning Action)", icon: "↩", slot, target: "self", summary: "Your movement doesn't provoke opportunity attacks for the rest of this turn.", tip: "Use it before walking away from a foe that's next to you.", effect: { disengage: true } });
const hide = (slot: string): ActionDef => ({ key: slot === "action" ? "hide" : `hide-${slot}`, name: slot === "action" ? "Hide" : "Hide (Cunning Action)", icon: "🌑", slot, target: "self", summary: "Out of every foe's sight, roll Stealth against DC 15. If it works, your next attack has advantage and foes attack you at a disadvantage.", tip: "Step behind a wall or a closed door first.", effect: { check: { skill: "stealth", dc: 15 }, status: HIDDEN, statusOn: "self" } });

export const SRD5_TURN: TurnRules = {
  slots: [
    { key: "action", name: "Action", max: 1, summary: "The main thing you do: attack, cast a spell, dash, dodge, help or hide. One each turn.", color: "#e0a63c" },
    { key: "bonus", name: "Bonus action", max: 1, summary: "Something quick, and only if a feature, spell or potion says it takes a bonus action. One each turn.", color: "#4fb0a5" },
    { key: "reaction", name: "Reaction", max: 1, summary: "An instant answer on someone else's turn, such as an opportunity attack. It comes back when your turn starts.", color: "#a78be0" },
  ],
  moveStat: "speed",
  moveName: "Movement",
  opportunityAttacks: true,
  downed: "death-saves",
  oneSlotSpellPerTurn: true,
  resolution: { melee: "attack", ranged: "attack", check: "check", save: "save" },
  initiative: "1d20",
  common: [
    dash("action"), disengage("action"),
    { key: "dodge", name: "Dodge", icon: "🛡", slot: "action", target: "self", summary: "Until your next turn, attacks against you have disadvantage and you have advantage on Dexterity saves.", tip: "When you're surrounded and can't win this round.", effect: { status: { key: "dodging", name: "Dodging", summary: "Attacks against you have disadvantage.", ends: "turn-start", mods: { attacked: "disadvantage" } }, statusOn: "self" } },
    { key: "help", name: "Help", icon: "🤝", slot: "action", target: "ally", range: 5, summary: "An ally within 5 ft gets advantage on their next attack.", tip: "When a friend hits harder than you do.", effect: { status: { key: "helped", name: "Helped", summary: "Advantage on your next attack.", ends: "next-attack", mods: { attack: "advantage" } } } },
    hide("action"),
  ],
  shortRest: { name: "short rest", summary: "An hour's breather: spend Hit Dice to heal, and some abilities come back." },
  longRest: { name: "long rest", summary: "A night's sleep somewhere safe: all hit points, spell slots and abilities come back." },
};

export const SRD5_PROGRESSION: Progression = { levelName: "Level", xpName: "XP", xp: [0, 300, 900, 2700, 6500], hp: { kind: "hit-die" }, hpName: "Hit points", maxScore: 20 };

// ------------------------------------------------------------------ spells

const heal = (key: string, name: string, level: number, o: Partial<ActionDef>): ActionDef => ({ key, name, icon: "✨", level, slot: "action", tags: ["magic", "healing"], classes: ["cleric"], target: "ally", range: 5, summary: "", effect: {}, ...o });
const spell = (key: string, name: string, level: number, classes: string[], o: Partial<ActionDef> & Pick<ActionDef, "summary" | "effect">): ActionDef => ({ key, name, icon: "✴", level, slot: "action", tags: ["magic"], classes, target: "foe", range: 60, ...o });

export const SRD5_POWERS: ActionDef[] = [
  // cleric cantrips
  spell("sacred-flame", "Sacred Flame", 0, ["cleric"], { icon: "🔆", summary: "Holy fire falls on a foe you can see: Dexterity save or 1d8 radiant damage (2d8 from level 5).", tip: "Your everyday attack. It never runs out, and the undead hate it.", effect: { damage: "1d8[radiant]", atLevel: [{ level: 5, damage: "2d8[radiant]" }], save: { ability: "dex", dc: "{spell_dc}" } } }),
  spell("guidance", "Guidance", 0, ["cleric"], { icon: "🕯", target: "ally", range: 5, summary: "Touch a friend: they add 1d4 to their checks while you concentrate.", tip: "Cast it before someone picks a lock or talks their way past a guard.", effect: { status: { key: "guidance", name: "Guided", summary: "+1d4 to ability checks.", ends: "fight", concentration: true, mods: { checkDie: "1d4" } } } }),
  spell("spare-dying", "Spare the Dying", 0, ["cleric"], { icon: "🫀", target: "ally", range: 15, summary: "A friend at 0 hit points stops dying and stays stable.", tip: "When you have no healing left.", effect: { status: { key: "stabilised", name: "Stabilised", summary: "No longer dying.", ends: "fight" } } }),
  spell("light", "Light", 0, ["cleric", "wizard"], { icon: "💡", target: "self", summary: "Something you touch shines like a torch for an hour.", tip: "Handy when nobody brought a torch.", effect: { status: { key: "light", name: "Shining", summary: "Sheds bright light for 20 ft.", ends: "long-rest" }, statusOn: "self" } }),
  // wizard cantrips
  spell("fire-bolt", "Fire Bolt", 0, ["wizard"], { icon: "🔥", range: 120, summary: "Hurl a mote of fire: a spell attack for 1d10 fire damage (2d10 from level 5).", tip: "Your everyday attack: long range, good damage, never runs out.", effect: { attack: "{spell_attack}", damage: "1d10[fire]", atLevel: [{ level: 5, damage: "2d10[fire]" }] } }),
  spell("ray-frost", "Ray of Frost", 0, ["wizard"], { icon: "❄", summary: "A spell attack for 1d8 cold damage that also slows the target by 10 ft.", tip: "Keeps slow things like the walking dead away from you.", effect: { attack: "{spell_attack}", damage: "1d8[cold]", atLevel: [{ level: 5, damage: "2d8[cold]" }], status: { key: "frosted", name: "Chilled", summary: "Speed down by 10 ft.", ends: "source-turn-start", bad: true, mods: { speed: -10 } } } }),
  spell("shocking-grasp", "Shocking Grasp", 0, ["wizard"], { icon: "⚡", range: 5, summary: "Touch a foe for 1d8 lightning damage. It can't make opportunity attacks until its next turn.", tip: "Zap what's next to you, then walk away safely.", effect: { attack: "{spell_attack}", damage: "1d8[lightning]", atLevel: [{ level: 5, damage: "2d8[lightning]" }], status: { key: "shocked", name: "Shocked", summary: "No opportunity attacks.", ends: "turn-start", bad: true, mods: { noReactions: true } } } }),
  // cleric, level 1
  heal("cure-wounds", "Cure Wounds", 1, { icon: "💚", summary: "Touch someone to heal 2d8 plus your spellcasting modifier.", tip: "The big heal, but you have to be next to them.", effect: { heal: "2d8 + {cast_mod}", perSlot: "2d8" } }),
  heal("healing-word", "Healing Word", 1, { icon: "💬", slot: "bonus", range: 60, summary: "Speak, and a friend up to 60 ft away heals 2d4 plus your spellcasting modifier. Takes only a bonus action.", tip: "The best way to get a fallen friend back up, and you can still attack with a cantrip.", effect: { heal: "2d4 + {cast_mod}", perSlot: "2d4" } }),
  spell("bless", "Bless", 1, ["cleric"], { icon: "🌟", target: "ally", targets: 3, range: 30, summary: "Up to three friends add 1d4 to attack rolls and saving throws while you concentrate.", tip: "Cast it in the first round of a big fight.", effect: { status: { key: "blessed", name: "Blessed", summary: "+1d4 to attacks and saving throws.", ends: "fight", concentration: true, mods: { attackDie: "1d4", saveDie: "1d4" } } } }),
  spell("guiding-bolt", "Guiding Bolt", 1, ["cleric"], { icon: "🌠", range: 120, summary: "A spell attack for 4d6 radiant damage, and the next attack against the target has advantage.", tip: "Your hardest hit early on. Cast it before the fighter's turn.", effect: { attack: "{spell_attack}", damage: "4d6[radiant]", perSlot: "1d6[radiant]", status: { key: "guiding-light", name: "Lit up", summary: "The next attack against it has advantage.", ends: "next-attacked", bad: true, mods: { attacked: "advantage" } } } }),
  spell("shield-of-faith", "Shield of Faith", 1, ["cleric"], { icon: "🛡", slot: "bonus", target: "ally", summary: "A shimmering field gives a friend +2 AC while you concentrate.", tip: "Put it on whoever stands in front.", effect: { status: { key: "shield-of-faith", name: "Shielded by faith", summary: "+2 AC.", ends: "fight", concentration: true, mods: { ac: 2 } } } }),
  spell("inflict-wounds", "Inflict Wounds", 1, ["cleric"], { icon: "💀", range: 5, summary: "A touch that rots: Constitution save or 2d10 necrotic damage, half on a success.", tip: "Always does something, even if they save.", effect: { damage: "2d10[necrotic]", perSlot: "1d10[necrotic]", save: { ability: "con", dc: "{spell_dc}", half: true } } }),
  spell("command", "Command", 1, ["cleric"], { icon: "☝", summary: "One word, \"Halt\": Wisdom save or the target loses its next turn.", tip: "Best on the one big enemy.", effect: { save: { ability: "wis", dc: "{spell_dc}", failStatus: { key: "commanded", name: "Halted", summary: "Loses its next turn.", ends: "turn-end", bad: true, mods: { noActions: true } } } } }),
  spell("protection-evil", "Protection from Evil and Good", 1, ["cleric", "wizard"], { icon: "✝", target: "ally", range: 5, summary: "Undead and their like attack a friend at a disadvantage while you concentrate.", tip: "Made for crypts.", effect: { status: { key: "warded", name: "Warded", summary: "Attacks against you have disadvantage.", ends: "fight", concentration: true, mods: { attacked: "disadvantage" } } } }),
  // wizard, level 1
  spell("magic-missile", "Magic Missile", 1, ["wizard"], { icon: "🎇", range: 120, targets: 3, summary: "Three darts that never miss, 1d4+1 force damage each. Aim them at one foe or several.", tip: "When something must die this turn and has only a few hit points left.", effect: { damage: "1d4+1[force]", count: 3, countPerSlot: 1 } }),
  spell("shield", "Shield", 1, ["wizard"], { icon: "🔰", slot: "reaction", target: "self", trigger: "hit", summary: "When an attack hits you, snap up a barrier: +5 AC until your next turn, perhaps turning the hit into a miss.", tip: "You'll be asked when it would help.", reaction: { ac: 5 }, effect: { status: { key: "shield", name: "Shield", summary: "+5 AC.", ends: "turn-start", mods: { ac: 5 } } } }),
  spell("mage-armor", "Mage Armor", 1, ["wizard"], { icon: "🧿", target: "ally", range: 5, summary: "Your base AC becomes 13 + Dexterity modifier until a long rest, as long as you wear no armour.", tip: "Cast it in the morning, before there's trouble.", effect: { status: { key: "mage-armor", name: "Mage Armor", summary: "AC 13 + Dexterity.", ends: "long-rest", mods: { acBase: "13 + dex_mod" } } } }),
  spell("burning-hands", "Burning Hands", 1, ["wizard"], { icon: "🔥", target: "point", range: 15, area: { radius: 15, cone: true }, summary: "A 15 ft cone of flame: Dexterity save, 3d6 fire damage, half on a success.", tip: "When two or more stand close together. Mind your friends.", effect: { damage: "3d6[fire]", perSlot: "1d6[fire]", save: { ability: "dex", dc: "{spell_dc}", half: true } } }),
  spell("thunderwave", "Thunderwave", 1, ["wizard"], { icon: "💥", target: "point", range: 15, area: { radius: 15, cone: true }, summary: "A wave of force from you: Constitution save, 2d8 thunder damage and pushed 10 ft, or half and no push.", tip: "Gets foes off you.", effect: { damage: "2d8[thunder]", perSlot: "1d8[thunder]", push: 10, save: { ability: "con", dc: "{spell_dc}", half: true } } }),
  spell("chromatic-orb", "Chromatic Orb", 1, ["wizard"], { icon: "🔮", range: 90, summary: "A spell attack with an orb of crackling energy for 3d8 damage.", tip: "One strong hit on one foe.", effect: { attack: "{spell_attack}", damage: "3d8[lightning]", perSlot: "1d8[lightning]" } }),
  spell("false-life", "False Life", 1, ["wizard"], { icon: "🩸", target: "self", summary: "Gain 2d4+4 temporary hit points, which take damage before your own.", tip: "Good before opening a door you don't like.", effect: { tempHp: "2d4+4" } }),
  // level 2
  spell("spiritual-weapon", "Spiritual Weapon", 2, ["cleric"], { icon: "🔨", slot: "bonus", brings: ["spiritual-strike"], summary: "A floating weapon strikes for 1d8 plus your spellcasting modifier, and again each turn with a bonus action while you concentrate.", tip: "An extra attack every turn. Cast it early.", effect: { attack: "{spell_attack}", damage: "1d8 + {cast_mod}[force]", perSlot: "1d8[force]", status: { key: "spiritual-weapon", name: "Spiritual Weapon", summary: "Strike with it as a bonus action each turn.", ends: "fight", concentration: true }, statusOn: "self" } }),
  { key: "spiritual-strike", name: "Spiritual Weapon: strike", icon: "🔨", slot: "bonus", tags: ["magic"], requires: "spiritual-weapon", target: "foe", range: 60, summary: "Strike again with your floating weapon. Uses no spell slot.", effect: { attack: "{spell_attack}", damage: "1d8 + {cast_mod}[force]" } },
  spell("aid", "Aid", 2, ["cleric"], { icon: "🎗", target: "ally", targets: 3, range: 30, summary: "Up to three friends gain 5 hit points and 5 maximum hit points until a long rest.", tip: "Also gets people at 0 back on their feet.", effect: { status: { key: "aid", name: "Aided", summary: "+5 maximum hit points.", ends: "long-rest", mods: { maxHp: 5 } } } }),
  spell("lesser-restoration", "Lesser Restoration", 2, ["cleric"], { icon: "🌿", slot: "bonus", target: "ally", range: 5, summary: "End one of these on a friend: blinded, deafened, paralyzed or poisoned.", tip: "Keep a slot for it if there's poison about.", effect: { cures: ["blinded", "deafened", "paralyzed", "poisoned"] } }),
  spell("misty-step", "Misty Step", 2, ["wizard"], { icon: "🌫", slot: "bonus", target: "point", range: 30, summary: "Teleport up to 30 ft to a free spot you can see.", tip: "The best way out of a corner.", effect: { teleport: 30 } }),
  spell("scorching-ray", "Scorching Ray", 2, ["wizard"], { icon: "☄", range: 120, targets: 3, summary: "Three rays, each a spell attack for 2d6 fire damage. Aim them at one foe or several.", tip: "Strong against a single tough target.", effect: { attack: "{spell_attack}", damage: "2d6[fire]", count: 3, countPerSlot: 1 } }),
  spell("shatter", "Shatter", 2, ["wizard"], { icon: "🔊", target: "point", range: 60, area: { radius: 10 }, summary: "A ringing burst, 10 ft around a point: Constitution save, 3d8 thunder damage, half on a success.", tip: "For a knot of foes further away.", effect: { damage: "3d8[thunder]", perSlot: "1d8[thunder]", save: { ability: "con", dc: "{spell_dc}", half: true } } }),
  spell("blur", "Blur", 2, ["wizard"], { icon: "👻", target: "self", summary: "Your outline wavers: attacks against you have disadvantage while you concentrate.", tip: "When you can't keep away from the fight.", effect: { status: { key: "blur", name: "Blurred", summary: "Attacks against you have disadvantage.", ends: "fight", concentration: true, mods: { attacked: "disadvantage" } }, statusOn: "self" } }),
  // level 3
  heal("mass-healing-word", "Mass Healing Word", 3, { icon: "💞", slot: "bonus", range: 60, targets: 6, summary: "Up to six friends within 60 ft heal 2d4 plus your spellcasting modifier, as a bonus action.", tip: "When more than one friend is down.", effect: { heal: "2d4 + {cast_mod}", perSlot: "1d4" } }),
  heal("revivify", "Revivify", 3, { icon: "🕊", summary: "Bring back someone who died within the last minute, with 1 hit point.", tip: "Hope you never need it.", tags: ["magic", "raise-dead"], effect: { revives: true } }),
  spell("fireball", "Fireball", 3, ["wizard"], { icon: "🌋", target: "point", range: 150, area: { radius: 20 }, summary: "An explosion 20 ft around a point: Dexterity save, 8d6 fire damage, half on a success.", tip: "Clears rooms. It doesn't care who is in them, so check for friends.", effect: { damage: "8d6[fire]", perSlot: "1d6[fire]", save: { ability: "dex", dc: "{spell_dc}", half: true } } }),
];

// ------------------------------------------------------------------ classes

const hitDice = (die: string): FeatureDef => ({ key: "hit-dice", name: "Hit Dice", summary: `One ${die} per level. Spend them on a short rest to heal, adding your Constitution modifier to each.`, resources: [{ key: "hit-dice", name: "Hit Dice", summary: "Spend them on a short rest to heal.", max: "level", recharge: "long" }] });
const slots: FeatureDef = {
  key: "spell-slots", name: "Spellcasting", summary: "Cantrips are free. Stronger spells each use up a spell slot of their level or higher, and slots come back on a long rest. Only one slot spell a turn.",
  resources: [
    { key: "slot1", name: "Level 1 slots", summary: "Fuel for level 1 spells.", max: [2, 3, 4, 4, 4], recharge: "long" },
    { key: "slot2", name: "Level 2 slots", summary: "Fuel for level 2 spells, or a stronger level 1 spell.", max: [0, 0, 2, 3, 3], recharge: "long" },
    { key: "slot3", name: "Level 3 slots", summary: "Fuel for level 3 spells, or a stronger lower one.", max: [0, 0, 0, 0, 2], recharge: "long" },
  ],
};
const mastery: FeatureDef = { key: "weapon-mastery", name: "Weapon Mastery", summary: "Your weapons do something extra on a hit: knock foes down, throw off their aim, or set up your next blow. Hover over a weapon to see its mastery.", mods: { mastery: 1 } };

const asi = (recommended: string[], help: string): NonNullable<LevelDef["choices"]>[number] => ({ key: "asi", title: "Improve two ability scores", kind: "ability", pick: 2, from: ["str", "dex", "con", "int", "wis", "cha"], recommended, help });

const FIGHTER: ClassDef = {
  key: "fighter", name: "Fighter", icon: "⚔", difficulty: "easy",
  tagline: "Stand in front, hit hard, keep standing.",
  summary: "Trained with every weapon and the heaviest armour. Few things to keep track of, and hard to kill.",
  play: "Walk up to the nearest foe and attack. Use Second Wind when you're hurt, and save Action Surge for the turn that matters.",
  base: { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10, speed: 30 }, hitDie: "d10", saves: ["str", "con"],
  skills: { pick: 2, from: ["acrobatics", "animal", "athletics", "history", "insight", "intimidation", "persuasion", "perception", "survival"], recommended: ["athletics", "perception"] },
  kit: [{ item: "longsword", equipped: true }, { item: "shield-item", equipped: true }, { item: "chain-mail", equipped: true }, { item: "handaxe", equipped: true }, { item: "potion-healing" }, { item: "rations", qty: 3 }, { item: "torch", qty: 3 }],
  coins: { gp: 12 },
  levels: [
    { level: 1, features: [hitDice("d10"),
      { key: "second-wind", name: "Second Wind", summary: "Catch your breath: heal 1d10 plus your level as a bonus action.", resources: [{ key: "second-wind", name: "Second Wind", summary: "Heal yourself as a bonus action. One use comes back on a short rest.", max: [2, 2, 2, 3, 3], recharge: "long", shortRest: 1 }],
        actions: [{ key: "second-wind", name: "Second Wind", icon: "🌬", slot: "bonus", target: "self", cost: { resource: "second-wind", amount: 1 }, summary: "Heal 1d10 plus your level.", tip: "Use it once you're down 8 or more. It leaves your action free.", effect: { heal: "1d10 + {level}" } }] }, mastery],
      choices: [{ key: "style", title: "Fighting style", kind: "feature", pick: 1, help: "How you like to fight. This is always on, so pick what suits the weapon you'll use most.", recommended: ["defense"], options: [
        { key: "defense", name: "Defense", summary: "+1 AC while wearing armour.", why: "Always useful, nothing to remember. Good with sword and shield.", recommended: true, mods: { armouredAc: 1 } },
        { key: "archery", name: "Archery", summary: "+2 to attack rolls with ranged weapons.", why: "Only if you plan to fight with a bow.", mods: { rangedAttack: 2 } },
        { key: "two-weapon", name: "Two-Weapon Fighting", summary: "Add your ability modifier to the damage of off-hand attacks.", why: "For a light weapon in each hand.", mods: { offhandMod: 1 } },
      ] }] },
    { level: 2, features: [
      { key: "action-surge", name: "Action Surge", summary: "Once per short or long rest, take one extra action on your turn. It can't be used to cast a spell.", tip: "Attack, surge, attack again.", resources: [{ key: "action-surge", name: "Action Surge", summary: "One more action this turn.", max: [0, 1, 1, 1, 1], recharge: "short" }],
        actions: [{ key: "action-surge", name: "Action Surge", icon: "⏫", slot: "free", target: "self", oncePerTurn: true, cost: { resource: "action-surge", amount: 1 }, summary: "Take one more action this turn (anything but magic). Once per short or long rest.", tip: "Save it for the boss, or for when one more hit ends the fight.", effect: { grant: { slot: "action", amount: 1, not: ["magic"] } } }] },
      { key: "tactical-mind", name: "Tactical Mind", summary: "When you fail an ability check, spend a Second Wind to add 1d10. If it still fails, the use isn't spent.", mods: { tacticalMind: 1 } },
    ] },
    { level: 3, features: [
      { key: "improved-critical", name: "Champion: Improved Critical", summary: "Your attacks score a critical hit on a 19 or 20, not just a 20.", mods: { critOn: 19 } },
      { key: "remarkable-athlete", name: "Champion: Remarkable Athlete", summary: "Advantage on initiative and Athletics checks. After a critical hit you can move half your speed without drawing attacks.", mods: { initAdvantage: 1, "adv.athletics": 1, critStride: 1 } },
    ] },
    { level: 4, choices: [asi(["str", "con"], "Two points to spend, on one score or two. Modifiers go up at even numbers, so turning your 17 Strength into 18 and 15 Constitution into 16 improves both at once.")] },
    { level: 5, features: [
      { key: "extra-attack", name: "Extra Attack", summary: "Attack twice, instead of once, whenever you take the Attack action.", mods: { attacks: 2 } },
      { key: "tactical-shift", name: "Tactical Shift", summary: "When you use Second Wind you can also move half your speed without drawing opportunity attacks." },
    ] },
  ],
};

const cunning = (key: string, name: string, summary: string): ActionDef => ({ key, name: `Cunning Strike: ${name}`, icon: "🃏", slot: "free", oncePerTurn: true, target: "self", summary: `Your next Sneak Attack this turn gives up one die to ${summary}`, effect: { status: { key, name, summary: `Next Sneak Attack: ${summary}`, ends: "turn-end", thisTurn: true }, statusOn: "self" } });

const ROGUE: ClassDef = {
  key: "rogue", name: "Rogue", icon: "🗡", difficulty: "medium",
  tagline: "One well-placed strike, then gone.",
  summary: "Quick, quiet and good at nearly everything outside a fight. In one, you land a single nasty hit each turn.",
  play: "Attack a foe that a friend is standing next to, or attack with advantage: that adds Sneak Attack. Then use Cunning Action to slip away.",
  base: { str: 8, dex: 17, con: 15, int: 12, wis: 13, cha: 10, speed: 30 }, hitDie: "d8", saves: ["dex", "int"],
  skills: { pick: 4, from: ["acrobatics", "athletics", "deception", "insight", "intimidation", "investigation", "perception", "persuasion", "sleight", "stealth"], recommended: ["stealth", "perception", "sleight", "investigation"] },
  kit: [{ item: "shortsword", equipped: true }, { item: "shortbow", equipped: true }, { item: "dagger", equipped: true }, { item: "leather", equipped: true }, { item: "thieves-tools" }, { item: "potion-healing" }, { item: "rations", qty: 3 }],
  coins: { gp: 16 },
  levels: [
    { level: 1, features: [hitDice("d8"),
      { key: "sneak-attack", name: "Sneak Attack", summary: "Once per turn, add 1d6 damage when you hit with a light blade or a bow and have advantage, or a friend is next to the target.", tip: "It's added for you whenever it applies.", mods: { sneakDice: "1d6" } },
      mastery, { key: "thieves-cant", name: "Thieves' Cant", summary: "You know the secret signs and double-talk of the underworld." }],
      choices: [{ key: "expertise", title: "Expertise", kind: "expertise", pick: 2, recommended: ["stealth", "perception"], help: "Two skills you're trained in count your proficiency bonus twice. Pick the two you'll roll most." }] },
    { level: 2, features: [{ key: "cunning-action", name: "Cunning Action", summary: "Dash, Disengage or Hide as a bonus action.", tip: "Attack first, then Disengage and step away: nothing gets a swing at you.", actions: [dash("bonus"), disengage("bonus"), hide("bonus")] }] },
    { level: 3, features: [
      { key: "sneak-attack-2", name: "Sneak Attack (2d6)", summary: "Sneak Attack now adds 2d6.", mods: { sneakDice: "2d6" } },
      { key: "fast-hands", name: "Thief: Fast Hands", summary: "Picking pockets, disarming traps and opening locks are second nature: advantage on Sleight of Hand.", mods: { "adv.sleight": 1 } },
      { key: "second-story", name: "Thief: Second-Story Work", summary: "You climb as fast as you walk and jump further: advantage on Acrobatics.", mods: { "adv.acrobatics": 1 } },
      { key: "steady-aim", name: "Steady Aim", summary: "As a bonus action, give yourself advantage on your next attack this turn, if you haven't moved. You then can't move.", actions: [{ key: "steady-aim", name: "Steady Aim", icon: "🎯", slot: "bonus", target: "self", stationary: true, summary: "Advantage on your next attack this turn. Only if you haven't moved, and then you can't.", tip: "Turns on Sneak Attack even when you're alone.", effect: { status: { key: "steady-aim", name: "Steady Aim", summary: "Advantage on your next attack.", ends: "next-attack", thisTurn: true, mods: { attack: "advantage" } }, statusOn: "self" } }] },
    ] },
    { level: 4, choices: [asi(["dex", "con"], "Two points to spend, on one score or two. Modifiers go up at even numbers, so 17 Dexterity to 18 and 15 Constitution to 16 improves attack, armour and hit points at once.")] },
    { level: 5, features: [
      { key: "sneak-attack-3", name: "Sneak Attack (3d6)", summary: "Sneak Attack now adds 3d6.", mods: { sneakDice: "3d6" } },
      { key: "cunning-strike", name: "Cunning Strike", summary: "Give up one Sneak Attack die to trip, poison or slip away.", actions: [cunning("cunning-trip", "Trip", "knock the target prone (Dexterity save)."), cunning("cunning-poison", "Poison", "poison the target (Constitution save)."), cunning("cunning-withdraw", "Withdraw", "move half your speed afterwards without drawing attacks.")] },
      { key: "uncanny-dodge", name: "Uncanny Dodge", summary: "Once a round, halve the damage of an attack that hits you.", actions: [{ key: "uncanny-dodge", name: "Uncanny Dodge", icon: "💫", slot: "reaction", trigger: "hit", target: "self", reaction: { halve: true }, summary: "As a reaction, halve the damage of an attack that hits you.", tip: "You'll be asked when you're hit.", effect: {} }] },
    ] },
  ],
};

const CLERIC: ClassDef = {
  key: "cleric", name: "Cleric", icon: "☀", difficulty: "medium",
  tagline: "Keep everyone alive, and burn the dead.",
  summary: "Armour, a shield and the best healing there is, with a special answer to the undead.",
  play: "Sacred Flame from behind the fighter most turns. Keep Healing Word ready: it's a bonus action and gets fallen friends up.",
  base: { str: 13, dex: 10, con: 15, int: 8, wis: 17, cha: 12, speed: 30 }, hitDie: "d8", saves: ["wis", "cha"], castAbility: "wis",
  skills: { pick: 2, from: ["history", "insight", "medicine", "persuasion", "religion"], recommended: ["insight", "medicine"] },
  kit: [{ item: "mace", equipped: true }, { item: "shield-item", equipped: true }, { item: "chain-shirt", equipped: true }, { item: "holy-symbol" }, { item: "healer-kit" }, { item: "potion-healing" }, { item: "rations", qty: 3 }],
  coins: { gp: 10 },
  levels: [
    { level: 1, features: [hitDice("d8"), slots], choices: [
      { key: "order", title: "Divine order", kind: "feature", pick: 1, recommended: ["thaumaturge"], help: "How you serve: closer to the front line, or closer to the divine.", options: [
        { key: "thaumaturge", name: "Thaumaturge", summary: "Your wisdom shines in lore: add your Wisdom modifier to Arcana and Religion checks.", why: "Simple and always on.", recommended: true, mods: { "skill.arcana": "wis_mod", "skill.religion": "wis_mod" } },
        { key: "protector", name: "Protector", summary: "Trained with martial weapons and heavy armour.", why: "If you want to stand in the front line.", mods: { heavy: 1 } },
      ] },
      { key: "cantrips", title: "Cantrips", kind: "power", pick: 3, maxLevel: 0, recommended: ["sacred-flame", "guidance", "spare-dying"], help: "Small magics you can use as often as you like. Make sure one of them does damage." },
      { key: "spells", title: "Prepared spells", kind: "power", pick: 4, minLevel: 1, maxLevel: 1, recommended: ["healing-word", "cure-wounds", "guiding-bolt", "bless"], help: "Each casting uses a spell slot, and you start with two. A healing spell is the one your friends will thank you for." },
    ] },
    { level: 2, features: [{ key: "channel-divinity", name: "Channel Divinity", summary: "Pour raw divine power into a touch of healing, a burst of light, or the terror of the dead. Two uses; one comes back on a short rest.", resources: [{ key: "channel-divinity", name: "Channel Divinity", summary: "Powers Divine Spark, Turn Undead and Preserve Life.", max: [0, 2, 2, 2, 2], recharge: "long", shortRest: 1 }], actions: [
      { key: "divine-spark-heal", name: "Divine Spark: mend", icon: "🌤", slot: "action", tags: ["magic"], target: "ally", range: 30, cost: { resource: "channel-divinity", amount: 1 }, summary: "Heal a friend within 30 ft for 1d8 plus your Wisdom modifier, without a spell slot.", effect: { heal: "1d8 + {wis_mod}" } },
      { key: "divine-spark-harm", name: "Divine Spark: sear", icon: "🌩", slot: "action", tags: ["magic"], target: "foe", range: 30, cost: { resource: "channel-divinity", amount: 1 }, summary: "A foe within 30 ft makes a Constitution save or takes 1d8 plus your Wisdom modifier in radiant damage, half on a success.", effect: { damage: "1d8 + {wis_mod}[radiant]", save: { ability: "con", dc: "{spell_dc}", half: true } } },
      { key: "turn-undead", name: "Turn Undead", icon: "🌞", slot: "action", tags: ["magic"], target: "self", area: { radius: 30, foesOnly: true }, cost: { resource: "channel-divinity", amount: 1 }, summary: "Every undead foe within 30 ft makes a Wisdom save or cowers, unable to act until it takes damage.", tip: "Turns a losing fight against the dead into a winning one.", effect: { onlyTag: "undead", save: { ability: "wis", dc: "{spell_dc}", failStatus: { key: "turned", name: "Turned", summary: "Cowering: can't act until it takes damage.", ends: "fight", bad: true, mods: { noActions: true } } } } },
    ] }], choices: [{ key: "spells", title: "One more spell", kind: "power", pick: 1, minLevel: 1, maxLevel: 1, recommended: ["shield-of-faith"], help: "You also get a third spell slot at this level." }] },
    { level: 3, features: [
      { key: "disciple-of-life", name: "Life Domain: Disciple of Life", summary: "Healing spells heal 2 more, plus the level of the slot you used.", mods: { healExtra: "{2 + slot}" } },
      { key: "preserve-life", name: "Life Domain: Preserve Life", summary: "Channel Divinity to share out five times your level in healing among badly hurt friends.", actions: [{ key: "preserve-life", name: "Preserve Life", icon: "🌅", slot: "action", tags: ["magic"], target: "none", range: 30, cost: { resource: "channel-divinity", amount: 1 }, summary: "Share five times your level in hit points among friends within 30 ft who are below half. None goes above half.", tip: "When everyone is in trouble at once.", effect: { healPool: "{5 * level}" } }] },
      { key: "life-spells", name: "Life Domain spells", summary: "Aid, Bless, Cure Wounds and Lesser Restoration are always ready.", powers: ["aid", "bless", "cure-wounds", "lesser-restoration"] },
    ], choices: [{ key: "spells", title: "One more spell", kind: "power", pick: 1, minLevel: 1, maxLevel: 2, recommended: ["spiritual-weapon"], help: "You can now cast level 2 spells. Spiritual Weapon gives you something to do with your bonus action every turn." }] },
    { level: 4, choices: [asi(["wis", "con"], "Two points to spend, on one score or two. Modifiers go up at even numbers: 17 Wisdom to 18 makes every spell better, and 15 Constitution to 16 gives hit points for every level."),
      { key: "cantrip", title: "One more cantrip", kind: "power", pick: 1, maxLevel: 0, recommended: ["light"], help: "Cantrips never run out." },
      { key: "spells", title: "One more spell", kind: "power", pick: 1, minLevel: 1, maxLevel: 2, recommended: ["shield-of-faith", "command"], help: "Something you don't have an answer for yet." }] },
    { level: 5, features: [
      { key: "sear-undead", name: "Sear Undead", summary: "When undead fail against your Turn Undead they also burn, for a d8 per point of Wisdom modifier.", mods: { searUndead: 1 } },
      { key: "life-spells-3", name: "More Life Domain spells", summary: "Mass Healing Word and Revivify are always ready.", powers: ["mass-healing-word", "revivify"] },
    ], choices: [{ key: "spells", title: "Two more spells", kind: "power", pick: 2, minLevel: 1, maxLevel: 3, recommended: ["command", "inflict-wounds", "protection-evil"], help: "Your domain already gave you the strongest healing, so round yourself out." }] },
  ],
};

const WIZARD: ClassDef = {
  key: "wizard", name: "Wizard", icon: "✴", difficulty: "involved",
  tagline: "Fragile, clever, and on fire (on purpose).",
  summary: "The strongest magic and the fewest hit points. You control where a fight happens.",
  play: "Stay far back and throw Fire Bolt. Spend spell slots when foes bunch up or one has to fall. Cast Mage Armor before you set out.",
  base: { str: 8, dex: 13, con: 15, int: 17, wis: 12, cha: 10, speed: 30 }, hitDie: "d6", saves: ["int", "wis"], castAbility: "int",
  skills: { pick: 2, from: ["arcana", "history", "insight", "investigation", "medicine", "nature", "religion"], recommended: ["arcana", "investigation"] },
  kit: [{ item: "quarterstaff", equipped: true }, { item: "dagger", equipped: true }, { item: "spellbook" }, { item: "potion-healing" }, { item: "rations", qty: 3 }, { item: "torch", qty: 2 }],
  coins: { gp: 8 },
  levels: [
    { level: 1, features: [hitDice("d6"), slots, { key: "arcane-recovery", name: "Arcane Recovery", summary: "Once a day, a short rest gives back spell slots worth half your level, rounded up.", mods: { arcaneRecovery: 1 } }], choices: [
      { key: "cantrips", title: "Cantrips", kind: "power", pick: 3, maxLevel: 0, recommended: ["fire-bolt", "ray-frost", "shocking-grasp"], help: "Small magics you can use as often as you like. Fire Bolt will be your everyday attack." },
      { key: "spells", title: "Prepared spells", kind: "power", pick: 4, minLevel: 1, maxLevel: 1, recommended: ["mage-armor", "magic-missile", "shield", "burning-hands"], help: "Each casting uses a spell slot, and you start with two. Take something that protects you as well as something that hurts." },
    ] },
    { level: 2, features: [], choices: [
      { key: "scholar", title: "Scholar", kind: "expertise", pick: 1, from: ["arcana", "history", "investigation", "medicine", "nature", "religion"], recommended: ["arcana"], help: "One field of study counts your proficiency bonus twice." },
      { key: "spells", title: "One more spell", kind: "power", pick: 1, minLevel: 1, maxLevel: 1, recommended: ["thunderwave"], help: "You also get a third spell slot at this level." }] },
    { level: 3, features: [{ key: "potent-cantrip", name: "Evoker: Potent Cantrip", summary: "Your damaging cantrips do half damage even when they miss or the target saves.", mods: { potentCantrip: 1 } }],
      choices: [{ key: "spells", title: "One more spell", kind: "power", pick: 1, minLevel: 1, maxLevel: 2, recommended: ["misty-step", "scorching-ray"], help: "You can now cast level 2 spells. Misty Step gets you out of trouble; Scorching Ray and Shatter cause it." }] },
    { level: 4, choices: [asi(["int", "con"], "Two points to spend, on one score or two. Modifiers go up at even numbers: 17 Intelligence to 18 makes every spell better, and 15 Constitution to 16 gives hit points for every level."),
      { key: "cantrip", title: "One more cantrip", kind: "power", pick: 1, maxLevel: 0, recommended: ["light"], help: "Cantrips never run out." },
      { key: "spells", title: "One more spell", kind: "power", pick: 1, minLevel: 1, maxLevel: 2, recommended: ["scorching-ray", "shatter"], help: "Something you don't have an answer for yet." }] },
    { level: 5, features: [{ key: "memorize-spell", name: "Memorize Spell", summary: "After a short rest you can swap what you have ready: you know your book that well." }],
      choices: [{ key: "spells", title: "Two more spells", kind: "power", pick: 2, minLevel: 1, maxLevel: 3, recommended: ["fireball", "shatter"], help: "You can now cast level 3 spells. Fireball is the famous one, and for good reason." }] },
  ],
};

export const SRD5_CLASSES: ClassDef[] = [FIGHTER, ROGUE, CLERIC, WIZARD];

// ------------------------------------------------------------------ gear

const MASTERY_TEXT: Record<string, string> = {
  vex: "Vex: after a hit, your next attack on the same target has advantage.", sap: "Sap: a hit gives the target disadvantage on its next attack.",
  slow: "Slow: a hit takes 10 ft off the target's speed.", graze: "Graze: even a miss does a little damage.", topple: "Topple: a hit can knock the target prone.",
  push: "Push: a hit drives the target back 10 ft.", nick: "Nick: made for quick second strikes.",
};
const weapon = (key: string, name: string, value: string, icon: string, text: string, w: WeaponDef): ItemDef => ({
  key, name, rarity: "mundane", value, icon, slot: "weapon", weapon: w, damage: w.damage, tags: ["weapon", w.kind],
  description: `${text}${w.mastery ? ` ${MASTERY_TEXT[w.mastery]}` : ""}`,
});
const potion = (key: string, name: string, dice: string): ActionDef => ({ key, name, icon: "🧪", slot: "bonus", target: "ally", range: 5, summary: `Drink it, or tip it into a friend next to you: heals ${dice}. Takes a bonus action and uses the potion up.`, tip: "It works on someone who has fallen, too.", effect: { heal: dice } });

export const SRD5_GEAR: ItemDef[] = [
  weapon("longsword", "Longsword", "15 gp", "⚔", "A knight's blade. 1d8 slashing in one hand, 1d10 in two.", { kind: "melee", range: 5, damage: "1d8[slashing]", versatile: "1d10[slashing]", ability: "str", mastery: "sap" }),
  weapon("greatsword", "Greatsword", "50 gp", "🗡", "As long as a child is tall. 2d6 slashing, and it needs both hands.", { kind: "melee", range: 5, damage: "2d6[slashing]", ability: "str", twoHanded: true, mastery: "graze" }),
  weapon("warhammer", "Warhammer", "15 gp", "🔨", "For armour and for bones: 1d8 bludgeoning, 1d10 in two hands. Skeletons take double.", { kind: "melee", range: 5, damage: "1d8[bludgeoning]", versatile: "1d10[bludgeoning]", ability: "str", mastery: "push" }),
  weapon("handaxe", "Handaxe", "5 gp", "🪓", "A light axe to swing or throw (20 ft, 60 at a disadvantage). 1d6 slashing.", { kind: "melee", range: 5, damage: "1d6[slashing]", ability: "str", light: true, thrown: [20, 60], mastery: "vex" }),
  weapon("mace", "Mace", "5 gp", "🔨", "A flanged head on a stout haft. 1d6 bludgeoning, and skeletons take double.", { kind: "melee", range: 5, damage: "1d6[bludgeoning]", ability: "str", mastery: "sap" }),
  weapon("quarterstaff", "Quarterstaff", "2 sp", "🦯", "Walking stick, pointer, weapon. 1d6 bludgeoning, 1d8 in two hands.", { kind: "melee", range: 5, damage: "1d6[bludgeoning]", versatile: "1d8[bludgeoning]", ability: "str", mastery: "topple" }),
  weapon("shortsword", "Shortsword", "10 gp", "🗡", "Quick and light, uses Dexterity if that's better. 1d6 piercing.", { kind: "melee", range: 5, damage: "1d6[piercing]", ability: "finesse", light: true, mastery: "vex" }),
  weapon("rapier", "Rapier", "25 gp", "🤺", "A duellist's needle, uses Dexterity if that's better. 1d8 piercing.", { kind: "melee", range: 5, damage: "1d8[piercing]", ability: "finesse", mastery: "vex" }),
  weapon("dagger", "Dagger", "2 gp", "🔪", "Small enough for a boot, light enough to throw (20 ft, 60 at a disadvantage). 1d4 piercing.", { kind: "melee", range: 5, damage: "1d4[piercing]", ability: "finesse", light: true, thrown: [20, 60], mastery: "nick" }),
  weapon("shortbow", "Shortbow", "25 gp", "🏹", "1d6 piercing at up to 80 ft, or 320 at a disadvantage. Awkward with a foe next to you.", { kind: "ranged", range: 80, longRange: 320, damage: "1d6[piercing]", ability: "dex", twoHanded: true, mastery: "vex" }),
  weapon("longbow", "Longbow", "50 gp", "🏹", "1d8 piercing at up to 150 ft, or 600 at a disadvantage. Awkward with a foe next to you.", { kind: "ranged", range: 150, longRange: 600, damage: "1d8[piercing]", ability: "dex", twoHanded: true, mastery: "slow" }),
  weapon("light-crossbow", "Light crossbow", "25 gp", "🏹", "1d8 piercing at up to 80 ft, or 320 at a disadvantage. Point and pull.", { kind: "ranged", range: 80, longRange: 320, damage: "1d8[piercing]", ability: "dex", twoHanded: true, mastery: "slow" }),
  { key: "shield-item", name: "Shield", rarity: "mundane", value: "10 gp", icon: "🛡", slot: "shield", mods: { ac: 2 }, description: "+2 AC while you carry it. Takes up one hand, so no two-handed weapons.", tags: ["armour"] },
  { key: "leather", name: "Leather armour", rarity: "mundane", value: "10 gp", icon: "🦺", slot: "armour", armour: { base: 11 }, description: "Boiled and oiled. AC 11 plus your Dexterity modifier, and quiet.", tags: ["armour"] },
  { key: "studded-leather", name: "Studded leather", rarity: "mundane", value: "45 gp", icon: "🦺", slot: "armour", armour: { base: 12 }, description: "Leather with rivets where it counts. AC 12 plus your Dexterity modifier.", tags: ["armour"] },
  { key: "chain-shirt", name: "Chain shirt", rarity: "mundane", value: "50 gp", icon: "👕", slot: "armour", armour: { base: 13, dexMax: 2 }, description: "Rings between two layers of cloth. AC 13 plus Dexterity, up to +2.", tags: ["armour"] },
  { key: "scale-mail", name: "Scale mail", rarity: "mundane", value: "50 gp", icon: "🐟", slot: "armour", armour: { base: 14, dexMax: 2, noisy: true }, description: "Overlapping plates like a fish. AC 14 plus Dexterity, up to +2. Not for sneaking.", tags: ["armour"] },
  { key: "chain-mail", name: "Chain mail", rarity: "mundane", value: "75 gp", icon: "⛓", slot: "armour", armour: { base: 16, dexMax: 0, strength: 13, noisy: true }, description: "Head to knee in iron. AC 16 whatever your Dexterity. Needs Strength 13, or it slows you by 10 ft.", tags: ["armour"] },
  { key: "thieves-tools", name: "Thieves' tools", rarity: "mundane", value: "25 gp", icon: "🗝", description: "Picks, a small mirror and narrow pliers, for locks and traps that weren't meant for you.", tags: ["tool"] },
  { key: "holy-symbol", name: "Holy symbol", rarity: "mundane", value: "5 gp", icon: "☀", description: "The sign of what you believe in. Clerics cast through it, and the dead don't like looking at it.", tags: ["focus"] },
  { key: "spellbook", name: "Spellbook", rarity: "mundane", value: "50 gp", icon: "📕", description: "Every spell you know, in your own cramped hand. Don't get it wet.", tags: ["focus"] },
  { key: "potion-healing", name: "Potion of Healing", rarity: "common", value: "50 gp", icon: "🧪", description: "Red, and it glimmers when shaken. Drink it as a bonus action to heal 2d4+2, or give it to a friend next to you.", damage: "2d4+2", tags: ["potion", "consumable"], use: potion("potion-healing", "Potion of Healing", "2d4+2") },
  { key: "potion-greater", name: "Potion of Greater Healing", rarity: "uncommon", value: "200 gp", icon: "🧪", description: "A deeper red. Drink it as a bonus action to heal 4d4+4, or give it to a friend next to you.", damage: "4d4+4", tags: ["potion", "consumable"], use: potion("potion-greater", "Potion of Greater Healing", "4d4+4") },
  { key: "potion-superior", name: "Potion of Superior Healing", rarity: "rare", value: "2,000 gp", icon: "🧪", description: "Nearly black, and warm to the touch. Drink it as a bonus action to heal 8d4+8, or give it to a friend next to you.", damage: "8d4+8", tags: ["potion", "consumable"], use: potion("potion-superior", "Potion of Superior Healing", "8d4+8") },
  { key: "scroll-1", name: "Spell Scroll: Guiding Bolt", rarity: "common", value: "50 gp", icon: "📜", description: "Read it aloud to throw a Guiding Bolt (+5 to hit, 4d6 radiant), whoever you are. The writing burns away as you read.", tags: ["scroll", "consumable"], use: { key: "scroll-1", name: "Spell Scroll", icon: "📜", slot: "action", tags: ["magic"], target: "foe", range: 120, summary: "Read it to throw a Guiding Bolt: +5 to hit, 4d6 radiant. The scroll is used up.", effect: { attack: "5", damage: "4d6[radiant]" } } },
  { key: "scroll-3", name: "Spell Scroll: Fireball", rarity: "uncommon", value: "300 gp", icon: "📜", description: "Read it aloud for a Fireball (DC 15, 8d6 fire, 20 ft around a point). The writing burns away as you read. So does much else.", tags: ["scroll", "consumable"], use: { key: "scroll-3", name: "Spell Scroll", icon: "📜", slot: "action", tags: ["magic"], target: "point", range: 150, area: { radius: 20 }, summary: "Read it for a Fireball: DC 15 Dexterity save, 8d6 fire, half on a success. The scroll is used up.", effect: { damage: "8d6[fire]", save: { ability: "dex", dc: "15", half: true } } } },
  { key: "weapon-1", name: "+1 Longsword", rarity: "uncommon", value: "415 gp", icon: "⚔", slot: "weapon", description: "The edge never dulls. A longsword with +1 to attack and damage rolls: 1d8 slashing, 1d10 in two hands.", tags: ["weapon", "melee"], mods: { weapon: 1 }, weapon: { kind: "melee", range: 5, damage: "1d8[slashing]", versatile: "1d10[slashing]", ability: "str", mastery: "sap" } },
  { key: "weapon-2", name: "+2 Rapier", rarity: "rare", value: "4,025 gp", icon: "🤺", slot: "weapon", description: "It hums when drawn. A rapier with +2 to attack and damage rolls: 1d8 piercing, uses Dexterity if that's better.", tags: ["weapon", "melee"], mods: { weapon: 2 }, weapon: { kind: "melee", range: 5, damage: "1d8[piercing]", ability: "finesse", mastery: "vex" } },
  { key: "bag-holding", name: "Bag of Holding", rarity: "uncommon", value: "400 gp", icon: "👜", description: "Far larger inside than out: it swallows 500 pounds and always weighs 5. Don't put another one in it.", tags: ["wondrous"] },
  { key: "cloak-protection", name: "Cloak of Protection", rarity: "uncommon", value: "400 gp", icon: "🧥", slot: "worn", attune: true, mods: { ac: 1, save: 1 }, description: "Blades slide off it a little too often to be luck. +1 to AC and saving throws. Needs attuning.", tags: ["wondrous"] },
  { key: "ring-protection", name: "Ring of Protection", rarity: "rare", value: "4,000 gp", icon: "💍", slot: "worn", attune: true, mods: { ac: 1, save: 1 }, description: "A plain band that is always cool. +1 to AC and saving throws. Needs attuning.", tags: ["ring"] },
  { key: "boots-elvenkind", name: "Boots of Elvenkind", rarity: "uncommon", value: "400 gp", icon: "🥾", slot: "worn", mods: { "adv.stealth": 1 }, description: "Your steps make no sound at all. Advantage on Stealth checks.", tags: ["wondrous"] },
  { key: "goggles-night", name: "Goggles of Night", rarity: "uncommon", value: "400 gp", icon: "🥽", slot: "worn", description: "Smoked lenses in a leather strap. See in the dark out to 60 ft, in shades of grey.", tags: ["wondrous"], mods: { darkvision: 60 } },
  { key: "rope-climbing", name: "Rope of Climbing", rarity: "uncommon", value: "400 gp", icon: "🪢", description: "Sixty feet of silk that ties, knots and climbs by itself when you tell it to.", tags: ["wondrous"] },
  { key: "wand-missiles", name: "Wand of Magic Missiles", rarity: "uncommon", value: "400 gp", icon: "🪄", slot: "worn", description: "Point it and three darts of force fly out, never missing: 1d4+1 each. Seven charges, back after a long rest. Equip it to use it.", tags: ["wand"], resources: [{ key: "wand-missiles", name: "Wand charges", summary: "Each use of the Wand of Magic Missiles takes one.", max: "7", recharge: "long" }], use: { key: "wand-missiles", name: "Wand of Magic Missiles", icon: "🪄", slot: "action", tags: ["magic"], target: "foe", targets: 3, range: 120, cost: { resource: "wand-missiles", amount: 1 }, summary: "Three darts that never miss, 1d4+1 force damage each. Uses one of the wand's charges.", effect: { damage: "1d4+1[force]", count: 3 } } },
  { key: "amulet-health", name: "Amulet of Health", rarity: "rare", value: "4,000 gp", icon: "📿", slot: "worn", attune: true, mods: { "set.con": 19 }, description: "Your heart beats slow and strong. Your Constitution is 19 while you wear it. Needs attuning.", tags: ["wondrous"] },
  { key: "flame-tongue", name: "Flame Tongue Longsword", rarity: "rare", value: "4,015 gp", icon: "🔥", slot: "weapon", attune: true, description: "Say the word and the blade burns: a longsword that does 2d6 fire damage on top of 1d8 slashing. Needs attuning before it wakes.", tags: ["weapon", "melee"], mods: { extraDamage: "2d6[fire]" }, weapon: { kind: "melee", range: 5, damage: "1d8[slashing]", versatile: "1d10[slashing]", ability: "str", mastery: "sap" } },
  { key: "torch", name: "Torch", rarity: "mundane", value: "1 cp", icon: "🔦", description: "Burns for an hour and lights 20 ft around you. Smells of pitch.", tags: ["gear"] },
  { key: "rope", name: "Hempen rope (50 ft)", rarity: "mundane", value: "1 gp", icon: "🪢", description: "For climbing down wells and tying up people who ask too many questions.", tags: ["gear"] },
  { key: "rations", name: "Rations (1 day)", rarity: "mundane", value: "5 sp", icon: "🥖", description: "Hard biscuit, dried fruit, harder cheese. Everyone needs one a day on the road.", tags: ["gear"] },
  { key: "healer-kit", name: "Healer's kit", rarity: "mundane", value: "5 gp", icon: "🩹", description: "Bandages, salves and splints. Use your action to stop someone at 0 hit points from dying.", tags: ["gear"], use: { key: "healer-kit", name: "Healer's kit", icon: "🩹", slot: "action", target: "ally", range: 5, summary: "Bind a fallen friend's wounds: they're stable and stop rolling death saves.", effect: { status: { key: "stabilised", name: "Stabilised", summary: "No longer dying.", ends: "fight" } } } },
  { key: "caltrops", name: "Bag of caltrops", rarity: "mundane", value: "1 gp", icon: "📌", description: "Spikes that always land point up. Scatter them over a foe's path: Dexterity save (DC 15) or 1 damage and no more walking this turn.", tags: ["gear", "consumable"], use: { key: "caltrops", name: "Scatter caltrops", icon: "📌", slot: "action", target: "foe", range: 15, summary: "Dexterity save (DC 15) or the target takes 1 damage and can't move on its next turn. Uses the bag up.", effect: { damage: "1[piercing]", save: { ability: "dex", dc: "15", failStatus: { key: "lamed", name: "Lamed", summary: "Can't move.", ends: "turn-end", bad: true, mods: { speed: -60 } } } } } },
  { key: "holy-water", name: "Flask of holy water", rarity: "mundane", value: "25 gp", icon: "💧", description: "Blessed at a working altar. Throw it at something undead: Dexterity save (DC 12) or 2d8 radiant damage.", tags: ["gear", "consumable"], use: { key: "holy-water", name: "Throw holy water", icon: "💧", slot: "action", target: "foe", range: 20, summary: "An undead target makes a Dexterity save (DC 12) or takes 2d8 radiant damage. Uses the flask up.", effect: { onlyTag: "undead", damage: "2d8[radiant]", save: { ability: "dex", dc: "12" } } } },
  { key: "gem-10", name: "Banded agate (10 gp)", rarity: "mundane", value: "10 gp", icon: "🪨", description: "Brown and white stripes, polished by a river. Any jeweller gives 10 gold for it.", tags: ["gem"] },
  { key: "gem-50", name: "Bloodstone (50 gp)", rarity: "mundane", value: "50 gp", icon: "🩸", description: "Dark green flecked with red. Soldiers carry one for luck. Worth 50 gold.", tags: ["gem"] },
  { key: "gem-100", name: "Amber (100 gp)", rarity: "mundane", value: "100 gp", icon: "🟠", description: "Honey-gold, with something very old and very small caught inside. Worth 100 gold.", tags: ["gem"] },
  { key: "gem-500", name: "Black pearl (500 gp)", rarity: "mundane", value: "500 gp", icon: "⚫", description: "As dark as the water it came from. Worth 500 gold to the right buyer.", tags: ["gem"] },
  { key: "art-25", name: "Silver ewer (25 gp)", rarity: "mundane", value: "25 gp", icon: "🏺", description: "A wine jug chased with vines, a little dented. Worth 25 gold.", tags: ["art"] },
  { key: "art-250", name: "Gold-inlaid bone dice (250 gp)", rarity: "mundane", value: "250 gp", icon: "🎲", description: "A pair in a velvet case. They're loaded, very slightly. Worth 250 gold.", tags: ["art"] },
  ...([
    ["trinket-whistle", "Tin whistle", "🎵", "It sounds like distant thunder, whoever blows it."], ["trinket-eye", "Glass eye", "👁", "Always warm. It's never looking where you left it."],
    ["trinket-key", "Key with no teeth", "🗝", "It fits every lock and opens none of them."], ["trinket-map", "Map of a town that doesn't exist", "🗺", "The streets are named. Someone has marked a house."],
    ["trinket-ring", "Ring of braided hair", "⭕", "Three colours, plaited tight. Somebody loved somebody."], ["trinket-beetle", "Brass beetle", "🪲", "It ticks. Every so often it stops, as if listening."],
    ["trinket-letter", "Letter sealed with black wax", "✉", "Never opened. The name on the front is yours."], ["trinket-flower", "Pressed flower", "🌸", "Still smells of the sea."],
    ["trinket-die", "Wooden die", "🎲", "A six on every face. Nobody will play with you twice."], ["trinket-locket", "Locket", "📿", "A stranger's portrait. They look a little older each time you check."],
  ] as const).map(([key, name, icon, description]): ItemDef => ({ key, name, icon, description, rarity: "mundane", value: "a story", tags: ["trinket"] })),
];

// ------------------------------------------------------------------ monsters

export const SRD5_BESTIARY: MonsterDef[] = [
  { key: "giant-rat", name: "Giant Rat", art: "giant-rat", color: "#8a6f56", xp: 25, maxHp: 7, summary: "A rat the size of a hound. Dangerous in numbers.", tags: ["beast"],
    stats: { ac: 13, speed: 30 }, saves: { str: -2, dex: 3, con: 0, int: -4, wis: 0, cha: -3 },
    attacks: [{ name: "Bite", kind: "melee", range: 5, bonus: 5, damage: "1d4+3[piercing]" }],
    traits: [{ key: "pack-tactics", name: "Pack Tactics", summary: "Advantage when another of the pack is next to the target." }] },
  { key: "skeleton", name: "Skeleton", art: "skeleton", color: "#d8d2bd", xp: 50, maxHp: 13, summary: "Old bones held up by old orders. Blunt weapons shatter it.", tags: ["undead"],
    stats: { ac: 14, speed: 30, vulnerabilities: ["bludgeoning"], immunities: ["poison"] }, saves: { str: 0, dex: 3, con: 2, int: -2, wis: -1, cha: -3 },
    attacks: [{ name: "Shortsword", kind: "melee", range: 5, bonus: 5, damage: "1d6+3[piercing]" }, { name: "Shortbow", kind: "ranged", range: 80, longRange: 320, bonus: 5, damage: "1d6+3[piercing]" }] },
  { key: "drowned", name: "Drowned Dead", art: "drowned", color: "#5f8a86", xp: 50, maxHp: 15, summary: "Swollen, slow, and very hard to put down for good. Radiant damage does it.", tags: ["undead"],
    stats: { ac: 8, speed: 20, immunities: ["poison"] }, saves: { str: 1, dex: -2, con: 3, int: -4, wis: 0, cha: -3 },
    attacks: [{ name: "Slam", kind: "melee", range: 5, bonus: 3, damage: "1d8+1[bludgeoning]" }],
    traits: [{ key: "undead-fortitude", name: "Undead Fortitude", summary: "When a blow would finish it, it may stay up with 1 hit point. Radiant damage and critical hits prevent that." }] },
];

export const SRD5_SKILL_HELP: Record<string, string> = {
  athletics: "Climbing, swimming, jumping, shoving.", acrobatics: "Balance, tumbling, landing on your feet.", sleight: "Picking pockets, palming things, fiddly locks.", stealth: "Moving quietly, staying unseen.",
  arcana: "Knowing about magic and magical things.", history: "Knowing what happened, and to whom.", investigation: "Finding clues and working out what they mean.", nature: "Beasts, plants, weather and tides.", religion: "Gods, rites, and the restless dead.",
  animal: "Calming, guiding and reading animals.", insight: "Telling when someone is lying or hiding something.", medicine: "Treating wounds, and telling what caused them.", perception: "Noticing what's there: sounds, movement, ambushes.", survival: "Tracking, finding food, not getting lost.",
  deception: "Lying well.", intimidation: "Frightening people into it.", performance: "Holding an audience.", persuasion: "Winning people over honestly.",
};
