# What Table Top Assistant should take from other GM tools

Researched 15 December 2026 against commit 15fe59f (branch `workshop-tools`). Nothing in the repository was changed.

How to read it:
- Every outside claim has its source beside it. "Unconfirmed" means I could not check it in a primary source.
- "Our code" statements come from reading the repository. "My design" marks a proposal of mine, with no outside source.
- Licence verdicts assume the source repository stays public. I am not a lawyer; these are readings of the published terms.
- Size: small = a few files and no change to stored data; medium = a new module plus UI and packing; large = changes to core map or rules behaviour.
- Left out because it is already being built: map undo, copying things between worlds and bundles, triggers from a sentence.

## 1. Ranked recommendations

| # | Add | Inspired by | Value at the table | Size and files | Licence verdict |
|---|---|---|---|---|---|
| 1 | **SRD creature library.** Convert SRD 5.2.1 creatures into our `MonsterDef`, with search and filter by CR and type. Start with CR 0-5 creatures that only make plain attacks (158 of them). | D&D Beyond, Kobold Plus Fight Club, Open5e | Highest. The 5E rule set ships 3 creatures today. | Medium. Converter script; data file beside `engine/src/packs/srd5-play.ts`; optional `cr` and `source` on `MonsterDef` in `engine/src/types.ts`; `Creatures.tsx`, `RulesTab.tsx` | Ship it. CC-BY-4.0; we already show the right attribution. |
| 2 | **Encounter difficulty meter** on every fight, for parties of 1-6: the SRD budget for 5E, plus "expected share of the party's health lost" for all three rule sets. | Kobold Plus Fight Club | High. Nothing in the app rates a fight, and fights scale by companion. | Small to medium. New `engine/src/encounter.ts`; optional budget table on `Ruleset`; `SceneExtras.tsx`, `TriggersTab.tsx`, `server/src/campaign/check.ts` | Ship it. The 2024 table is in SRD 5.2.1. Do not ship the 2014 table. |
| 3 | **Picture as a map**, with three-step grid alignment. | Owlbear Rodeo, Roll20, Inkarnate | High. Any map a friend owns becomes playable. | Medium. `backdrop` on `MapDoc` in `types.ts`; `web/src/map/render.ts` (`buildBase`), `MapsTab.tsx`, `server/src/api.ts`, `rooms.ts` (`viewMap`), `campaign/export.ts`, `install.ts`, `folder.ts` | User imports their own file: fine. Ship no third-party maps. |
| 4 | **Universal VTT import**, then export. Needs walls on cell edges. | Dungeondraft, Dungeon Alchemist, DungeonFog, Inkarnate, Foundry, Roll20 | High for anyone with a map maker: walls, doors and lights arrive finished. | Large on top of 3. `engine/src/move.ts`, `mapgen/index.ts` (`visibleCells`), new `engine/src/mapimport.ts`, `render.ts`, map editor. Export alone: small to medium. | Open JSON format. The user imports their own file. |
| 5 | **Ambience** per map and scene, and as a trigger action: drop in files, plus a few public domain loops. | Tabletop Audio, Kenku FM | High for mood. We have speech only. | Medium. `web/src/lib/audio.ts`, `types.ts`, `engine/src/triggers.ts`, `server/src/triggers.ts`, `rooms.ts`, `DmPanel.tsx`, `MapsTab.tsx`, `campaign/*` | Ship CC0 / public domain sounds. Never bundle Tabletop Audio. |
| 6 | **Markdown vault export and import** (opens in Obsidian, accepts Notion exports), and a **session recap** as Markdown. | Obsidian, Notion | Medium to high. Prep happens in notes; our log keeps 250 lines and cannot be exported. | Recap: small (`rooms.ts`, `api.ts`, `LogPanel.tsx`). Vault: medium (new `server/src/campaign/vault.ts`, `campaign/zip.ts`, `LoreTab.tsx`, `NpcsTab.tsx`, `api.ts`) | Own format, no licence question. |
| 7 | **"Roll me something" panel and session-prep checklist** from the Lazy GM's Resource Document. | donjon, Kassoon | Medium to high. Names, NPC traits, dungeon chambers, traps, town events, secrets and clues. | Small to medium. New table pack beside `engine/src/npcgen.ts`; `DmPanel.tsx`; optional room stocking in `engine/src/mapgen/dungeon.ts` | Ship it. CC-BY-4.0, with its own attribution line. |
| 8 | **Table polish:** vague monster health for players, conditions that expire, secret blocks in lore, "show this picture to everybody". | Improved Initiative, Foundry | Medium each, cheap. | Small each. `rooms.ts`, `Table.tsx`; `types.ts`; `LoreTab.tsx`; `DmPanel.tsx` | Ideas only. |
| 9 | **donjon dungeon JSON import.** | donjon | Medium. donjon is cell based like our maps, so it fits without edge walls. | Small to medium. `mapimport.ts`, `MapsTab.tsx` | The user imports their own file. Do not port donjon's code. |
| 10 | **Lights that affect sight**, in-world calendar, animated dice. | Foundry, donjon | Low to medium. | Medium, medium, small | Own work. |

