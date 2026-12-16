# D&D 5th Edition: SRD mechanics research (SRD 5.1 / SRD 5.2.1, CC-BY-4.0)

Research for the Table Top Assistant rules engine. Researched 2026-12-14.

**Scope:** only the openly licensed System Reference Documents. Mechanics are summarised in our own words. The short tables (numbers only) are reproduced so the default rule pack can be built. The attribution statements are quoted word for word because the licence requires that.

**Primary sources** (all fetched and text-extracted for this document):

| Ref | Document | URL |
|---|---|---|
| **[521]** | SRD 5.2.1 (CC-BY-4.0), published 2025-05-01. Page numbers below are the PDF's printed page numbers. | https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf |
| **[51]** | SRD 5.1 (CC-BY-4.0 edition) | https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf |
| **[51-OGL]** | SRD 5.1 (OGL 1.0a edition), used only for its Product Identity list | https://media.dndbeyond.com/compendium-images/srd/5.1/SRD-OGL_V5.1.pdf |
| **[SRD]** | Official SRD landing page (versions, FAQ, what's excluded) | https://www.dndbeyond.com/srd |
| **[CC]** | CC-BY-4.0 legal code | https://creativecommons.org/licenses/by/4.0/legalcode |
| **[API14] / [API24]** | 5e-srd-api, SRD 5.1 and SRD 5.2 data as JSON (code and data repos are MIT) | https://www.dnd5eapi.co/api/2014 · https://www.dnd5eapi.co/api/2024 · https://github.com/5e-bits/5e-database |
| **[O5e]** | Open5e API (mixed-licence catalogue; see warning in §1.5) | https://api.open5e.com/v2/documents/ |

**Recommendation:** ship two built-in packs.
- `dnd5e-srd-5.2.1` (the 2024 rules) is the default.
- `dnd5e-srd-5.1` (the 2014 rules) is optional.

Where the two versions differ, this document flags it with a **Δ5.1** marker. §10 collects all the differences.

---

## 1. Licence

### 1.1 Versions

| SRD | Licence | Notes |
|---|---|---|
| 5.1 | CC-BY-4.0 **or** OGL 1.0a (choose one) | Based on the 2014 rules |
| 5.2 / 5.2.1 | CC-BY-4.0 only | Based on the 2024 rules. 5.2.1 (May 2025) corrects 5.2.0 (April 2025). |

Source: [SRD]. Wizards states that all new SRD versions will be CC-BY-4.0 only, and that a CC-BY release can't be revoked.

### 1.2 What CC-BY-4.0 allows

Per [CC]:
- **Grant (§2(a)(1)):** we may copy, share and adapt the material worldwide, royalty-free and irrevocably. Commercial use is allowed; our project isn't commercial anyway.
- **Conditions (§3(a)):** when we share, we must:
  - keep the licensor's identification and notices;
  - provide a link to the licence;
  - **indicate whether we modified the material**, keeping any earlier modification notices.

  §3(a)(2) lets us meet these conditions "in any reasonable manner" for the medium, for example an About/Credits screen or a link.
- **No downstream restrictions (§2(a)(5)(B)):** we can't add terms or technical locks (DRM) that stop recipients using the SRD material. Our JSON export/import design already satisfies this.
- **Not licensed (§2(b)):**
  - trademark and patent rights. "Dungeons & Dragons", "D&D", logos and trade dress are **not** granted.
  - moral rights.
- **No endorsement (§2(a)(6)):** we must not imply that Wizards endorses the app.

### 1.3 Required attribution statements (verbatim)

**SRD 5.2.1** ([521] p.1, Legal Information):

> This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

**SRD 5.1** ([51] p.1):

> This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.

Both preambles add two requests:
- **Don't add any other attribution to Wizards** (or its parent or affiliates) beyond the statement above.
- We **may** say the work is "compatible with fifth edition" or "5E compatible".

**Implementation implications:**
- Every pack carries its attribution string. The UI shows it on a Credits/About page and on the pack details screen.
- When a DM edits an SRD-derived pack, the exporter should set `license.modified = true` and append a short change note. This satisfies the §3(a)(1)(B) "indicate modifications" duty.
- The app name and UI must not use "D&D" or "Dungeons & Dragons" as branding. Use wording like "5E-compatible ruleset (SRD 5.2.1)".

### 1.4 What is NOT in the SRD: never bundle it

Anything not in the SRD text is simply not licensed. The SRD 5.1 OGL edition lists **Product Identity** explicitly ([51-OGL] p.1). It is the best "do not ship" list:

| Category | Product Identity entries |
|---|---|
| Trademarks and product names | Dungeons & Dragons, D&D, Player's Handbook, Dungeon Master, Monster Manual, d20 System, Wizards of the Coast, d20 (as a trademark) |
| Settings and places | Forgotten Realms, Faerûn, Underdark, Red Wizard of Thay, the City of Union, Sigil, Lady of Pain |
| Planes | All the named planes, e.g. "Nine Hells of Baator", "Infinite Layers of the Abyss", "Clockwork Nirvana of Mechanus" |
| Books | Book of Exalted Deeds, Book of Vile Darkness |
| Proper names | All proper names, *including those used in the names of spells or items* |
| Creatures | beholder, gauth, carrion crawler, tanar'ri, baatezu, displacer beast, githyanki, githzerai, mind flayer, illithid, umber hulk, yuan-ti |

Additional SRD 5.2 omissions, per [SRD]:
- some classes (e.g. Artificer), species (e.g. Aasimar, Half-Elf, Half-Orc) and monsters (e.g. Beholder);
- named figures such as Strahd, Orcus and Tiamat;
- the "Between Adventures", "Fantasy-Historical Pantheons" and "Planes of Existence" sections;
- **Forgotten Realms** content.

Trademark-driven renames in 5.2: *Deck of Many Things* → **Mysterious Deck**; *Orb of Dragonkind* → **Dragon Orb**.

The SRD strips wizard-named spells (e.g. Bigby's, Mordenkainen's, Tasha's, Melf's) down to generic names, such as "Arcane Hand" and "Hideous Laughter". **Never restore the named versions.**

Edge cases found while checking the text:
- Some PI words appear incidentally inside SRD text:
  - "Tiamat" in the Dragon Orb entry ([521] Magic Items);
  - "beholder" as a Deck of Many Things card in [51];
  - "Underdark" as a terrain row in 5.2.1's Travel Terrain table ([521] p.192).
- These incidental mentions don't license the creatures or settings. Neutral labels are the safer choice, e.g. an "Underground" terrain.
- The aboleth **is** in both SRDs. The beholder and mind flayer are in neither.

The Fan Content Policy (linked from https://www.dndbeyond.com/creator-faq) covers unofficial fan works using Wizards IP. It is **not** a licence for us to bundle non-SRD content. DMs who import their own homebrew or packs take responsibility for those. The app should never host or bundle non-SRD content.

### 1.5 Data sources: licence hygiene

- **5e-srd-api / 5e-database** ([API14], [API24]) are convenient seed data. The code and repos are MIT, and the content is SRD-derived, so we still owe the SRD attribution.
- **Open5e** ([O5e]) mixes SRD documents with third-party OGL-only books (Kobold Press, etc.).
  - Import only the `srd-2014` and `srd-2024` document keys.
  - Never import OGL-only sources, because that would add OGL obligations.
- Keep a `source` field on every entity, e.g. `"SRD 5.2.1 p.180"`, so we can audit provenance.

---

## 2. Core resolution ([521] pp.5–9, Rules Glossary pp.176–191)

### 2.1 Ability scores and modifiers

- **Six abilities:** Strength, Dexterity, Constitution, Intelligence, Wisdom, Charisma. Scores range from 1 to 30.
- **Modifier** = `floor((score − 10) / 2)`. This exactly reproduces the SRD table (1 → −5 … 10–11 → +0 … 30 → +10).
- **Rounding rule:** global "round down" unless a rule says otherwise.
- **Character generation** ([521] p.21):
  - Standard Array: 15, 14, 13, 12, 10, 8.
  - Random: 4d6, drop lowest (`4d6kh3`), six times.
  - Point buy: 27 points. Costs: 8=0, 9=1, 10=2, 11=3, 12=4, 13=5, 14=7, 15=9.

### 2.2 D20 Tests: one mechanic, three kinds

`d20 + ability modifier + (Proficiency Bonus if proficient) + situational bonuses ≥ target` means success.

| Test | Target | Notes |
|---|---|---|
| Ability check | DC | A skill or tool proficiency adds PB. Expertise doubles PB. |
| Saving throw | DC | A creature may choose to fail. A creature lacking the ability score (e.g. an object) fails automatically. |
| Attack roll | AC | Melee uses Str and ranged uses Dex (Finesse allows either). A spell attack uses the caster's spellcasting ability. |

**Typical DCs** ([521] p.6):

| Difficulty | DC |
|---|---|
| Very easy | 5 |
| Easy | 10 |
| Medium | 15 |
| Hard | 20 |
| Very hard | 25 |
| Nearly impossible | 30 |

**Derived formulas:**
- Spell save DC = `8 + spellcasting mod + PB`.
- Spell attack = `spellcasting mod + PB`.
- Grapple/shove DC (5.2.1 Unarmed Strike) = `8 + Str mod + PB`.
- Base AC = `10 + Dex mod`. Armour or features replace it, and only one base calculation applies at a time.

### 2.3 Natural 20 and natural 1

- **Attack rolls only:** a natural 20 always hits and is a **Critical Hit**; a natural 1 always misses ([521] p.7).
- **Ability checks and saves:** natural 20 and natural 1 have **no** special effect under RAW (rules as written). Many tables house-rule this, so make it a pack option.
- **Death saves:** a natural 20 regains 1 HP; a natural 1 counts as two failures (see §3.6).

### 2.4 Advantage and Disadvantage ([521] pp.7–8)

- Roll 2d20 and keep the higher (Advantage) or the lower (Disadvantage).
- **No stacking:** multiple sources still mean only 2 dice.
- **Any Advantage plus any Disadvantage means neither**, regardless of how many sources there are on each side.
- **Rerolls with Adv/Dis:** reroll or replace only **one** of the two d20s, the player's choice. Example: Heroic Inspiration (**Δ5.1** "Inspiration", which grants advantage instead of a reroll).
- **Passive scores:** passive score = `10 + check bonus`, with +5 for Advantage and −5 for Disadvantage.
  - Passive Perception is the main one.
  - Initiative "score" (5.2.1 option) = `10 + Dex mod`, ±5 likewise.

### 2.5 Proficiency Bonus (characters by level, monsters by CR) ([521] p.8)

| Level or CR | 0–4 | 5–8 | 9–12 | 13–16 | 17–20 | 21–24 | 25–28 | 29–30 |
|---|---|---|---|---|---|---|---|---|
| PB | +2 | +3 | +4 | +5 | +6 | +7 | +8 | +9 |

- **Formula:** `2 + floor((max(level,1) − 1) / 4)`. Monsters at CR < 1 use +2.
- PB is added **at most once** per roll, even if several proficiencies apply.
- PB may be multiplied once and divided once, for example by Expertise (×2).

**Character advancement (XP to reach a level)** ([521] p.23): 1: 0 · 2: 300 · 3: 900 · 4: 2,700 · 5: 6,500 · 6: 14,000 · 7: 23,000 · 8: 34,000 · 9: 48,000 · 10: 64,000 · 11: 85,000 · 12: 100,000 · 13: 120,000 · 14: 140,000 · 15: 165,000 · 16: 195,000 · 17: 225,000 · 18: 265,000 · 19: 305,000 · 20: 355,000.

**Tiers of play** ([521] "Tiers of Play"): Tier 1 is levels 1–4, Tier 2 is 5–10, Tier 3 is 11–16, Tier 4 is 17–20. They are useful bands for loot (§6).

---

## 3. Combat ([521] pp.13–19)

### 3.1 Initiative and rounds

- A round is about 6 seconds.
- Initiative is a **Dexterity check**. The GM rolls once per group of identical monsters.
- **Ties:**
  - the GM orders tied monsters;
  - players order tied PCs;
  - the GM decides ties between a PC and a monster.
- **Surprise (5.2.1):** a surprised combatant has **Disadvantage on Initiative**. Being Invisible gives Advantage on Initiative, and being Incapacitated gives Disadvantage.
- **Δ5.1 surprise:** a surprised creature can't move or act on its first turn, and can't react until that turn ends.
- Monster stat blocks (5.2.1) list an initiative modifier and a fixed initiative score (`10 + mod`) for no-roll play.

### 3.2 Action economy per turn

| Resource | Amount | Notes |
|---|---|---|
| Movement | up to Speed | Can be split around actions. Difficult terrain costs +1 ft per ft. Standing up from Prone costs half Speed. |
| Action | 1 | Attack, Dash, Disengage, Dodge, Help, Hide, Influence, Magic, Ready, Search, Study, Utilize. **Δ5.1** list: Attack, Cast a Spell, Dash, Disengage, Dodge, Help, Hide, Ready, Search, Use an Object. |
| Bonus Action | max 1 | Only if a feature or spell grants one. |
| Reaction | 1 per round | Refreshes at the start of your turn. Opportunity Attack is the universal one. |
| Free object interaction | 1 | A second interaction needs the Utilize action. |
| Communication | brief speech is free | |

**Monster extras:**
- **Legendary Actions:**
  - N uses, taken right after another creature's turn;
  - uses regain at the start of the monster's own turn;
  - none while Incapacitated.
- **Recharge X–Y:** roll 1d6 at the start of each of the monster's turns; on a result of X–Y the ability is available again.
- **X/Day:** a fixed number of uses, regained on a Long Rest.

### 3.3 Attacks, AC, damage, critical hits

- **Attack:** `d20 + ability mod + PB (if proficient) + bonuses` vs AC.
- **Damage:** `weapon dice + same ability mod`. Damage can be reduced to 0 but never below 0.
- **Ranged attacks:**
  - Disadvantage beyond normal range; impossible beyond long range.
  - Disadvantage if an enemy that can see you and isn't Incapacitated is within 5 ft.
- **Unseen:**
  - attacking a target you can't see gives Disadvantage;
  - attacking a target that can't see you gives Advantage.
- **Critical hit** ([521] p.16):
  - roll **all of the attack's damage dice twice** (including riders such as Sneak Attack), then add modifiers **once**;
  - static (non-dice) damage is not doubled.
- **Crit range:** 20 by default. Features expand it: the Fighter Champion's **Improved Critical** crits on 19–20 ([521] p.49). Store crit range as data.
- **Auto-crits:** a hit on a **Paralyzed** or **Unconscious** creature from within 5 ft is a critical hit.
- **AoE damage:** roll damage once for all targets. A successful save for half damage means `floor(failed damage / 2)`.

### 3.4 Damage types (13)

Acid · Bludgeoning · Cold · Fire · Force · Lightning · Necrotic · Piercing · Poison · Psychic · Radiant · Slashing · Thunder ([521] p.180; [API14] `/damage-types` count = 13).

Damage types have no rules of their own; resistance, vulnerability and immunity key off them. Objects are immune to Poison and Psychic damage.

### 3.5 Resistance, Vulnerability, Immunity: math and ordering ([521] p.17)

1. **Immunity:** the damage of that type becomes 0 (it short-circuits the pipeline).
2. **Flat adjustments first:** bonuses, penalties and other multipliers (e.g. an aura reducing damage by 5).
3. **Resistance:** `floor(x / 2)`.
4. **Vulnerability:** `x × 2`.

- Multiple instances of Resistance (or of Vulnerability) to the same type count once.
- Resistance and Vulnerability to the same type both apply, in the order above.
- **Worked example** (from the SRD): 28 fire damage, −5 aura, Resistance to all damage, Vulnerability to fire.
  - The aura reduces it to 23.
  - Resistance halves it to 11 (rounded down).
  - Vulnerability doubles it to 22.
- Apply the pipeline **per damage instance and type**. An attack dealing 1d8 slashing + 2d6 fire is two instances.
- **Damage threshold** (objects and some creatures): an instance below the threshold does 0; at or above it, the full amount applies.
- **Δ5.1:**
  - same ordering ("resistance and then vulnerability are applied after all other modifiers", [API14] `/rules/damage-resistance-and-vulnerability`);
  - 5.1 stat blocks commonly have **conditional** resistances, e.g. "bludgeoning, piercing and slashing from nonmagical attacks", so the schema needs an optional `condition` on resistances.

### 3.6 Hit points, dropping to 0, death saves, temporary HP ([521] pp.16–19)

- **HP:** HP can't go below 0 or above the maximum. A creature at half HP or lower is **Bloodied**, a 5.2.1 tag with no effect of its own.
- **Monsters:** die at 0 HP; the GM may treat important ones like PCs.
- **Instant death:**
  - when damage reduces a PC to 0 HP, if the *remaining* damage is ≥ the HP maximum, the PC dies;
  - a creature also dies if its HP maximum reaches 0.
- **Non-lethal option:** a melee attack that would drop a creature to 0 can leave it at 1 HP and Unconscious instead.
- **Death saving throw:** made at the start of each turn at 0 HP. It is a flat d20 with no ability modifier.
  - **10 or more** is a success; **9 or less** is a failure.
  - A **natural 1** counts as 2 failures. A **natural 20** regains 1 HP (the creature wakes).
  - **3 successes** means Stable; **3 failures** means death. The two counts are not necessarily consecutive.
  - Both counts reset on regaining any HP or becoming Stable.
  - **Taking damage at 0 HP:**
    - normal damage counts as 1 failure;
    - damage from a critical hit counts as 2 failures;
    - damage ≥ the HP maximum means instant death.
  - **Stabilise:** the Help action plus a successful DC 10 Wisdom (Medicine) check.
  - A Stable creature that isn't healed regains 1 HP after 1d4 hours.
- **Temporary HP:**
  - lost first, before real HP;
  - **don't stack:** keep either the old or the new pool (the recipient chooses), never the sum;
  - not healing, can't be healed, and don't wake a creature at 0 HP;
  - last until depleted or until a Long Rest (5.2.1), unless the source says otherwise.
- **Healing:** can't exceed the HP maximum.
- **Rests:**
  - **Short Rest:** 1 hour. Spend Hit Point Dice: roll each die + Con mod, minimum 1 HP per die.
  - **Long Rest:** 8 hours. Regain all HP and all spent HD, and reduce Exhaustion by 1.
  - **Δ5.1 Long Rest:** regains only half the total HD.

### 3.7 Concentration ([521] p.179)

- Only one Concentration effect at a time. Starting another one ends the first.
- **On taking damage:** make a Con save with DC = `max(10, floor(damage / 2))`, **capped at 30** (the 5.2.1 cap). Make one save per damage source.
- **Δ5.1:** same DC formula, with no explicit cap ([API14] `/rules/duration`).
- Concentration also ends when the caster becomes Incapacitated or dies.

### 3.8 Conditions (15)

Conditions don't stack with themselves, except Exhaustion. In 5.2.1, Immunity to a condition means it has no effect.

| Condition | 5.2.1 mechanical effect (summary) | Δ5.1 differences |
|---|---|---|
| **Blinded** | Can't see. Auto-fails sight-based checks. Attacks **against** it have Adv; its attacks have Dis. | same |
| **Charmed** | Can't attack the charmer or target it with harmful effects. The charmer has Adv on social checks against it. | same |
| **Deafened** | Can't hear. Auto-fails hearing-based checks. | same |
| **Exhaustion** | Cumulative levels 1–6. Every d20 Test gets **−2 × level**. Speed −**5 ft × level**. Level 6 means death. A Long Rest removes 1 level. | 6-level ladder instead ([API14] `/conditions/exhaustion`): (1) Dis on checks; (2) Speed halved; (3) Dis on attacks and saves; (4) HP max halved; (5) Speed 0; (6) death. Effects are cumulative. |
| **Frightened** | Dis on checks and attacks while the source is in line of sight. Can't willingly move closer to it. | same |
| **Grappled** | Speed 0. Dis on attacks against anyone other than the grappler. The grappler can drag it (+1 ft cost per ft unless it is Tiny or 2+ sizes smaller). Escape uses an action: Str (Athletics) or Dex (Acrobatics) vs the escape DC. | Speed 0 only. Escape is a contested check. |
| **Incapacitated** | No actions, Bonus Actions or Reactions. Concentration breaks. Can't speak. Dis on Initiative. | Only "no actions or reactions". |
| **Invisible** | Adv on Initiative. Unaffected by effects that need to see it. Attacks against it have Dis; its attacks have Adv (unless the other creature can see it). | Counts as heavily obscured for hiding. No initiative clause. |
| **Paralyzed** | Incapacitated. Speed 0. Auto-fails Str/Dex saves. Attacks against it have Adv. A hit from within 5 ft is a critical hit. | also "can't move or speak" |
| **Petrified** | Turned to an inanimate substance (weight ×10, no ageing). Incapacitated. Speed 0. Attacks against it have Adv. Auto-fails Str/Dex saves. Resistance to all damage. Immune to Poisoned. | Immune to poison **and disease** (suspended). Unaware of surroundings. |
| **Poisoned** | Dis on attack rolls and ability checks. | same |
| **Prone** | Can only crawl, or spend half Speed to stand. Dis on its attacks. Attacks against it have Adv from within 5 ft, otherwise Dis. | same |
| **Restrained** | Speed 0. Attacks against it have Adv; its attacks have Dis. Dis on Dex saves. | same |
| **Stunned** | Incapacitated. Auto-fails Str/Dex saves. Attacks against it have Adv. (5.2.1 does **not** set Speed 0.) | "can't move", speaks only falteringly |
| **Unconscious** | Incapacitated **and Prone**; drops held items (stays Prone when it ends). Speed 0. Attacks against it have Adv. Auto-fails Str/Dex saves. A hit from within 5 ft is a critical hit. Unaware. | same in substance |

Several conditions are built from others (Paralyzed, Petrified, Stunned and Unconscious include Incapacitated), so the schema should support `includes`.

### 3.9 Cover ([521] p.15)

| Degree | Benefit | Typical source |
|---|---|---|
| Half | +2 AC and Dex saves | A creature, or an object covering ≥ ½ of the target |
| Three-quarters | +5 AC and Dex saves | An object covering ≥ ¾ |
| Total | Can't be targeted directly (AoE can still reach it around corners) | Fully covered |

- Only the best degree of cover applies; degrees don't add up.
- Cover counts only when the attack or effect originates on the far side of it.

---

## 4. Character sheet fields (data model)

| Field | Shape / rule | Source |
|---|---|---|
| Ability scores | `{str,dex,con,int,wis,cha}: 1–30`; modifier is derived | [521] p.5 |
| Saving throws | Proficiency flag per ability; bonus = mod + PB·prof | p.7 |
| Skills (18) | Proficiency level `none \| proficient \| expertise`; bonus = ability mod + PB×{0,1,2} | p.9 |
| Passive Perception | `10 + Wis(Perception) bonus` ±5 for Adv/Dis | pp.22, 186 |
| Level, XP, class levels | Multiclass list `[{class, level, subclass}]`; total level drives PB | pp.23–26 |
| HP | max, current, temp; Hit Dice per class die (spent/total) | p.22 |
| Death saves | successes 0–3, failures 0–3, stable flag | pp.17–18 |
| AC | Base calculation id plus modifiers; shield bonus | p.7 |
| Initiative | Dex mod plus bonuses; optional fixed score | p.184 |
| Speed | walk, plus optional climb/fly/swim/burrow; `hover` flag | p.188 |
| Size, creature type | see §5 | |
| Senses | darkvision / blindsight / tremorsense / truesight ranges (ft) | pp.177–191 (glossary) |
| Proficiencies | armour training, weapons, tools, languages | |
| Spellcasting | ability, save DC, attack bonus, slots by level (max/used), pact slots, prepared list, concentration target | p.104ff |
| Conditions | list of `{id, level?, source, duration}` | |
| Resist / vuln / immune | per damage type; condition immunities | |
| Inventory | items with qty, weight, equipped/attuned; **max 3 attuned** | p.177 |
| Currency | cp, sp, ep, gp, pp | p.89 |
| Heroic Inspiration | boolean (max 1) | p.8 |
| Exhaustion | 0–6 | |

### 4.1 Skills (18) and governing ability ([521] p.9)

| Ability | Skills |
|---|---|
| Str | Athletics |
| Dex | Acrobatics, Sleight of Hand, Stealth |
| Int | Arcana, History, Investigation, Nature, Religion |
| Wis | Animal Handling, Insight, Medicine, Perception, Survival |
| Cha | Deception, Intimidation, Performance, Persuasion |

Con has no skills. Each mapping is the *usual* pairing: the GM may call for a different ability, e.g. Str (Intimidation). Store each skill's ability as a default, not a hard lock.

**5.2.1 tool + skill rule:** being proficient in both the relevant tool and the skill gives Advantage on the check.

### 4.2 Classes: Hit Die, HP and saving throw proficiencies ([521] class "Core Traits" tables)

| Class | Hit Die | Level-1 HP | HP per later level (fixed) | Save proficiencies |
|---|---|---|---|---|
| Barbarian | d12 | 12 + Con | 7 + Con | Str, Con |
| Fighter | d10 | 10 + Con | 6 + Con | Str, Con |
| Paladin | d10 | 10 + Con | 6 + Con | Wis, Cha |
| Ranger | d10 | 10 + Con | 6 + Con | Str, Dex |
| Bard | d8 | 8 + Con | 5 + Con | Dex, Cha |
| Cleric | d8 | 8 + Con | 5 + Con | Wis, Cha |
| Druid | d8 | 8 + Con | 5 + Con | Int, Wis |
| Monk | d8 | 8 + Con | 5 + Con | Str, Dex |
| Rogue | d8 | 8 + Con | 5 + Con | Dex, Int |
| Warlock | d8 | 8 + Con | 5 + Con | Wis, Cha |
| Sorcerer | d6 | 6 + Con | 4 + Con | Con, Cha |
| Wizard | d6 | 6 + Con | 4 + Con | Int, Wis |

- **Generic rules:**
  - Level-1 HP = maximum Hit Die value + Con mod.
  - Each later level adds either `roll(HD) + Con` (minimum 1) or the fixed value `HD/2 + 1 + Con`.
- **Multiclass:** a multiclassed character gets only the *first* class's saving throw proficiencies.
- **Species** (5.2.1): Dragonborn, Dwarf, Elf, Gnome, Goliath, Halfling, Human, Orc, Tiefling. Speed 30 ft is typical; several species have Darkvision 60 ft (some 120 ft).

### 4.3 Spell slots: table shape

- **Full casters** (Bard, Cleric, Druid, Sorcerer, Wizard) and the **Multiclass Spellcaster** table share one shape:
  - `slots[casterLevel 1..20] = [L1..L9]` (9 columns, with `—` meaning 0);
  - example rows: L1 = `[2]`, L3 = `[4,2]`, L5 = `[4,3,2]`, L20 = `[4,3,3,3,3,2,2,1,1]` ([521] p.26).
- **Half casters** (Paladin, Ranger): have their own per-class table. In 5.2.1 they get slots from level 1.
- **Multiclass caster level** = full-caster levels + `ceil(Paladin + Ranger levels / 2)` (5.2.1). **Δ5.1** rounds down.
- **Warlock Pact Magic** is a separate pool:
  - all slots share one slot level and recover on a **Short Rest**;
  - columns are `slotCount` and `slotLevel` per Warlock level, e.g. L1 = 1 slot at level 1, L5 = 2 slots at level 3, L11 = 3 slots at level 5 ([521] p.71).
- **Schema:** `spellcasting.progressions: { full: number[20][9], half: number[20][9], pact: {count, level}[20] }`, plus a class → progression mapping.

### 4.4 Currency ([521] p.89; [51] p.62 "Standard Exchange Rates")

| Coin | cp | sp | ep | gp | pp |
|---|---|---|---|---|---|
| 1 cp | 1 | 1/10 | 1/50 | 1/100 | 1/1000 |
| 1 sp | 10 | 1 | 1/5 | 1/10 | 1/100 |
| 1 ep | 50 | 5 | 1 | 1/2 | 1/20 |
| 1 gp | 100 | 10 | 2 | 1 | 1/10 |
| 1 pp | 1000 | 100 | 20 | 10 | 1 |

- **Storage:** keep integer **copper** internally (`cp` as base unit) to avoid floating point.
- **Weight:** 50 coins = 1 lb.
- **Selling:** equipment sells for half its cost. Gems, art objects and trade goods sell at full value.

### 4.5 Equipment fields

- **Weapons:**
  - name, category (Simple/Martial), melee/ranged, damage dice and type, properties, mastery (5.2.1), cost, weight;
  - range `normal/long`;
  - properties: Ammunition, Finesse, Heavy, Light, Loading, Range, Reach, Thrown, Two-Handed, Versatile (dice).
- **Armour:** category (Light/Medium/Heavy/Shield), AC formula, Str requirement, Stealth disadvantage, don/doff time.
- **Encumbrance:** carrying capacity = Str × 15 lb (Small/Medium); drag/lift/push = Str × 30 lb ([521] p.178).
- **Light sources:**

| Source | Bright light | Dim light (additional) | Shape |
|---|---|---|---|
| Candle | 5 ft | 5 ft | radius |
| Torch | 20 ft | 20 ft | radius |
| Lamp | 15 ft | 30 ft | radius |
| Hooded Lantern | 30 ft | 30 ft | radius |
| Bullseye Lantern | 60 ft | 60 ft | cone |

---

## 5. Monster stat block schema ([521] pp.188–189 "Stat Block", pp.254–257)

```
name, size (or size options), type, tags[] (descriptive tags such as "Wizard", "Demon"), alignment
ac, initiative {mod, score}, hp {average, formula "NdX+M"}
speed {walk, burrow?, climb?, fly?, swim?, hover?}
abilities {str..cha: score}, saves {ability: bonus}   // 5.2.1 table shows mod + save per ability
skills {skill: bonus}
resistances[], vulnerabilities[], immunities {damage[], conditions[]}
gear[] (retrievable equipment)   // 5.2.1 only
senses {blindsight?, darkvision?, tremorsense?, truesight?, passivePerception}
languages[], telepathy?
cr, xp, pb                       // xp may be overridden, e.g. "CR 0 = 0 or 10 XP"
traits[], actions[], bonusActions[], reactions[], legendaryActions {uses, usesInLair?, options[]}
usage: per-feature "X/Day" | "Recharge X–Y" | "Recharge after Short/Long Rest"
attack entries: {kind: melee|ranged, bonus, reach|range, target, onHit[], onMiss?, onHitOrMiss?}
save entries:   {ability, dc, area/targets, onFail[], onSuccess[] ("half damage")}
damage notation: "avg (dice)" e.g. 5 (1d6 + 2). The GM uses either the average or the roll, never both.
```

Monster HP: the Hit Die size depends on creature size. HP = `NdX + N × Con mod` (e.g. 2d8 + 2 with Con 12).

Reference JSON shape: [API14] `/monsters/goblin` (fields: `size`, `type`, `armor_class[]`, `hit_points`, `hit_dice`, `speed{}`, `senses{}`, `challenge_rating`, `proficiency_bonus`, `xp`, `actions[].damage[]{damage_type, damage_dice}`).

### 5.1 Size categories ([521] p.14 Creature Size and Space; p.255 Hit Dice by Size)

| Size | Space | Grid squares (5 ft) | Monster Hit Die (avg) |
|---|---|---|---|
| Tiny | 2½ × 2½ ft | 4 per square | d4 (2½) |
| Small | 5 × 5 ft | 1 | d6 (3½) |
| Medium | 5 × 5 ft | 1 | d8 (4½) |
| Large | 10 × 10 ft | 4 (2×2) | d10 (5½) |
| Huge | 15 × 15 ft | 9 (3×3) | d12 (6½) |
| Gargantuan | 20 × 20 ft | 16 (4×4) | d20 (10½) |

- **Δ5.1:** Gargantuan is "20 × 20 ft or larger".
- **Moving through spaces:** a creature can pass through the space of:
  - an ally;
  - an Incapacitated creature;
  - a Tiny creature;
  - a creature 2+ sizes different from it.

  Other occupied spaces count as Difficult Terrain.

### 5.2 Creature types (14) ([521] pp.179, 254)

Aberration · Beast · Celestial · Construct · Dragon · Elemental · Fey · Fiend · Giant · Humanoid · Monstrosity · Ooze · Plant · Undead.

These are the same in 5.1. Types have no rules of their own; effects reference them.

### 5.3 CR → XP and PB ([521] p.256)

| CR | XP | CR | XP | CR | XP |
|---|---|---|---|---|---|
| 0 | 0 or 10 | 6 | 2,300 | 17 | 18,000 |
| 1/8 | 25 | 7 | 2,900 | 18 | 20,000 |
| 1/4 | 50 | 8 | 3,900 | 19 | 22,000 |
| 1/2 | 100 | 9 | 5,000 | 20 | 25,000 |
| 1 | 200 | 10 | 5,900 | 21 | 33,000 |
| 2 | 450 | 11 | 7,200 | 22 | 41,000 |
| 3 | 700 | 12 | 8,400 | 23 | 50,000 |
| 4 | 1,100 | 13 | 10,000 | 24 | 62,000 |
| 5 | 1,800 | 14 | 11,500 | 25 | 75,000 |
| | | 15 | 13,000 | 26 | 90,000 |
| | | 16 | 15,000 | 27 | 105,000 |
| | | | | 28 | 120,000 |
| | | | | 29 | 135,000 |
| | | | | 30 | 155,000 |

- **Storage:** store CR as a decimal (0.125, 0.25, 0.5) plus a display string.
- **Encounter budget (5.2.1, [521] p.202):** XP per character by party level and difficulty (Low / Moderate / High):

| Level | Low | Moderate | High | Level | Low | Moderate | High |
|---|---|---|---|---|---|---|---|
| 1 | 50 | 75 | 100 | 11 | 1,900 | 2,900 | 4,100 |
| 2 | 100 | 150 | 200 | 12 | 2,200 | 3,700 | 4,700 |
| 3 | 150 | 225 | 400 | 13 | 2,600 | 4,200 | 5,400 |
| 4 | 250 | 375 | 500 | 14 | 2,900 | 4,900 | 6,200 |
| 5 | 500 | 750 | 1,100 | 15 | 3,300 | 5,400 | 7,800 |
| 6 | 600 | 1,000 | 1,400 | 16 | 3,800 | 6,100 | 9,800 |
| 7 | 750 | 1,300 | 1,700 | 17 | 4,500 | 7,200 | 11,700 |
| 8 | 1,000 | 1,700 | 2,100 | 18 | 5,000 | 8,700 | 14,200 |
| 9 | 1,300 | 2,000 | 2,600 | 19 | 5,500 | 10,700 | 17,200 |
| 10 | 1,600 | 2,300 | 3,100 | 20 | 6,400 | 13,200 | 22,000 |

The encounter budget is the per-character value × party size; spend it on monsters' XP.

- **Δ5.1:** the SRD 5.1 has no encounter-building thresholds; those were DMG-only.

---

## 6. Loot and treasure

### 6.1 What the SRD does and does **not** contain

- **Neither SRD 5.1 nor SRD 5.2.1 contains the Individual Treasure or Treasure Hoard tables, or the "Magic Item Table A–I" rolls.** These are Dungeon Master's Guide content.
  - Verified by full-text search of both PDFs: no matches for "hoard table", "individual treasure" or "Magic Item Table".
  - **Do not copy DMG numbers.** Our chest tables must be our own design.
- **What the SRD does give us:**

| SRD content | Where |
|---|---|
| Magic item **categories** (9): Armor, Potions, Rings, Rods, Scrolls, Staffs, Wands, Weapons, Wondrous Items | [521] p.204 |
| Magic item **rarity** tiers: Common, Uncommon, Rare, Very Rare, Legendary, Artifact. Every SRD magic item has a rarity. | [521] pp.205–206; [51] per-item |
| **Values by rarity** (5.2.1 only) | [521] p.206 (table below) |
| Spell scroll scribing cost by spell level | [521] p.103 (table below) |
| Selling rule (half price for equipment; full for gems, art and trade goods) | [521] p.89 |
| Trinkets d100 table (flavour loot) | [521] p.26 |
| Potion Miscibility d100 table | [521] p.204 |
| Coins and exchange rates | §4.4 ([521] p.89; [51] p.62) |
| Monster **Gear** entries (5.2.1), i.e. retrievable equipment | [521] p.255 |

**Magic item values by rarity (5.2.1):**

| Rarity | Value (GP) |
|---|---|
| Common | 100 |
| Uncommon | 400 |
| Rare | 4,000 |
| Very Rare | 40,000 |
| Legendary | 200,000 |
| Artifact | Priceless |

- **Adjustments:**
  - **halve** the value for consumables other than Spell Scrolls;
  - a Spell Scroll is worth **double** its scribing cost;
  - add the base item's cost for magic weapons and armour (e.g. +1 Plate = 4,000 + 1,500 = 5,500 GP).
- **Δ5.1:** the SRD 5.1 gives rarities but **no prices**. The DMG's price *ranges* per rarity are not in any SRD and could not be cited from an SRD source. Use the 5.2.1 fixed values as defaults in both packs.

**Spell scroll scribing cost (5.2.1):**

| Spell level | Cantrip | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
|---|---|---|---|---|---|---|---|---|---|---|
| Cost (GP) | 15 | 25 | 100 | 150 | 1,000 | 1,500 | 10,000 | 12,500 | 15,000 | 50,000 |

### 6.2 Proposed loot model (our own design, not SRD)

Model chests as **weighted, nestable roll tables**, banded by **tier**. The SRD's Tiers of Play are 1–4, 5–10, 11–16 and 17–20; map monster CR to a tier with the same breakpoints.

- **`LootTable`:**
  - `rolls` is a dice formula, e.g. `"1d4"`;
  - `entries[]` each have a `weight`;
  - an optional `dieOverride` (e.g. `d100` with ranges) supports printed-style tables;
  - `unique: true` prevents duplicate draws within one opening.
- **Entry kinds:**
  - `coins`: dice per denomination, with an optional multiplier, e.g. `{gp:"2d6*10"}`;
  - `item`: a fixed item id plus quantity dice;
  - `itemQuery`: draw randomly from the catalogue by `{category?, rarity?, tags?, consumable?}`, which works for any SRD item set;
  - `table`: roll on another table (nesting);
  - `valuable`: a gem or art object with a value and a name generator;
  - `nothing`.
- **Guarantees:** `guaranteed[]` entries are always included. `budget` mode (optional) keeps drawing until the total GP value hits a dice-rolled target, using the rarity values above.
- **Generated loot carries provenance** (table id, seed, rolls) so the DM can re-roll or audit it. Seeded PRNG gives reproducible chests.
- An example table is shown in §9. The weights there are **placeholders invented for this doc, not DMG figures**.

---

## 7. Dice notation conventions

- **SRD usage:**
  - `NdX`, `NdX + M`, `NdX − M`, and `1d100` / `d100` (percentile);
  - stat blocks show `avg (NdX + M)`, e.g. `4 (1d4 + 2)`;
  - "Recharge 5–6" means roll 1d6 at turn start;
  - multipliers appear as text, e.g. "2d6 × 10 feet" for encounter distance and "Str × 15 lb".
- **Advantage / Disadvantage:** not notated in the SRD. Use keep-highest/keep-lowest: `2d20kh1` / `2d20kl1`. Ability generation is `4d6kh3` (also written `4d6dl1`).
- **Rerolls and minimums**, using Great Weapon Fighting as the test case:
  - **Δ5.1:** reroll a damage die showing 1 or 2 **once** and keep the new result → `NdXro<=2`.
  - **5.2.1:** treat any 1 or 2 as a 3 → `NdXmin3`.
  - The engine needs both `reroll-once(condition)` and `min(N)` modifiers. A recursive `rr` is also useful for other systems.
- **Crit doubling:** apply to the **dice term count**, not to the total. `1d8+3` becomes `2d8+3`, and every dice term in the attack's damage is doubled.
- **Exploding dice** (`!`, `!!` compounding): **not used in 5e**. Include the operator for other systems, e.g. Savage Worlds "aces", and disable it in the 5e pack.
- **Proposed grammar** (prior art: Roll20 and Foundry VTT; their exact operator spellings were not re-verified for this doc):
  - `NdX[kh|kl|dh|dl n][r|ro|rr cond][min n][max n][! cond] (+|-|*|/ term)*`
  - conditions: `=n`, `<=n`, `>=n`;
  - `floor()` on `/` by default, matching the SRD's round-down rule;
  - variables like `@str.mod`, `@pb`, `@level`, `@cr`.

---

## 8. Exploration and travel

### 8.1 Grid ([521] p.13 "Playing on a Grid")

- 1 square = **5 ft**, so Speed in squares = Speed / 5 (30 ft = 6 squares).
- **Diagonals:** entering any adjacent square, including diagonal ones, costs 1 square. Difficult terrain costs 2 squares.
- Diagonal moves can't cut the corner of a wall or a square-filling obstacle.
- **Range on the grid:** count squares from a square adjacent to one creature to the other's space, by the shortest route.
- **Δ5.1:** the SRD 5.1 has no grid section. The alternating 5/10 diagonal rule is a DMG optional rule, not SRD. Offer it as a `grid.diagonal: "uniform" | "alternating" | "euclidean"` option.
- **Areas of effect** (5.2.1): Cone, Cube, Cylinder, Emanation, Line, Sphere ([521] pp.177–189). A cone's width at any point equals its distance from the origin.
  - **Δ5.1** has no "Emanation" shape.

### 8.2 Travel pace ([521] pp.12–13; Δ5.1 [51] p.84)

| Pace | per minute | per hour | per day (8 h) | 5.2.1 effect | Δ5.1 effect |
|---|---|---|---|---|---|
| Fast | 400 ft | 4 mi | 30 mi | Dis on Wis (Perception/Survival) and Dex (Stealth) | −5 passive Perception |
| Normal | 300 ft | 3 mi | 24 mi | Dis on Dex (Stealth) | — |
| Slow | 200 ft | 2 mi | 18 mi | Adv on Wis (Perception/Survival) | can use Stealth |

- **Mounts:** can travel at double pace for 1 hour, then need a rest.
- **Forced march (past 8 h):** a Con save at the end of each extra hour, DC `10 + hours past 8`. Failure gives 1 Exhaustion level.
- **Special movement** (5.2.1):
  - mph = Speed ÷ 10;
  - Fast = day × 4/3 and Slow = day × 2/3 (both rounded down).
- **Travel terrain (5.2.1, [521] p.192):** per terrain, a max pace, an encounter distance roll, and foraging / navigation / search DCs. Example: Forest has max pace Normal, encounter distance 2d8×10 ft, and DCs 10/15/15. Model this as a table with columns `{terrain, maxPace, encounterDistance, forageDC, navigateDC, searchDC}`.

### 8.3 Light and vision ([521] p.11, glossary)

- **Illumination levels:** Bright Light, Dim Light (Lightly Obscured), Darkness (Heavily Obscured).
- **Lightly Obscured:** Dis on sight-based Wis (Perception) checks.
- **Heavily Obscured:** effectively Blinded for seeing into that area.
- **Senses:**

| Sense | Effect within its range |
|---|---|
| Darkvision | Dim Light counts as Bright, and Darkness as Dim. In Darkness, colours appear only as grey. |
| Blindsight | Perceives without sight, including Invisible creatures, unless they are behind Total Cover. |
| Tremorsense | Pinpoints creatures and moving things touching the same surface or liquid. It isn't sight. |
| Truesight | Sees through normal and magical Darkness, Invisibility and visual illusions. Sees true forms and into the Ethereal Plane. |

- **Dynamic-lighting data:** per light source, `brightRadius`, `dimRadius` and `shape` (radius/cone); per token, the sense ranges.

### 8.4 Hiding and other exploration hooks (5.2.1)

- **Hide:** DC 15 Dex (Stealth) while Heavily Obscured or behind ¾/Total Cover, and out of line of sight.
  - On success the creature is Invisible while hidden.
  - The check total becomes the DC for others' Wis (Perception) checks to find it.
- **Falling:** 1d6 Bludgeoning per 10 ft, max 20d6, and the creature lands Prone.
- **Suffocation:** breath held for `1 + Con mod` minutes (minimum 30 s).
- **Food and water:** per-size needs table.

---

## 9. Proposed "ruleset pack" JSON schema (sketch)

**Design goals:**
- Everything a DM might tweak is **data**.
- Formulas are strings in the §7 grammar, evaluated by the engine.
- Behaviours such as conditions are **declarative effect primitives**, not code.
- Packs can `extend` another pack and override by `id`.

```jsonc
{
  "schema": "tta.ruleset-pack/1",
  "id": "dnd5e-srd-5.2.1",
  "name": "5E-compatible rules (SRD 5.2.1)",
  "version": "1.0.0",
  "extends": null,                       // or "dnd5e-srd-5.2.1" for a house-rules pack
  "license": {
    "spdx": "CC-BY-4.0",
    "attribution": "This work includes material from the System Reference Document 5.2.1 (\"SRD 5.2.1\") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.",
    "modified": false,                   // exporter flips to true on any DM edit
    "changes": []                        // ["2026-12-14: crit mode set to max_plus_roll"]
  },

  "dice": {
    "grammar": "tta-dice/1",
    "rounding": "floor",                 // SRD: always round down unless stated
    "allowExploding": false
  },

  "abilities": [
    { "id": "str", "name": "Strength", "abbr": "Str" },
    { "id": "dex", "name": "Dexterity", "abbr": "Dex" }
    // con, int, wis, cha
  ],
  "abilityScore": { "min": 1, "max": 30, "modifier": "floor((@score - 10) / 2)" },
  "abilityGeneration": {
    "standardArray": [15, 14, 13, 12, 10, 8],
    "roll": "4d6kh3",
    "pointBuy": { "budget": 27, "costs": { "8": 0, "9": 1, "10": 2, "11": 3, "12": 4, "13": 5, "14": 7, "15": 9 } }
  },
  "proficiencyBonus": { "formula": "2 + floor((max(@level, 1) - 1) / 4)", "maxStack": 1 },
  "proficiencyLevels": [
    { "id": "none", "mult": 0 }, { "id": "half", "mult": 0.5 },
    { "id": "proficient", "mult": 1 }, { "id": "expertise", "mult": 2 }
  ],

  "skills": [
    { "id": "acrobatics", "name": "Acrobatics", "ability": "dex" },
    { "id": "athletics", "name": "Athletics", "ability": "str" }
    // ... 18 total, see §4.1
  ],
  "difficultyClasses": [
    { "label": "Very easy", "dc": 5 }, { "label": "Easy", "dc": 10 }, { "label": "Medium", "dc": 15 },
    { "label": "Hard", "dc": 20 }, { "label": "Very hard", "dc": 25 }, { "label": "Nearly impossible", "dc": 30 }
  ],

  "tests": {
    "base": "1d20",
    "advantage": "2d20kh1",
    "disadvantage": "2d20kl1",
    "advantageStacking": "binary",       // any adv + any dis = straight roll
    "rerollWithAdvantage": "one_die",
    "passive": { "formula": "10 + @bonus", "advantage": 5, "disadvantage": -5 },
    "kinds": {
      "abilityCheck": { "formula": "@roll + @ability.mod + @pb * @profMult + @bonus", "naturalRules": false },
      "savingThrow":  { "formula": "@roll + @ability.mod + @pb * @profMult + @bonus", "naturalRules": false },
      "attack": {
        "formula": "@roll + @ability.mod + @pb * @profMult + @bonus",
        "target": "ac",
        "natural": { "autoHitOn": [20], "autoMissOn": [1] },
        "critRange": [20]                // features push e.g. 19
      },
      "deathSave": {
        "formula": "1d20", "successOn": ">=10",
        "natural": { "1": { "failures": 2 }, "20": { "regainHp": 1 } },
        "successesToStable": 3, "failuresToDie": 3,
        "damageAtZero": { "normal": 1, "critical": 2, "instantDeathIfDamageGte": "@hp.max" }
      }
    }
  },

  "critical": {
    "mode": "double_dice",               // double_dice | double_total | max_plus_roll (house rules)
    "includeRiderDice": true,
    "autoCritWithinFtWhen": { "conditions": ["paralyzed", "unconscious"], "rangeFt": 5 }
  },

  "damageTypes": ["acid","bludgeoning","cold","fire","force","lightning","necrotic",
                  "piercing","poison","psychic","radiant","slashing","thunder"],
  "damagePipeline": {
    "perInstance": true,
    "order": ["immunity", "flat_modifiers", "resistance", "vulnerability", "threshold", "temp_hp", "hp"],
    "resistance": "floor(@x / 2)",
    "vulnerability": "@x * 2",
    "stackSameType": false,
    "minimum": 0,
    "massiveDamage": "instant_death_if_overflow_gte_hpmax"
  },
  "tempHp": { "stacking": "choose_one", "expires": "long_rest", "isHealing": false },
  "concentration": { "save": "con", "dc": "min(30, max(10, floor(@damage / 2)))", "breakOn": ["incapacitated", "dead"] },

  "conditions": [
    {
      "id": "blinded", "name": "Blinded", "stacks": false,
      "effects": [
        { "type": "autoFail", "test": "abilityCheck", "tag": "sight" },
        { "type": "rollMode", "test": "attack", "who": "self", "mode": "disadvantage" },
        { "type": "rollMode", "test": "attack", "who": "against", "mode": "advantage" }
      ]
    },
    {
      "id": "paralyzed", "name": "Paralyzed", "includes": ["incapacitated"],
      "effects": [
        { "type": "speed", "set": 0, "lock": true },
        { "type": "autoFail", "test": "savingThrow", "abilities": ["str", "dex"] },
        { "type": "rollMode", "test": "attack", "who": "against", "mode": "advantage" },
        { "type": "autoCrit", "who": "against", "withinFt": 5 }
      ]
    },
    {
      "id": "exhaustion", "name": "Exhaustion", "stacks": true, "maxLevel": 6,
      "effects": [
        { "type": "rollBonus", "test": "*", "value": "-2 * @level" },
        { "type": "speed", "add": "-5 * @level" },
        { "type": "death", "atLevel": 6 }
      ],
      "recovery": { "longRest": -1 }
    }
    // ... 15 total; effect primitives listed below the code block
  ],

  "actionEconomy": {
    "perTurn": { "action": 1, "bonusAction": 1, "movement": "@speed", "freeObjectInteraction": 1 },
    "perRound": { "reaction": 1 },
    "actions": ["attack","dash","disengage","dodge","help","hide","influence","magic","ready","search","study","utilize"]
  },
  "initiative": { "formula": "1d20 + @dex.mod + @bonus", "staticScore": "10 + @dex.mod", "surprise": "disadvantage", "groupMonsters": true },

  "sizes": [
    { "id": "tiny",   "spaceFt": 2.5, "squares": 0.25, "monsterHitDie": "d4" },
    { "id": "small",  "spaceFt": 5,   "squares": 1,    "monsterHitDie": "d6" },
    { "id": "medium", "spaceFt": 5,   "squares": 1,    "monsterHitDie": "d8" },
    { "id": "large",  "spaceFt": 10,  "squares": 4,    "monsterHitDie": "d10" },
    { "id": "huge",   "spaceFt": 15,  "squares": 9,    "monsterHitDie": "d12" },
    { "id": "gargantuan", "spaceFt": 20, "squares": 16, "monsterHitDie": "d20" }
  ],
  "creatureTypes": ["aberration","beast","celestial","construct","dragon","elemental","fey",
                    "fiend","giant","humanoid","monstrosity","ooze","plant","undead"],

  "cover": [
    { "id": "half", "ac": 2, "dexSave": 2 },
    { "id": "three_quarters", "ac": 5, "dexSave": 5 },
    { "id": "total", "targetable": false }
  ],
  "grid": { "squareFt": 5, "diagonal": "uniform", "difficultTerrainMult": 2 },
  "vision": {
    "lightLevels": ["bright", "dim", "darkness"],
    "senses": ["darkvision", "blindsight", "tremorsense", "truesight"],
    "lightSources": [ { "id": "torch", "bright": 20, "dim": 20, "shape": "radius", "durationMin": 60 } ]
  },
  "travel": {
    "paces": [
      { "id": "fast",   "ftPerMin": 400, "miPerHour": 4, "miPerDay": 30, "effects": [ { "type": "rollMode", "skills": ["perception","survival","stealth"], "mode": "disadvantage" } ] },
      { "id": "normal", "ftPerMin": 300, "miPerHour": 3, "miPerDay": 24, "effects": [ { "type": "rollMode", "skills": ["stealth"], "mode": "disadvantage" } ] },
      { "id": "slow",   "ftPerMin": 200, "miPerHour": 2, "miPerDay": 18, "effects": [ { "type": "rollMode", "skills": ["perception","survival"], "mode": "advantage" } ] }
    ],
    "forcedMarch": { "hoursPerDay": 8, "save": "con", "dc": "10 + @hoursOver" },
    "terrains": [ { "id": "forest", "maxPace": "normal", "encounterDistance": "2d8*10", "forageDC": 10, "navigateDC": 15, "searchDC": 15 } ]
  },

  "currency": {
    "baseUnit": "cp",
    "denominations": [
      { "id": "cp", "name": "Copper",   "valueCp": 1 },
      { "id": "sp", "name": "Silver",   "valueCp": 10 },
      { "id": "ep", "name": "Electrum", "valueCp": 50 },
      { "id": "gp", "name": "Gold",     "valueCp": 100 },
      { "id": "pp", "name": "Platinum", "valueCp": 1000 }
    ],
    "coinsPerLb": 50,
    "sellRatio": { "default": 0.5, "valuables": 1.0 }
  },

  "progression": {
    "xpThresholds": [0,300,900,2700,6500,14000,23000,34000,48000,64000,85000,100000,120000,140000,165000,195000,225000,265000,305000,355000],
    "tiers": [ { "id": 1, "levels": [1,4] }, { "id": 2, "levels": [5,10] }, { "id": 3, "levels": [11,16] }, { "id": 4, "levels": [17,20] } ],
    "crXp": { "0": 10, "0.125": 25, "0.25": 50, "0.5": 100, "1": 200, "2": 450 /* ... to "30": 155000 */ },
    "encounterBudget": { "1": [50, 75, 100] /* [low, moderate, high] per character, levels 1–20 */ }
  },

  "classes": [
    { "id": "wizard", "hitDie": "d6", "hpLevel1": "6 + @con.mod", "hpPerLevelFixed": "4 + @con.mod",
      "saves": ["int", "wis"], "spellcasting": { "ability": "int", "progression": "full" } }
  ],
  "spellcasting": {
    "saveDc": "8 + @spell.mod + @pb",
    "attack": "@spell.mod + @pb",
    "progressions": {
      "full": [[2],[3],[4,2],[4,3],[4,3,2] /* ... 20 rows */],
      "half": [/* 20 rows */],
      "pact": [ { "count": 1, "level": 1 } /* ... 20 rows */ ]
    },
    "multiclassCasterLevel": "@full + ceil(@half / 2)"
  },

  "items": {
    "rarities": [
      { "id": "common", "valueGp": 100 }, { "id": "uncommon", "valueGp": 400 },
      { "id": "rare", "valueGp": 4000 }, { "id": "very_rare", "valueGp": 40000 },
      { "id": "legendary", "valueGp": 200000 }, { "id": "artifact", "valueGp": null }
    ],
    "consumableValueMult": 0.5,
    "categories": ["armor","potion","ring","rod","scroll","staff","wand","weapon","wondrous"],
    "attunementMax": 3
  },

  "lootTables": [
    {
      "id": "chest-tier1",
      "name": "Wooden chest (Tier 1)",   // EXAMPLE WEIGHTS: invented placeholders, not DMG data
      "rolls": "1d3",
      "unique": false,
      "guaranteed": [ { "kind": "coins", "coins": { "sp": "3d6", "gp": "1d6" } } ],
      "entries": [
        { "weight": 40, "kind": "coins", "coins": { "gp": "2d6*5" } },
        { "weight": 25, "kind": "itemQuery", "query": { "category": "potion", "rarity": ["common"] }, "qty": "1d2" },
        { "weight": 15, "kind": "valuable", "valueGp": "1d4*10", "nameTable": "gem-names" },
        { "weight": 10, "kind": "itemQuery", "query": { "rarity": ["uncommon"] } },
        { "weight": 5,  "kind": "table", "table": "trinkets-d100" },
        { "weight": 5,  "kind": "nothing" }
      ]
    }
  ],

  "entities": {                          // SRD content catalogues, each record carries "source"
    "monsters": "monsters.json", "items": "items.json", "spells": "spells.json",
    "species": "species.json", "backgrounds": "backgrounds.json", "feats": "feats.json"
  }
}
```

**Effect primitives** (enough to express all 15 conditions, cover, travel paces and most features):

| Primitive | Parameters | Example use |
|---|---|---|
| `rollMode` | `test`, `who: self\|against`, `mode`, `when?` (e.g. `sourceInSight`, `attackerWithinFt`) | Frightened (while the source is in sight); Prone (Adv within 5 ft, Dis beyond) |
| `autoFail` | `test`, `abilities?` / `tag?` | Paralyzed (Str/Dex saves); Blinded (sight-based checks) |
| `rollBonus` | `test`, `value` | Exhaustion (−2 per level) |
| `acBonus` / `saveBonus` | `value`, `abilities?` | Cover |
| `speed` | `set`, `add` or `mult`, `lock` | Grappled (Speed 0) |
| `noActions` | `actions`, `bonus`, `reactions`, `speech` | Incapacitated |
| `includes` | list of condition ids | Paralyzed includes Incapacitated |
| `autoCrit` | `who`, `withinFt` | Paralyzed, Unconscious |
| `resist` / `immune` / `vulnerable` | damage types (or `*`), optional `condition` | Petrified (resistance to all); **Δ5.1** "nonmagical" resistances |
| `cannotTarget` / `cannotApproach` | `whom: source` | Charmed; Frightened |
| `death` | `atLevel` | Exhaustion level 6 |

**Schema notes:**
- **Formulas:**
  - variables use an `@` namespace;
  - integers only; `/` floors;
  - `min`, `max`, `ceil`, `floor` are allowed.
- **Validation:** validate packs with JSON Schema (draft 2020-12). Keep `id`s stable so house-rule packs can override with `{ "id": "critical", "mode": "max_plus_roll" }`.
- **Provenance and licence:**
  - every catalogue entity carries `source` (e.g. `"SRD 5.2.1 p.180"`) and `license`;
  - an import that mixes in non-SRD content should be labelled `license: "user-supplied"` and never redistributed by the app.

---

## 10. SRD 5.1 vs 5.2.1: differences that affect the data model

| Area | SRD 5.1 (2014) | SRD 5.2.1 (2024) |
|---|---|---|
| Surprise | Lose the first turn; no reactions until it ends | Disadvantage on Initiative |
| Exhaustion | 6-step effect ladder | −2 × level to d20 Tests, −5 ft × level Speed, death at 6 |
| Concentration DC | max(10, ½ damage) | same, capped at 30 |
| Great Weapon Fighting | Reroll 1–2 once | Treat 1–2 as 3 |
| Inspiration | Advantage on one roll | Heroic Inspiration: reroll one die |
| Actions | Cast a Spell, Use an Object | Magic, Utilize, Influence, Study (new) |
| Grid rules | None in SRD | 5-ft squares, uniform diagonals |
| Stat blocks | No Initiative or Gear; "nonmagical" B/P/S resistances common | Initiative mod + score, Gear, saves in ability table |
| Multiclass half-caster levels | Round down | Round up |
| Long Rest Hit Dice | Regain half | Regain all |
| Encounter XP budget | Not in SRD | Low / Moderate / High per-character table |
| Magic item prices | Not in SRD | Fixed value per rarity |
| Races / species | "Races" with subraces (incl. Half-Elf, Half-Orc) | "Species"; no Half-Elf or Half-Orc |

---

## 11. Could not verify or open questions

- **5.2.1 half-caster slot table and full Warlock table:** only the table shape and sample rows were verified. Extract the full rows from [521] pp.53–70 or from [API24] `/classes/{id}/levels` when building the pack.
- **DMG treasure tables and DMG magic item price ranges:** confirmed absent from both SRDs. Nothing from them is reproduced here; our loot weights are invented placeholders.
- **"Underdark":** it is PI under the OGL 5.1 list but appears as a terrain name in SRD 5.2.1. We recommend a neutral label anyway.
- **Roll20 / Foundry notation:** cited only as prior art. Exact operator semantics (e.g. whether `r` means reroll once or recursively) differ between tools and were not re-verified. Our grammar should define its own semantics explicitly.
- **SRD page numbers:** 5.2.1 page references were checked by mapping each quoted table or heading to its PDF page. The PDF page index matches the printed page number. References to a whole section (e.g. "pp.177–191") are approximate.
- **5.1 SRD citations:** page numbers for 5.1 were mostly replaced with [API14] endpoint references, because the 5.1 PDF's text layer extracts poorly.