Do this alongside the first item: **the repository has no licence file**, and no `license` field in its `package.json` files (our code). Borrowed MIT code must carry its notice, and CC-BY material needs credit, so add a `THIRD_PARTY_NOTICES` file and decide on a licence for the code itself. `Credits.tsx` already shows rule set attributions.

## 2. Settled answers

### 2.1 Encounter difficulty

**Is the 2024 table open?** Yes. "Combat Encounter Difficulty" with the XP budget table is in SRD 5.2.1, pages 202-203, which is CC-BY-4.0. Source: https://media.dndbeyond.com/compendium-images/srd/5.2/SRD_CC_v5.2.1.pdf (checked in the PDF text). 5.2.1 is still the current version: https://www.dndbeyond.com/srd

**Method (same source).**
1. Pick low, moderate or high.
2. Budget = table value for the party's level x number of characters.
3. Subtract each creature's XP. "Spend as much of your XP budget as you can without going over."

There is **no multiplier for the number of monsters**. The SRD's worked examples make good unit tests: 4 characters of level 1, low = 200; 5 of level 3, moderate = 1,125; 6 of level 15, high = 46,800.

XP budget per character:

| Level | Low | Moderate | High | | Level | Low | Moderate | High |
|---|---|---|---|---|---|---|---|---|
| 1 | 50 | 75 | 100 | | 11 | 1,900 | 2,900 | 4,100 |
| 2 | 100 | 150 | 200 | | 12 | 2,200 | 3,700 | 4,700 |
| 3 | 150 | 225 | 400 | | 13 | 2,600 | 4,200 | 5,400 |
| 4 | 250 | 375 | 500 | | 14 | 2,900 | 4,900 | 6,200 |
| 5 | 500 | 750 | 1,100 | | 15 | 3,300 | 5,400 | 7,800 |
| 6 | 600 | 1,000 | 1,400 | | 16 | 3,800 | 6,100 | 9,800 |
| 7 | 750 | 1,300 | 1,700 | | 17 | 4,500 | 7,200 | 11,700 |
| 8 | 1,000 | 1,700 | 2,100 | | 18 | 5,000 | 8,700 | 14,200 |
| 9 | 1,300 | 2,000 | 2,600 | | 19 | 5,500 | 10,700 | 17,200 |
| 10 | 1,600 | 2,300 | 3,100 | | 20 | 6,400 | 13,200 | 22,000 |

XP by CR (same source): 0: 0 or 10; 1/8: 25; 1/4: 50; 1/2: 100; 1: 200; 2: 450; 3: 700; 4: 1,100; 5: 1,800; 6: 2,300; 7: 2,900; 8: 3,900; 9: 5,000; 10: 5,900; 11: 7,200; 12: 8,400; 13: 10,000; 14: 11,500; 15: 13,000; 16: 15,000; 17: 18,000; 18: 20,000; 19: 22,000; 20: 25,000; 21: 33,000; 22: 41,000; 23: 50,000; 24: 62,000; 25: 75,000; 26: 90,000; 27: 105,000; 28: 120,000; 29: 135,000; 30: 155,000.

Warnings worth showing (same source): more than two creatures per character; a creature whose CR is above the party's level; more than two or three different stat blocks.

**The 2014 method is not openly licensed.** Its thresholds and multipliers are from the Dungeon Master's Guide and are not in SRD 5.1. The numbers do appear in MIT-licensed programs: https://github.com/fantasycalendar/kobold-plus-fight-club (`src/js/strategy.js`) and https://github.com/cynicaloptimist/improved-initiative (`client/Widgets/DifficultyCalculator.ts`). Those licences cover the programs; they do not settle the table's origin. Our 5E rules are the 2024 ones, so leave it out. For reference, its multipliers on total XP are x1 for one monster, x1.5 for 2, x2 for 3-6, x2.5 for 7-10, x3 for 11-14 and x4 for 15 or more, shifted one step up for parties under 3 and one step down for parties over 5.

**What Kobold Plus Fight Club uses.** Three strategies: 2024 (the SRD table), 2014, and MCDM's. It is MIT ("Copyright 2021 Ian Toltz and Joe Barzilai"). Its "trivial" (below low) and "deadly" (1.5 x high and above) labels for 2024 are its own additions. Source: the `strategy.js` above. The MCDM numbers come from a commercial book; do not copy them.

**A second opinion that is open.** The Lazy Encounter Benchmark: "An encounter might be deadly if the total of all the monsters' challenge ratings is greater than one quarter of the total of all the characters' levels, or one half of their levels if the characters are 5th level or higher." Cite the CC-BY resource document, https://slyflourish.com/lazy_gm_resource_document.html. The stand-alone article carries a NonCommercial licence instead: https://slyflourish.com/the_lazy_encounter_benchmark.html

**For all three rule sets (my design): share of health lost.** XP says nothing about strength in `grimdark-d6` and `story-2d6`: a Reaver and a Rust Hound are both worth 1. Estimate this instead:
1. Average damage per round of each hero against each foe, and of each foe against the average hero. `simulate()` in `engine/src/rules.ts` already does this for dice pools; for 2d6 moves add up the bands.
2. Assume the party concentrates its attacks, so foes fall one after another.
3. Add up the damage taken until the last foe falls and divide by the party's total health.

Suggested labels: under 25% easy, 25-50% fair, 50-100% hard, over 100% deadly. Keep them in the rule set's JSON so they can be tuned.

My calculation for our sample fights. It uses starting weapons only: no movement, cover, healing, grenades, powers or house rules, so it overstates danger, most of all for bosses.

| Fight | 1 hero | 2 heroes | 4 heroes |
|---|---|---|---|
| Grimdark: reavers, 2 +1 per companion | 30% | 19% | 11% |
| Grimdark: hounds, 1 +1 | 22% | 25% | 19% |
| Grimdark: hounds 1 +1, and a reaver | 51% | 40% | 25% |
| Grimdark: marshal, +1 reaver per companion | 652% | 169% | 58% |
| Story: wolves, 1 +1 | 18% | 15% | 17% |
| Story: the Hush | 84% | 23% | 8% |
| 5E level 1: giant rats, 2 +1 | 118% (SRD: low) | 59% (below low) | 37% (below low) |
| 5E level 1: skeletons, 2 +1 | 282% (SRD: high) | 141% (moderate) | 88% (moderate) |

The 5E rows assume a hero with AC 15, 11 HP, +5 to hit and 7.5 damage. Two things follow:
- **Show both numbers for 5E.** The SRD budget divides evenly per head and looks far too kind for one or two players, and our sample fights are written to work for a party of one.
- **The Hollow Marshal and the Hush may be much harder alone than with friends.** Their descriptions suggest a way to end it without winning the fight; I did not trace that in the stories. Worth a play test.

### 2.2 Open creature data

Best source: Open5e's `srd-2024` set. 331 creatures from `https://api.open5e.com/v2/creatures/?document__key__in=srd-2024`, or the files under `data/v2/wizards-of-the-coast/srd-2024/` in https://github.com/open5e/open5e-api. The document is marked `cc-by-40`.

What I checked:
- AC and HP agree with a separate Markdown conversion of the SRD for all 326 creatures I could match.
- XP differs for 27. 26 are CR 0 creatures that Open5e lists at 0 XP where the conversion has 10. The other is the Archmage: the SRD's own text prints 8,000, while its CR table gives 8,400. **Take XP from the SRD text, not from Open5e.**
- 182 of the 331 have attacks and no separate saving-throw action, so they come close to fitting `MonsterDef` as it is. 158 of those are among the 243 creatures of CR 5 or lower. 123 have saving-throw actions and 30 have legendary actions; those need new fields.
- The API answers any origin (`access-control-allow-origin: *`), so the browser-only workshop could call it. Bundling is still better: it works offline and cannot change under us.

Field mapping:

| Open5e v2 | `MonsterDef` |
|---|---|
| `key`, `name` | `key`, `name` |
| `armor_class`, `speed.walk` | `stats.ac`, `stats.speed` |
| `hit_points`, `experience_points` (corrected as above) | `maxHp`, `xp` |
| `challenge_rating` | new optional `cr` |
| `size` | `size` in cells |
| `saving_throws_all` | `saves` |
| `resistances_and_immunities` | `stats.resistances`, `vulnerabilities`, `immunities` |
| `actions[].attacks[]`: `to_hit_mod`, `reach`, `range`, `long_range`, `damage_die_count`, `damage_die_type`, `damage_bonus`, `damage_type` | `attacks[]`: `bonus`, `range`, `longRange`, `damage` as `"1d6+3[piercing]"` |
| the "Multiattack" action's text | `multiattack` (parse the number, check by hand) |
| `traits[]` | `traits[]` (text only) |

Second source: https://github.com/5e-bits/5e-srd-api (`src/2024/en/5e-SRD-Monsters.json`, 341 entries because shapeshifters are split by form; MIT code). Its XP values match the SRD.

Other sets and their licences, from https://api.open5e.com/v2/documents/:
- Usable, CC-BY: `srd-2014`, `bfrd` (Black Flag, 360 creatures), `a5e-ag`, `a5e-ddg`, `a5e-gpg`.
- Avoid, OGL only: `tob*`, `ccdx`, `a5e-mm`, `deepm`, `toh`, `vom` and others. The OGL brings its own notice duties.

### 2.3 Universal VTT

One JSON file, extension `.uvtt`, `.dd2vtt` or `.df2vtt`. "All positions and sizes are in the unit of 'Squares'." Source for the fields: https://arkenforge.com/universal-vtt-files/

| Field | Type | Our side |
|---|---|---|
| `format` | decimal | version, ignore |
| `resolution.map_origin` | `{x,y}`, usually 0 | subtract from every position |
| `resolution.map_size` | `{x,y}` in squares | `width`, `height` (round up) |
| `resolution.pixels_per_grid` | int | backdrop scale |
| `line_of_sight` | list of polylines `[{x,y},...]` | walls |
| `objects_line_of_sight` | same, often absent | walls that block sight |
| `portals[]` | `position`, `bounds` (two points), `rotation` (radians), `closed`, `freestanding` | doors |
| `environment` | `baked_lighting` bool, `ambient_light` hex | skip our glow if lighting is baked in |
| `lights[]` | `position`, `range`, `intensity`, `color`, `shadows` | light objects, `radius` = `range` |
| `image` | base64 PNG or WebP | backdrop asset |

Details the specification leaves out, read from the Foundry importer (MIT, https://github.com/moo-man/FVTT-DD-Import):
- Light colours are eight hex digits with alpha first; it drops the first two.
- `closed: false` portals are treated as windows: they block movement but let light through.
- Anything outside the cropped map is dropped.

**Who writes it**
- Dungeondraft, Dungeon Alchemist, DungeonFog, Arkenforge, MapForge: https://arkenforge.com/universal-vtt-files/
- Dungeon Alchemist also says "Walls, doors, lights, etc., are exported as a data file": https://steamcommunity.com/app/1588530/discussions/0/4631482382562711649
- DungeonFog: https://dungeonfog.com/news/campaigns-update
- **Inkarnate, yes:** "Universal VTT exports the current scene as a .dd2vtt file, including wall data from all lines and shapes with Block Lights enabled." https://help.inkarnate.com/articles/8519002-export. Doors and lights are not mentioned.

**Who reads it:** Roll20, Fantasy Grounds Unity, MapTool, Arkenforge, and Foundry through a module (Arkenforge page above).

**The catch in our code.** Our walls are whole cells (`blocksMove`, `blocksSight` terrain). UVTT walls are thin lines that usually run between cells, so a wall between two open rooms has no cell to live in.

My design: add walls on cell edges.
- Store one number per cell, with a bit for each side in the order of `sides()` in `engine/src/grid.ts`. That works for squares and hexagons.
- Import rule: the edge between two neighbouring cells is blocked when the line between their centres crosses any wall segment. This also copes with diagonal and curved walls.
- A portal crossing an edge becomes a door on that edge; opening it clears the bit.
- `moveField`, `clearLine` and `visibleCells` then test the edge on each step. On squares a diagonal step must test both ways round the corner.

Smaller first version: import the picture, doors and lights, and let the DM paint blocking cells. It is honest but tedious; I would go straight to edges.

**Export from our maps** (square grids only): the rendered base image, outlines of wall cells as `line_of_sight`, doors as `portals`, lights as `lights`. Useful for friends on Foundry or Roll20, and needs no edge walls.

### 2.4 Plain picture and grid alignment

Copy the flow both big tools settled on this year:
- Owlbear (https://blog.owlbear.rodeo/effortless-map-alignment/): **Offset**, drag an anchor onto a grid corner with a magnifier; **Size**, match one cell; **Refine**, nudge a far corner to remove accumulated drift.
- Roll20 (https://blog.roll20.net/posts/align-to-grid-new/): **Anchor**, **Scale** against a 3x3 sample, **Fine Tune**; arrow keys move 1 px, Shift and arrow 10 px; hexagons get their own three-way crosshair.

Data to keep: `backdrop: { asset, pxPerCell, offsetX, offsetY, scaleY? }`, plus the map's `width`, `height` and `grid`. Prefill `pxPerCell` when the picture divides evenly; Inkarnate names 80 px for Roll20 and 100 px for Foundry as common values (https://help.inkarnate.com/articles/8519002-export).

**Do not send players the whole picture.** `viewMap` in `server/src/rooms.ts` blanks unexplored cells, but a picture is one file that anyone can open from the browser's network tab. Serve masked tiles from the server, black where the fog is unrevealed, and give the full file to the DM only.

Uploads: the request limit is 60 MB and the browser workshop's image limit is 60 megapixels (our code). A 16K Inkarnate export is over that, so shrink on import.

### 2.5 Ambience

**Tabletop Audio.** The ambiences are under "Creative Commons Attribution-NonCommercial-NoDerivatives 4.0 International License", and "SoundPad sounds are not meant to be downloaded and are not for use outside tabletopaudio.com." https://tabletopaudio.com/about.html
- A friend drops in a file they saved from the site: fine, with credit.
- We ship it in the public repo or a sample bundle: no. Everyone downstream inherits NonCommercial, and trimming or remixing cannot be shared.
- Hotlinking or an API: I found no permission and no API. Link to the site.

**What we can ship**
- US National Park Service sound gallery: "The files are in the public domain and may be downloaded. Enjoy, and please give the appropriate credit." Water, weather, birds, insects, mammals, as MP3. https://www.nps.gov/subjects/sound/gallery.htm. Best find for forest, river, storm and wolves. Check each clip's own credit.
- Kenney, CC0: short effects and jingles, not beds. https://kenney.nl/support
- Kevin MacLeod, CC BY 4.0, for music, with a fixed credit line per track. https://incompetech.com/music/royalty-free/faq.html
- Freesound: the licence differs per sound and includes NonCommercial ones, so filter for CC0. Downloading needs an account. https://freesound.org/help/faq/
- Rain, wind and fire can be made from filtered noise in the browser, with no licence at all (my suggestion).

I found no single CC0 pack with tavern, forest, rain and cave together.

My design: `ambience: { asset | preset, volume }` on a map and on a scene, with the scene winning; a trigger action "play ambience" and "play a sound once"; cross-fade on change; lower the bed while a Breeze voice line plays; separate volume and mute per player. Browsers block sound before the first click, so start it on joining the table.

**Kenku FM** has a local remote control (default `127.0.0.1:3333`, routes such as `PUT /v1/playlist/play` and `PUT /v1/soundboard/play`). It is GPL-3.0 and built around Discord. Its server code registers no CORS handling where I looked, so only our own server could call it. Optional at best. https://github.com/owlbear-rodeo/kenku-fm

### 2.6 Obsidian and Notion

**Obsidian's format:** plain `.md`, YAML properties between `---` lines, `tags`, `aliases` and `cssclasses` as standard lists, no nested properties, and links inside properties must be quoted. https://obsidian.md/help/properties. Links are `[[Note]]`, `[[Note|text]]`, `[[Note#Heading]]`; avoid `# | ^ : %% [[ ]]` in file names. https://obsidian.md/help/links

Proposed vault (my design):

```
Lore/<title>.md   People/<name>.md   Scenes/<title>.md   Sessions/<date>.md   _attachments/
```

| Front matter | Field |
|---|---|
| `id` | entry id, so a re-import updates instead of duplicating |
| `type` | lore, person, scene, session |
| `category` | `LoreEntry.category` |
| `visibility` | `dm` or `public` |
| `aliases` | `keys[]` |
| `tags` | `tags[]` |
| `known_by` | list of quoted links |

Rules:
- The body stays the body, and wikilinks become `links`.
- People get headings: Appearance, Personality, Motivation, Voice, Secrets, Knows.
- Resolve links by id, then file name, then alias.
- **Anything without `visibility` imports as `dm`**, so a vault cannot spoil itself.
- Today's lore import drops `links` and `knownBy` (our code, `POST /api/worlds/:id/lore/import`). Fix that in the same change.
- Export images as files, not inline.

**Notion** exports a zip of Markdown files, and databases as CSV plus Markdown per page. The same importer covers it. https://www.notion.com/help/export-your-content. Skip its API: it needs a secret token per user. https://developers.notion.com/guides/authorization/credential-security

**Session recap.** Write the log as Markdown under headings for scenes, fights, loot and people met. Leave out private lines unless the DM asks for them. Start saving more than 250 entries first, or long sessions lose their beginning.

### 2.7 D&D Beyond characters

**There is no official public API that I could find.** On the JSON routes people used, a D&D Beyond founder wrote in June 2020: "These routes were never publicly supported". https://www.dndbeyond.com/forums/d-d-beyond-general/bugs-support/72946-character-sheet-raw-data

**The terms rule out the unofficial endpoint.** Section 5.2(V) prohibits "automation software, bots, mods, hacks, spiders, spyware, scripts, trainers, extraction tools, or any other unauthorized software that interacts with or affects D&D Beyond Services or content", and the section also covers programs that collect information without authorization. https://www.dndbeyond.com/terms-conditions

**What is left:** the player exports their sheet as a PDF and gives us the file. The export is an official feature (https://dndbeyond-support.wizards.com/hc/en-us/articles/7747238449556-Export-Sheet, which refused automated reading). Field names are unconfirmed; one real export is needed to check them.

**Verdict: not now.** Our 5E rules have 4 classes and 5 levels, so most imported characters would not fit. A quick form (name, class, level, six scores, HP, AC) does the same job in a minute.

## 3. Tool by tool

### D&D Beyond
- **Best at:** character building and looking rules up. What we lack is the breadth: creatures, then spells, items and classes.
- **Interoperability:** none official beyond the PDF. Homebrew cannot be taken out through an API.
- **Licence:** only the SRD is free to reuse; the Basic Rules are not. https://www.dndbeyond.com/creator-faq
- **Take:** recommendation 1.

### Kobold Plus Fight Club
- **Best at:** a fight with a difficulty rating in under a minute. DMs value the live meter, filters by type and CR, and random fights by shape (boss with minions, duo, horde).
- **Interoperability:** imports custom monsters from Google Sheets, CSV and JSON; passes fights on to Improved Initiative. No API.
- **Licence:** MIT code, https://github.com/fantasycalendar/kobold-plus-fight-club. Its encounter shapes (`ENCOUNTER_TYPES` in `constants.js`) can be reused with the notice. Do not copy its monster list, which indexes commercial books.
- **Take:** recommendation 2, then "suggest a fight" from the shapes.

### Owlbear Rodeo
- **Best at:** getting a picture on the table fast. Lacking here: grid alignment and picture maps. Version 2.4 also shrinks pictures to WebP in the browser, worth copying for uploads. https://blog.owlbear.rodeo/owlbear-rodeo-2-4-release-notes/
- **Interoperability:** the SDK (MIT, https://github.com/owlbear-rodeo/sdk) only works for extensions running inside Owlbear. Nothing for us to call.
- **Take:** recommendation 3.

### Roll20
- **Best at:** no installation, dynamic lighting, a large shop. Lacking here: walls and light from imported maps.
- **Interoperability:** reads UVTT. I found no official outside API or character export (unconfirmed).
- **Take:** grid alignment, UVTT export.

### Foundry VTT
- **Best at:** walls, vision, light and automation. From its journal (https://foundryvtt.com/article/journal/): **Secret blocks** a GM can reveal one at a time, **Show to Players**, and notes pinned to the map. I found neither of the first two in our code.
- **What people add:** of the most-installed modules, dice and presentation lead: Dice So Nice 55%, Dice Tray 43%, Sequencer 35%, Monk's Active Tile Triggers 33%. https://foundryvtt.com/article/year-in-review-2025/. Our triggers already cover the last one.
- **Licence:** packages are "designed to be used only in conjunction with a licensed copy of the software". https://foundryvtt.com/article/license/. Copy ideas, not code. The separate `dnd5e` system is MIT with SRD content: https://github.com/foundryvtt/dnd5e
- **Take:** recommendations 4 and 8.

### Notion and Obsidian
- **Best at:** linked notes the DM owns. Lacking here: formatted text (our lore is shown as plain text), links in the body, secrets within an entry, and a way out.
- **Related:** the Obsidian Initiative Tracker plugin reads fights from a code block; it is GPL-3.0, so use its format as an idea only. https://github.com/Obsidian-TTRPG-Community/initiative-tracker
- **Take:** recommendation 6.

### Inkarnate
- **Best at:** good-looking maps made by hand. We should not compete; import them.
- **Interoperability:** JPEG, PNG, WebP and `.dd2vtt`. "VTT (Grid)" sizing, 4K and above, and server export need a subscription; the help page does not say whether `.dd2vtt` does. https://help.inkarnate.com/articles/8519002-export
- **Licence:** the free tier is for "personal, non-commercial uses". https://help.inkarnate.com/articles/7064072-terms-and-conditions. Playing with friends is fine. Do not put Inkarnate maps in the repository's sample campaigns.
- **Take:** recommendations 3 and 4.

### donjon
- **Best at:** a stocked dungeon in one click. We generate maps, but with less to find in each room.
- **Interoperability:** dungeons download as image, player map, HTML, PDF and JSON. https://donjon.bin.sh/fantasy/dungeon/. I found no API and no documentation of the JSON. Cell values seen in a third-party converter (https://github.com/shadowfray/donjon2uvtt, no licence, so do not copy it): 0 and 16 wall; 36, 131076, 262148 and 524292 doors; 65540 archway; 1048580 secret door; 2097156 portcullis. Check against a real export.
- **Licence:** the published generator source is CC BY-NC 3.0. https://donjon.bin.sh/code/dungeon/. Not for our public repository.
- **Take:** recommendations 7 and 9.

### Kassoon
- **Best at:** many small generators. The site refused automated reading, so its terms and any API are unconfirmed. Link to it at most.
- **Take:** recommendation 7 covers the same need with open tables.

### Lazy GM's Resource Document (added: the open replacement for donjon and Kassoon tables)
- CC-BY-4.0, with a JSON edition (about 430 KB), Markdown and an Obsidian vault. https://github.com/crit-tech/LGMRD
- Contains: prep steps, strong starts, secrets and clues, quests, locations and monuments, chambers for 15 kinds of site, NPC tables, treasure, traps by severity, town events, dungeon monsters by CR, weather.
- Required credit: "This work includes material taken from the Lazy GM's Resource Document by Michael E. Shea of SlyFlourish.com, available under a Creative Commons Attribution 4.0 International License."

### Tabletop Audio
- **Best at:** ten-minute beds that start in one click. We have no ambience at all. Terms in 2.5.
- **Take:** recommendation 5.

### Initiative and condition trackers (Improved Initiative)
- **Best at:** running monsters quickly. Lacking here:
  - Players see exact monster HP (our code, `rooms.ts` sends `hp` and `maxHp`). Send "unhurt, hurt, bloodied, nearly down" instead, with a DM switch.
  - Conditions added by hand never expire. Its tags carry `DurationRemaining`, `DurationTiming` and whose turn counts; copy that idea.
- **Interoperability:** documented stat block JSON (`Name`, `HP`, `AC`, `Abilities`, `Traits`, `Actions`, ...). A possible import for homebrew creatures later.
- **Licence:** MIT. https://github.com/cynicaloptimist/improved-initiative

## 4. What to leave out, and why

- **D&D Beyond's unofficial character endpoint.** Against the terms, undocumented, can break at any time.
- **5etools data.** The code is marked MIT (https://github.com/5etools-mirror-3/5etools-src), but the data reproduces commercial books, which that label cannot free. Do not ship it, fetch it or link it.
- **The 2014 encounter table** and **MCDM's budget.** Not openly licensed.
- **OGL-only Open5e books.** Extra licence duties for creatures we do not need.
- **Tabletop Audio in the repository**, or streamed from their site.
- **donjon's generator code.** NonCommercial.
- **GPL code** from Kenku FM or the Obsidian Initiative Tracker. Copying it would put GPL terms on ours. Talking to a running Kenku is fine.
- **Notion's API**, **Foundry scene files**, **an Owlbear extension**, **scraping Kassoon.** Cost without much gain; Markdown and UVTT cover the need.
- **Inkarnate, Dungeondraft or similar maps in the sample campaigns.** Each has its own asset terms. Our painted art avoids the question.
- **A map painter to rival Inkarnate.** Import is cheaper and looks better.

## 5. What I could not confirm

- D&D Beyond: PDF field names; the export help page refused automated reading; whether a partner API exists.
- Roll20: official position on outside APIs and character export; its UVTT help article refused automated reading.
- Owlbear: terms and upload limits (documentation refused automated reading).
- Kassoon: terms, licence, API.
- Inkarnate: whether `.dd2vtt` needs a subscription, and whether doors or lights are in it.
- Universal VTT: no licence statement on the specification page; how completely each program fills it in. I read the importer's code but tested no real file.
- donjon: the full JSON layout.
- Tabletop Audio: any embedding rule.
- Kenku FM: CORS behaviour, read from code only, not tested.
- NPS sounds: the licence statement is for the gallery; I did not check individual clips.
- Difficulty percentages in 2.1: my own arithmetic, not play tested.

One slip to disclose: while checking CC0 audio I fetched nine pages from opengameart.org before reading its robots.txt, which disallows Claude's agents. I stopped there. I have therefore not relied on that site; a person can browse its CC0 section.
