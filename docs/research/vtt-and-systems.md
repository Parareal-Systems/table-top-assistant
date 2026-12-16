# VTTs, other game systems, and engine design: research notes

Research for Table Top Assistant, done 2026-12-14. D&D 5e SRD and Warhammer 40k are covered in other docs (see `dnd5e-srd.md`). This doc covers everything else.

**Markers used below:**
- Every claim has an inline source.
- **[unverified]**: I could not confirm it from a primary source.
- **[est.]**: my own engineering estimate, not a sourced figure.

## TL;DR

- **MVP core:** LAN join by URL, a server-authoritative map with fog, server-side dice, procedural tile maps with auto-tiling, lore with visibility levels, rule sets and loot tables as JSON. See §1.6.
- **Dice:** define our own `tta-dice/1` grammar and evaluator. Its syntax should be compatible with Roll20 and rpg-dice-roller. Use `@dice-roller/rpg-dice-roller` (MIT) only as a test oracle. That library is healthy but in the middle of a v5→v6 transition. See §3.
- **Maps:** BSP for rooms, cellular automata for caves, drunkard walk for mines, noise plus biomes for hex/world maps, and Poisson/Voronoi for regions and towns. Render with world-space seamless textures plus marching-squares transition masks and 47-blob walls. Seed everything with `sfc32` through a string hash. See §4.
- **Multiplayer:** one Node process is the single source of truth. Each player gets their own projected view. Fog and dice are computed on the server. Socket.IO rooms plus an event sequence number for reconnects. See §7.
- **GPU:** one "GPU broker" switches between two modes: narrative (LLM+TTS) and generation (ComfyUI). Generation jobs are queued and run in batches. See §8.

---

## 1. Existing VTTs and DM tools

### 1.1 Virtual tabletops

**Foundry VTT**
- **Model:** $50 one-time perpetual licence. The GM downloads and hosts the server ([purchase](https://foundryvtt.com/purchase/)).
- **What DMs value:**
  - One-time payment and self-hosting.
  - Walls, dynamic lighting/vision and fog.
  - A huge ecosystem: 364 game systems; the median user runs 21 modules; Dice So Nice is installed by 55% ([2025 review](https://foundryvtt.com/article/year-in-review-2025/)).
  - Automation of attacks, spells and conditions.
  - Newer additions: Scene Regions (e.g. difficult terrain that triggers effects) and multi-waypoint token movement in V13 (same source).
- **Pain points:**
  - A "significant" learning curve for DMs ([EN World review](https://www.enworld.org/goto/post?id=9728249)).
  - Module churn on major versions. Only 16% of modules explicitly supported V13 at year end, and 61% of users were still on V12 ([2025 review](https://foundryvtt.com/article/year-in-review-2025/)).
  - Hosting is your own job.
  - Permissions are enforced by the client. "Foundry sends actor data to every client and permissions only control what is drawn on screen" ([hide-hp-bar](https://foundryvtt.com/packages/hide-hp-bar)).

**Roll20**
- **What DMs value:**
  - Browser-based with zero setup for players.
  - Charactermancer and the LFG system ([EN World](https://www.enworld.org/goto/post?id=9728249)).
  - A large marketplace and compendium.
- **Pain points:**
  - A clunky UI, and slowdowns on large maps and with lighting (same source).
  - Dynamic Lighting needs Plus and the API needs Pro ([wiki](https://wiki.roll20.net/Pro)).
  - Jumpgate beta threads report characters seeing through walls, slow map loading and lag ([forum](https://app.roll20.net/forum/permalink/11893736)).

**Owlbear Rodeo**
- **What DMs value:**
  - "Setup is incredibly fast", and it works on mobile ([EN World](https://www.enworld.org/goto/post?id=9728249)).
  - A minimal core plus extensions: dice, initiative and fog tools ([2.0 notes](https://blog.owlbear.rodeo/owlbear-rodeo-2-0-beta-patch-9/)).
  - GPU dynamic fog (2.3) and automatic fog detection (2.4, 2026) ([blog](https://blog.owlbear.rodeo)).
- **Pain points:**
  - "Very limited for ongoing campaigns": no sheets, macros or automation ([EN World](https://www.enworld.org/goto/post?id=9728249)).
  - Map alignment was tedious. A tool for it shipped in May 2026 ([blog](https://blog.owlbear.rodeo)).
  - Storage tiers: the free plan has 100 MB ([dev log](https://blog.owlbear.rodeo/owlbear-rodeo-2-0-dev-log-6/)) **[unverified that this is current]**.

**Fantasy Grounds (Unity)**
- **Model:** free to play since 8 Nov 2025. Licensed content stays paid ([gamespace](https://gamespace.com/all-articles/news/smiteworks-has-made-fantasy-grounds-vtt-free-to-play)).
- **What DMs value:**
  - The deepest automation: drag-and-drop spells that apply damage, conditions and initiative ([EN World](https://www.enworld.org/goto/post?id=9728249)).
  - A combat tracker.
  - Official licensed content.
- **Pain points:**
  - A "brutal" learning curve.
  - It is a desktop app, not browser-based.
  - Automation quality depends on the ruleset ([FG forum](https://www.fantasygrounds.com/forums/archive/index.php/t-54446.html)).
  - Classic and Unity licences are not interchangeable.

**Alchemy RPG**
- **What DMs value:**
  - A "cinematic" focus on theatre of the mind: scenes, music, animated environments and overlays.
  - A free unlimited tier and a homebrew system builder ([alchemyrpg.com](https://alchemyrpg.com/)).
- **Pain points:** tactical maps are not what it advertises **[unverified, inferred from its marketing]**.

**Shard Tabletop**
- **What DMs value:**
  - A 5e character sheet with automation such as Sneak Attack.
  - SRD monsters with tokens, content creation, shops and encumbrance ([shardtabletop.com](https://www.shardtabletop.com/)).
- **Pain points:**
  - Locked to 5e.
  - Development looks slow: the last listed feature update was November 2024, though the blog is active in 2026 (same source).

### 1.2 Map makers

**Dungeondraft**
- **Model:** $19.99 one-time, offline, for Windows and Ubuntu ([dungeondraft.net](https://dungeondraft.net/)).
- **What DMs value:**
  - Smart tiling, object scattering and built-in lighting.
  - Community asset packs (`.dungeondraft_pack`).
  - **Universal VTT export** (`.dd2vtt`).
- **Pain points:** desktop only, and you manage the asset packs yourself.

**Universal VTT (UVTT)**
- A JSON format with these fields ([Arkenforge spec](https://arkenforge.com/universal-vtt-files/)):
  - `format`
  - `resolution{map_origin, map_size, pixels_per_grid}`
  - `line_of_sight` (polylines)
  - `objects_line_of_sight`
  - `portals{position, bounds, rotation, closed, freestanding}`
  - `environment{baked_lighting, ambient_light}`
  - `lights{position, range, intensity, color, shadows}`
  - `image` (base64)
- Imported by Roll20 ([help](https://help.roll20.net/hc/en-us/articles/41643201127831-Universal-Virtual-Tabletop-UVTT-Support)) and by Foundry through a module ([dd-import](https://foundryvtt.com/packages/dd-import/)).
- **Our generator should export UVTT.**

**Wonderdraft**
- **Model:** $29.99 one-time, for Windows and Ubuntu ([wonderdraft.net](http://wonderdraft.net/)).
- **What DMs value:**
  - Brushing landmasses with smooth coastlines.
  - Landmass generation, rivers and roads, themes and label presets.
- **Pain points:** world and regional maps only. Output is static images with no structured data **[unverified as a community complaint]**.

**Inkarnate**
- **Model:** browser-based. The free tier exports at 2K, allows up to 10 maps and is for personal use only. Pro was $25/yr for 8K exports ([inkarnate.com](https://inkarnate.com/)). A $29.99/yr "Base" plan appeared in July 2026 ([changelog](https://feedback.inkarnate.com/changelog/new-base-plan-and-more)), so the tiers are in flux.
- **What DMs value:** a huge art library and good-looking results quickly.
- **Pain points:** a subscription, resolution caps, and flat images with no walls.

**Dungeon Scrawl**
- **Model:** free in the browser with no sign-up. Pro is $5/mo for high-resolution and PDF export. It is now part of Roll20 ([Roll20 help](https://help.roll20.net/hc/articles/16981022708247)).
- **What DMs value:** very fast drawing of old-school dungeons.
- **Pain points:** large dungeons can't be exported as an image because of the browser's canvas limits ([itch devlog](https://probabletrain.itch.io/dungeon-scrawl/devlog/439864/dungeon-scrawl-v2-is-now-available)).

**Watabou generators** (Medieval Fantasy City Generator, Village, Neighbourhood, One Page Dungeon)
- **What DMs value:** a good, instant result in one click, plus JSON export from four of the generators.
- **Pain points:**
  - No re-import for editing, and no published schema.
  - The generators are not open source ([itch comments](https://itch.io/t/3635229/export-import)).
- **Lesson:** "generate, then *edit*" is the gap to fill.

### 1.3 World and lore tools

**World Anvil**
- **What DMs value:**
  - Templated articles, secrets, timelines and interactive maps.
  - Subscriber groups that give per-player access ([secrets workflow](https://www.worldanvil.com/learn/workflows/secrets-workflow)).
- **Pain points:**
  - The free tier is public and shows ads.
  - Cluttered menus, caps on storage and co-authors, and online-only editing.
  - The pain points come from a competitor's page and are one-sided ([LegendKeeper](https://www.legendkeeper.com/world-anvil-alternative/)).

**Kanka**
- **What DMs value:**
  - An entity-centric model (characters, locations, families, quests, journals) with links between entities.
  - Detailed permissions.
  - The free version can be self-hosted ([docs](https://docs.kanka.io/en/latest/self-hosting.html)).
- **Pain points:**
  - "Source available" under a Commons Clause (selling it is not allowed) ([LICENSE](https://github.com/owlchester/kanka)).
  - No support for self-hosters.

**LegendKeeper**
- **What DMs value:**
  - A fast wiki with **secrets** (GM-only blocks, including on map pins).
  - A nested map atlas with pins, whiteboard "boards", and offline editing ([FAQ](https://legendkeeper.com/faq)).
- **Pain points:**
  - Subscription only, around $7.50/mo **[unverified]**.
  - Offline mode works only in the browser.

**Obsidian campaign vaults**
- **What DMs value:**
  - Plain local Markdown you own, with backlinks.
  - Plugins: Fantasy Statblocks, Initiative Tracker (~165k downloads), Dice Roller, Leaflet maps ([plugin page](https://community.obsidian.md/plugins/initiative-tracker)), plus Dataview and Templater.
- **Pain points:**
  - Single-user.
  - Plugin sprawl.
  - Sharing with players means curating content by hand.
- **Lesson:** support Markdown export and import of lore.

### 1.4 Branching and quest tools

**Twine**
- **Licence:** GPL-3.0 ([repo](https://github.com/klembot/twinejs)).
- **What DMs value:** a visual graph of passages.
- **Pain points:** state logic is locked into story-format macros (Harlowe/SugarCube), and the GPL is copyleft.

**Ink and inkjs**
- **Licence:** MIT ([inkle](https://inklestudios.com/ink/), [inkjs](https://github.com/y-lohse/inkjs)). inkjs has about 81k npm downloads a week (npm API, 2026-12).
- **What DMs value:** text-first knots, stitches and diverts, variables, and compiling to JSON.
- **Pain points:** it is a script language, not a graph UI.

**Yarn Spinner**
- **Licence:** MIT ([repo](https://github.com/YarnSpinnerTool/YarnSpinner)).
- **What DMs value:** nodes plus `<<if>>`/commands, and it is designer-friendly.
- **Pain points:** the core is C#. The JS runtimes are thin (`yarn-bound` has about 450 downloads a week).

**Lesson:** build our own JSON quest graph (§6). Treat Ink import as a P2 feature.

### 1.5 Cross-cutting lessons
- **Copy:**
  - Owlbear's zero-friction join.
  - Foundry's one-time/self-hosted model and walls, vision and fog.
  - LegendKeeper's inline secrets.
  - Kanka's entity links and permissions.
  - UVTT interoperability.
- **Avoid:**
  - Client-side "security" (Foundry, as above).
  - Basics that need plugins (Foundry's module dependency).
  - Paywall-shaped gaps such as Roll20's Dynamic Lighting.
  - Generators you can't edit afterwards (Watabou).

### 1.6 Prioritised MVP feature list

**P0: the first playable session**
1. **LAN lobby.** Join by URL with a name and room PIN. Roles are DM and player. Reconnect resumes the seat (§7).
2. **Map canvas.** Square grid, pan and zoom, tokens with owners, and three layers: map, tokens, and DM-only.
3. **Server-side fog of war.** Tracks both explored cells and live token vision on the tile grid. The DM has a reveal/hide brush. Players never receive unexplored data.
4. **Dice.**
   - `tta-dice/1` notation evaluated on the server.
   - Public, GM, self and blind rolls, with a persistent roll log.
   - Damage-type labels, and an "apply damage" action that lowers token HP.
5. **Procedural map generator.**
   - BSP dungeon and cellular-automata cave.
   - Seed, reroll, and hand-edit cells afterwards.
   - Auto-tiled rendering with seamless textures.
   - UVTT export.
6. **Rule set as data.** A check/resolution profile (§2), damage types, conditions and clocks. JSON export/import.
7. **Lore wiki.** Entries with tags, aliases and links. Visibility per entry and per secret block. JSON and Markdown export/import.
8. **Loot tables and chests.** Weighted and nested tables. Chests are seeded and deterministic, and the DM can preview, reroll, lock or edit them (§5).

**P1**
9. Quest/story graph with flags, conditions and effects, plus a DM dashboard.
10. LLM NPCs with TTS. Retrieval respects visibility, and new facts go to a DM review queue (§6).
11. Initiative and turn tracker, conditions, and progress clocks.
12. GPU broker and job queue for texture/3D generation (§8).
13. Overland hex/world maps (noise and biomes) and village/town generation.

**P2**
- Solo AI-DM mode.
- WFC-dressed rooms.
- Wall/door vision on imported non-tile maps.
- Handouts and ambient audio.
- Ink and Obsidian import.
- Gloomhaven-style decks.

---

## 2. Other systems' core resolution (for a generic rules engine)

**Pathfinder 2e**
- **Core roll:** d20 + modifier vs DC.
  - Meet the DC: success.
  - Meet the DC +10 or more: critical success.
  - Miss by 10 or more: critical failure.
- **Natural 20 and natural 1:** a natural 20 moves the result one degree better and a natural 1 one degree worse. This adjustment is applied before other degree-changing effects ([AoN, Player Core p.401](https://2e.aonprd.com/Rules.aspx?ID=2286)).
- If an effect lists no critical outcome, the critical outcome is the same as the normal one.
- Multiple attack penalty: −5/−10, or −4/−8 with agile **[unverified]**.
- **Licence:** the Remaster core books are published under Paizo's **ORC** licence. Archives of Nethys is the official free rules site.
- **Engine needs:** margin-based degree bands, plus a step shift on natural results.

**Call of Cthulhu 7e / Basic Roleplaying (BRP)**
- **Core roll:** roll d100 at or under a skill value.
- **CoC success levels:** Regular ≤ skill, Hard ≤ ½ skill, Extreme ≤ ⅕ skill ([Chaosium CoC wiki](https://cocwiki.chaosium.com/rules/game-system.html)).
  - Critical is 01.
  - Fumble is 100, or 96–100 when the skill is under 50 **[forum-sourced]**.
- **CoC bonus/penalty dice:** roll extra tens dice and keep the lower (bonus) or higher (penalty). Bonus and penalty dice cancel one for one.
- **CoC pushed rolls:** a reroll where failure brings a dire consequence.
- **CoC opposed rolls:** the higher success level wins, and ties go to the higher skill (same source).
- **BRP Universal Game Engine:**
  - Critical ≤ 1/20 of skill, rounded up.
  - Special ≤ ⅕ of skill **[secondary source]**.
  - Fumble is 99 or 00 ([BRP ORC doc](https://www.chaosium.com/content/orclicense/BasicRoleplaying-ORC-Content-Document.pdf), via search summary).
- **Licence:** the BRP:UGE text is under **ORC** ([Chaosium](https://www.chaosium.com/orclicense/)). Call of Cthulhu itself is **not** open.
- **Engine needs:** roll-under comparison with fractional thresholds, and a tens-digit bonus/penalty die.

**Savage Worlds (SWADE)**
- **Trait roll:** the trait die (d4–d12) plus modifiers vs a target number of 4. Each full 4 over the target is a **raise**.
- **Aces:** a die that rolls its maximum is rolled again and added.
- **Wild Cards** also roll a d6 **Wild Die**, which can also ace, and keep the higher of the two. Only one Wild Die is rolled per action ([summary](https://tabletoprpg.quest/doku.php/savage/raise), [Wikipedia](https://en.wikipedia.org/wiki/Savage_Worlds)).
- **Notation:** `{1d8!,1d6!}kh1+mods`.
- **Licence:** proprietary. Free non-approved products fall under the Fan License, commercial products under the ACES licence (revocable), and there is also the SWAG community store ([Pinnacle](https://shop.peginc.com/pages/licensing)). Not open content.

**Blades in the Dark (Forged in the Dark)**
- **Core roll:** roll d6s equal to the action rating and read the **highest** die ([SRD](https://bladesinthedark.com/core-system)).
  - 6: full success.
  - Two or more 6s: critical.
  - 4–5: partial success with a complication.
  - 1–3: bad outcome.
  - Zero dice: roll 2d6 and take the lowest. No critical is possible.
- Before the roll, the GM sets position (controlled, risky or desperate) and effect.
- Progress clocks are core and should be a generic engine widget.
- **Licence:** the SRD is **CC BY 3.0**. The FitD logo and the Duskwall setting are excluded ([bladesinthedark.com](https://bladesinthedark.com/node/33)).

**Powered by the Apocalypse (PbtA)**
- **Core roll:** moves are triggered by the fiction. Roll 2d6 + stat.
  - 10+: strong hit.
  - 7–9: weak hit (success with a cost or a choice).
  - 6−: miss. The GM makes a move.
- The GM doesn't roll. Some hacks add a 12+ tier ([Wikipedia](https://en.wikipedia.org/wiki/Powered_by_the_Apocalypse)). The thresholds are standard Apocalypse World **[not re-read in primary text]**.
- **Licence:** there is no SRD or open licence. "PbtA" is the Bakers' *policy* for inspired games, so you can reuse the mechanics but not the text ([open letter](https://pbta.gplusarchive.online/?p=19209)).

**Fate Core / FAE / Condensed**
- **Core roll:** 4dF (−4..+4) + skill vs opposition, which is either a fixed difficulty or an active roll. The margin is counted in **shifts**.
  - Lower: fail.
  - Equal: tie.
  - 1–2 shifts: succeed.
  - 3+ shifts: **succeed with style** ([four outcomes](https://fate-srd.com/fate-core/four-outcomes)).
- **The ladder** runs from −2 Terrible to +8 Legendary ([ladder](https://fate-srd.com/fate-core/taking-action-dice-ladder)).
- Invoking an aspect gives +2 or a reroll **[not fetched]**.
- **Licence:** the SRD is available under **CC BY 3.0** and under OGL 1.0a. The Fate trademark and font are excluded ([fate-srd](https://fate-srd.com/official-licensing-fate/cc)).

**Mörk Borg**
- **Core roll:** d20 + ability (−3..+3) ≥ DR. The normal DR is 12 ([forum summary](https://gamersplane.com/forums/thread/25392)).
  - Natural 20: crit. Natural 1: fumble.
  - Melee attacks use Strength and ranged attacks use Presence. Defence is Agility vs DR12.
  - The DR scale runs 6–18 **[unverified against the rulebook]**.
- **Licence:** the free MÖRK BORG Third Party License ([summary](https://liberludorum.com/2021/07/05/the-mork-borg-third-party-license-you/)).
  - No sign-up needed, and you may restate the rules.
  - You may **not** reproduce official text or art.
  - A compatibility logo is available.
  - NFTs are banned and the legal notice is mandatory.
  - It is not "open content" in the CC sense.

**Cypher System**
- **Difficulty:** the GM sets it from 1 to 10. Difficulty 0 is routine and succeeds automatically.
- **Easing a task:** each step lowers difficulty by 1.
  - Skills: trained −1, specialized −2. An inability adds +1.
  - Assets: up to 2 steps.
  - Effort: up to 6 steps. It costs 3 Pool points plus 2 per extra level.
- **The roll:** target number = difficulty × 3. Roll d20 ≥ target number.
- **Special rolls** ([Old Gus' CSRD quick ref](https://callmepartario.github.io/og-csrd/pdfs/cypher-og-csqr-old-gus-cypher-system-quick-reference.pdf)):
  - 1: GM intrusion.
  - 17: +1 damage. 18: +2 damage.
  - 19: minor effect or +3 damage.
  - 20: major effect or +4 damage, and spent Pool is refunded.
- **Licence:** the free **CSOL** covers the CSRD ([csol](https://csol.montecookgames.com/)). The newer **Cypher Open License** covers a new CRD, and CSRD material can't be used under it ([COL FAQ](https://col.montecookgames.com/faq/)). Pick one reference document **[edition details unverified]**.

**Gloomhaven**
- **No dice.** An attack draws from a 20-card modifier deck: 6× +0, 5× +1, 5× −1, 1× +2, 1× −2, 1× 2x and 1× null ([unofficial summary](https://lehi-innovation.github.io/boardgame-rules/rules/gloomhaven/)).
- **Reshuffle:** if a null or 2x was drawn, the deck is reshuffled at the end of the round. An empty deck is reshuffled immediately.
- **Advantage:** draw two and use the better one. **Disadvantage:** use the worse one and ignore rolling modifiers.
- **Rolling modifiers** keep drawing and add up.
- **Bless and curse** cards are shuffled in and removed when drawn, with at most 10 curses.
- Monsters share one deck.
- **Licence:** proprietary (Cephalofair). I found no open or fan licence **[unverified]**.
- **Engine needs:** a stateful **deck** randomiser, separate from dice.

### 2.1 Generic check model (covers all of the above)

```ts
type Check = {
  source: { dice: string }                       // "1d20+@mod", "2d6+@cool", "{1d8!,1d6!}kh1", "4dF+@skill", "d%"
        | { pool: string; read: 'highest' | 'lowest' | 'successes' | 'sum' }  // Blades: "@rating d6", zero → "2d6kl1"
        | { deck: string; mode?: 'normal' | 'advantage' | 'disadvantage' };    // Gloomhaven
  target?: string;                                // expression: DC, TN (Cypher: "@difficulty*3"), skill value
  compare: 'gte' | 'lte' | 'margin';              // roll-over, roll-under (CoC/BRP), or opposed/margin (Fate/PF2e)
  bands: { id: string; when: Cond }[];            // ordered; first match wins
  naturalShift?: { face: number; steps: number }[];   // PF2e: [{20,+1},{1,-1}]
  raisesEvery?: number;                           // Savage Worlds: 4
};
// Example bands:
// PF2e:  margin>=10 crit | margin>=0 success | margin>-10 fail | else critfail
// CoC:   roll==1 crit | roll<=t/5 extreme | roll<=t/2 hard | roll<=t regular | fumble rule | else fail
// Blades: count(6)>=2 crit | max==6 full | max>=4 partial | else bad
// PbtA:  total>=10 strong | total>=7 weak | else miss
// Fate:  shifts>=3 style | >=1 success | ==0 tie | else fail
```

---

## 3. Dice notation

### 3.1 What the popular rollers support

| Feature | Roll20 | Foundry VTT | rpg-dice-roller |
|---|---|---|---|
| Basic and percentile | `NdX`, `d%` | `NdX`, `d100` | `NdX`, `d%` ([dice](https://dice-roller.github.io/documentation/guide/notation/dice.html)) |
| Fate | `4dF` | `4df` | `4dF`, `dF.1` variant |
| Keep / drop | `kh kl dh dl` | `kh`(`k`) `kl` `dh` `dl`(`d`) | `kh`(`k`) `kl` `dh` `dl`(`d`) |
| Explode | `!` `!!`(compound) `!p`(penetrate) ([help](https://help.roll20.net/hc/articles/360037773133)) | `x`, `xo` (once), `xN` (capped) ([Foundry](https://foundryvtt.com/article/dice-modifiers/)) | `!` `!!` `!p` with compare points |
| Reroll | `r` (repeat), `ro` (once) | **`r` = once**, `rr` = repeat | `r` (repeat), `ro` (once) |
| Success pool | `5d10>8`, `f<2` | **`cs>=8`** counts successes, `cf`, `df`, `sf` | `5d10>=8`, `f<3` |
| Crit highlight | `cs` `cf` | (n/a: `cs` means count successes) | `cs` `cf` |
| Min/max, sort, unique | `s`, `sd` | `min` `max` | `min` `max` `s/sa/sd` `u/uo` |
| Groups | `{a,b}kh1` | `{a,b}kh` | `{a,b}k1` |
| Modifier order | left to right | left to right | **fixed order**: min, max, explode, reroll, unique, keep, drop, target, cs, cf, sort ([modifiers](https://dice-roller.github.io/documentation/guide/notation/modifiers.html)) |

**Conflicts to resolve:**
- What `r` means: Foundry rerolls once, while Roll20 and rpg-dice-roller reroll repeatedly.
- What `cs` means: Foundry counts successes, while the others highlight crits.

### 3.2 Library check: `@dice-roller/rpg-dice-roller`

- **Licence:** MIT (npm registry and GitHub API, checked 2026-12-14).
- **Releases:** the stable version is **5.5.4** (2026-11-21). **v6 is in release candidate**: `6.0.0-rc.1` came out on 2026-12-14, after 18 betas since 2026-11-11.
  - Earlier there was a long gap: 5.5.0 (Nov 2023), 5.5.1 (Feb 2025), then 5.5.2 (Nov 2026).
- **Usage:** about 8.2k downloads a week, 287 stars, 5 open issues. The repo is pushed daily ([GitHub](https://github.com/dice-roller/rpg-dice-roller)).
- **Dependencies:** v5 depends on `mathjs ^15` and `random-js ^2`. v6 drops both and depends on `pure-rand ^7` (MIT).
- **RNG:** pluggable. Any object with `next()` returning a 32-bit integer can be used, and a seedable MT19937 is built in ([customisation](https://dice-roller.github.io/documentation/guide/customisation.html)).
- The unscoped `rpg-dice-roller` package is deprecated.

### 3.3 Recommendation: own grammar and evaluator, using rpg-dice-roller as a test oracle

**Why not use the library directly:**
- Rule sets are exported as JSON that contains dice strings. Their meaning must not change when an upstream major version changes, and v6 is mid-release right now.
- We need a typed AST and a per-die result tree to drive animations, damage typing, the audit log and the hidden/blind roll split.
- Most system-specific behaviour (bands, CoC tens dice, the Fate ladder, decks) lives in our rules layer anyway.
- The size is modest [est.]: about 600–1,000 lines of code, with peggy (MIT, 5.1.1) or a hand-written Pratt parser.

**How to use the library anyway:**
- Make our syntax compatible with Roll20 and rpg-dice-roller for the shared subset.
- Port the library's documented examples as test cases.
- Add it as a devDependency for differential tests.

**Fallback if time is short:** wrap rpg-dice-roller 5.5.4 behind a `DiceEngine` interface, pinned, and switch to v6 once it is final.

**Proposed `tta-dice/1` grammar** (extends the sketch in `dnd5e-srd.md` §7):

```ebnf
expr      = term , { ("+" | "-") , term } ;
term      = factor , { ("*" | "/" | "%") , factor } ;        (* "/" floors by default; 5e rounds down *)
factor    = ["-"] , ( number | dice | group | call | var | "(" , expr , ")" ) , [ label ] ;
dice      = [ count ] , "d" , sides , { modifier } ;
count     = int | "(" , expr , ")" ;
sides     = int | "%" | "F" | "{" , int , { "," , int } , "}" ;      (* custom faces *)
modifier  = "min" int | "max" int
          | "!" [ "!" | "p" ] [ cmp ]                                  (* explode / compound / penetrate *)
          | "ro" [ cmp ] | "rr" [ cmp ] | "r" [ cmp ]                  (* r == rr; serialise as rr *)
          | ("kh" | "kl" | "k") [ int ] | ("dh" | "dl") [ int ]        (* no bare "d" drop: avoids ambiguity *)
          | cmp [ "f" cmp ]                                            (* success pool, optional failures *)
          | ("cs" | "cf") [ cmp ]                                      (* crit highlight only *)
          | "s" | "sa" | "sd" | "b" int | "p" int ;                    (* b/p: CoC bonus/penalty tens dice, d% only *)
group     = "{" , expr , { "," , expr } , "}" , { ("kh"|"kl"|"k"|"dh"|"dl") [int] | cmp } ;
cmp       = ( "=" | "<>" | "<" | ">" | "<=" | ">=" ) , int | int ;
call      = ("floor"|"ceil"|"round"|"abs"|"min"|"max") , "(" , expr , { "," , expr } , ")" ;
var       = "@" , ident , { "." , ident } ;                            (* @str.mod, @pb, @rating *)
label     = "[" , text , "]" ;                                         (* damage type / flavour: 2d6[fire] *)
```

**Rules for the grammar:**
- Modifiers run in a fixed order: min, max, explode, reroll, keep, drop, success, crit, sort. The order in the text doesn't matter.
- Limits:
  - At most 1,000 dice per term.
  - At most 100 explosions per die.
  - At most 1e6 sides.
  - Reject `d1!` and any other explode condition that always matches.

**Results** are returned as JSON:

```ts
{ expr, total, terms: [{ dice: [{ value, flags: ['exploded'|'dropped'|'rerolled'|'success'|'crit'] }], subtotal, label }], rng: { kind: 'crypto' | 'seeded', seed? } }
```

**Examples:**

| Use | Expression |
|---|---|
| PF2e attack | `1d20+@atk` |
| CoC with one bonus die | `d%b1` |
| Savage Worlds | `{1d8!,1d6!}kh1+2` |
| Blades | `3d6kh1`, zero dice `2d6kl1` |
| PbtA | `2d6+@cool` |
| Fate | `4dF+@skill` |
| Success pool | `6d10>=8f1` |

Gloomhaven decks are a separate API: `draw(@deck)`.

---

## 4. Procedural map generation (TypeScript)

**Common output:**
- `Grid<TerrainId>`, holding cells such as floor, wall, water, grass and door.
- `features[]`: stairs, chests, lights, spawns.
- Wall segments derived from floor/wall cell edges.
- `meta{generator, generatorVersion, seed, params}`.

**Persist the generated grid, not just the seed.** Code changes alter the output for the same seed.

### 4.1 Dungeons and caves

**BSP rooms and corridors** ([RogueBasin](https://www.roguebasin.com/index.php/Basic_BSP_Dungeon_generation))
- **Method:**
  1. Split a rectangle recursively.
  2. Place one room per leaf.
  3. Connect sibling leaves bottom-up with straight or Z-shaped corridors.
- **Output:** a rectangular room graph, which is also a ready-made "room list" for encounters and loot.
- **Pros:** rooms never overlap. Split ratios control the feel (0.45–0.55 gives uniform rooms, 0.1–0.9 varied ones).
- **Cons:** it looks gridded, and there are no loops unless you add extra corridors.
- **Texturing:** floor and wall terrain, with walls auto-tiled as a 47-blob. Doors go where a corridor meets a room, and those become UVTT portals.

**Cellular-automata caves** ([RogueBasin](https://www.roguebasin.com/index.php/Cellular_Automata_Method_for_Generating_Random_Cave-Like_Levels); the page timed out for me, so these parameters are from memory **[unverified]**)
- **Method:**
  1. Fill about 45% of cells with wall at random.
  2. Run 4–5 iterations: a cell becomes wall if it has at least 5 wall neighbours in its 3×3 area.
  3. Flood-fill, then keep the largest region or tunnel between regions.
- **Output:** organic blobs.
- **Pros:** looks natural and is cheap.
- **Cons:** creates disconnected pockets and has no room semantics.
- **Texturing:** marching-squares contour, so walls are smooth polygons, with a cave-floor texture.

**Drunkard walk**
- **Method:** one or more random walkers carve floor until X% of the map is open. Bias the walk toward unexplored areas.
- **Output:** winding tunnels and mines.
- **Pros:** trivially connected and very simple.
- **Cons:** density is uneven, and it needs a cap and a bias to avoid blobs.
- **Texturing:** same as caves. Can be mixed with BSP rooms (carve walkers between rooms).

**Wave Function Collapse** (original [mxgmn/WaveFunctionCollapse](https://github.com/mxgmn/WaveFunctionCollapse), MIT; JS port [kchapelier/wavefunctioncollapse](https://github.com/kchapelier/wavefunctioncollapse), MIT, last pushed 2023)
- **Method:** propagate tile adjacency constraints, learned from a sample (overlapping model) or from a rule list (simple tiled model).
- **Output:** a tile grid.
- **Pros:** strong local style. Good for room interiors, decoration and town blocks.
- **Cons:** contradictions need retries or backtracking, and nothing guarantees global connectivity. Run it inside BSP rooms rather than as the whole-map generator.
- **Texturing:** the tiles are already semantic, so map them to texture IDs.

### 4.2 Overland, regions and cities

**Noise heightmap → biomes** ([Red Blob Games](https://www.redblobgames.com/maps/terrain-from-noise/))
- **Method:**
  1. Elevation is a sum of octaves (1, ½, ¼…) normalised to 0–1, then `pow(e, k)` for flatter valleys.
  2. Moisture is a second noise field with an independent seed.
  3. Look up the biome Whittaker-style from elevation and moisture.
  4. For islands, use a distance falloff.
- **Output:** biome per hex or per cell.
- **Pros:** fast, chunkable, infinite.
- **Cons:** no global structure, so rivers and mountain ranges must be added. One option is flowing rivers downhill on the hex graph.
- **Library:** `simplex-noise` (MIT, 4.0.3). It takes a random function, so it is seedable.

**Poisson-disk points → Voronoi regions** (Delaunay/Voronoi via `d3-delaunay` ISC 6.0.6 or `delaunator` ISC 5.1.0; approach per [Amit Patel's polygon map generation](http://www-cs-students.stanford.edu/~amitp/game-programming/polygon-map-generation/), which I couldn't reach today)
- **Method:** Lloyd relaxation, then use cells as kingdoms, provinces or wards. The adjacency graph is the travel network.
- **Pros:** natural regions and a graph structure.
- **Cons:** not a grid, so it must be rasterised to cells or hexes for tiles.

**Cities and villages**
- **Method:**
  1. Voronoi patches become wards. The inner ring is the walled core.
  2. Streets run along cell edges toward gates.
  3. Building lots come from recursive polygon subdivision, which is BSP on polygons.
- Watabou's MFCG is the reference look **[its exact algorithm is unverified; not open source]**.
- **MVP village:** 1–3 roads found by A* over a noise cost field, with lots along the roads.

### 4.3 Texturing with a small set of seamless textures

1. **Base fill.** Sample each terrain's seamless texture in world space (`uv = worldPos / texWorldSize`). Neighbouring cells then never show seams. To hide repetition, add per-region rotation/offset or stochastic tiling [est.].
2. **Terrain transitions** use marching squares on cell corners (a "dual grid").
   - Corner index = `TL + 2·TR + 4·BL + 8·BR`, which gives 16 cases ([boristhebrave](https://www.boristhebrave.com/2013/07/14/tileset-roundup/)).
   - Draw terrains in priority order (water < sand < dirt < grass < forest). Clip each layer with one of 16 **procedurally generated alpha masks**: noise-wobbled, soft-edged, made once per style.
   - This avoids drawing art for every pair of terrains.
3. **Walls.** Use the 47-blob tileset: an 8-neighbour bitmask where a corner only counts when both adjacent edges are solid, giving 47 tiles plus empty (same source). Generate the 47 variants by compositing wall texture, floor texture and a bevel/shadow mask.
   - **Alternative:** fill the marching-squares wall polygons with the wall texture plus an outline. This also gives the vector walls needed for vision and UVTT `line_of_sight`.
4. **Water.** Shoreline foam is an edge band of the transition mask. Animation is a shader [est.].
5. **Hex maps.** Clip the biome texture to each hex. Blend along hex edges with the same mask idea.

### 4.4 Seeded PRNG

- **Recommended: `sfc32`.** It has 128-bit state and passes PractRand and BigCrush.
- **Seeding:** seed it from a string hash such as `xmur3`/`cyrb128`, e.g. `sfc32(...hash("world:map-12:chests"))` ([bryc PRNGs](https://github.com/bryc/code/blob/master/jshash/PRNGs.md)).
- **Avoid for important streams:**
  - `mulberry32`, which "appears to skip a third of all 32-bit values".
  - `xoshiro128**`, which has weak low bits (same source).
- **Off-the-shelf alternative:** `pure-rand` (MIT, 8.4.2, actively maintained). It offers xoroshiro128+, MT19937 and a congruential generator, with an immutable API.

**Practices:**
- Derive an **independent stream per purpose**, hashed from (worldSeed, mapId, purpose, index). Adding one extra call then never shifts unrelated results.
- Use integer maths (`Math.imul`).
- Generate on the server only.
- Store `generatorVersion` with the seed.
- If you use rot.js generators, set `ROT.RNG.setSeed` from the derived stream.

**Useful libraries:**
- `rot-js` (BSD-3, 2.2.1, last pushed Nov 2024): Digger, Uniform, Rogue and Cellular map generators, mazes, FOV and A*.
- `simplex-noise`, `d3-delaunay` and `pure-rand`, as above.

---

## 5. Loot and RNG

```jsonc
{ "id": "chest-dungeon-t1", "version": 3, "rolls": "1d3", "unique": true,
  "entries": [
    { "w": 60, "coins": "2d6*10", "currency": "gp" },
    { "w": 25, "table": "consumables-common" },                       // nested table
    { "w": 10, "tier": { "common": 70, "uncommon": 25, "rare": 5 } },   // rarity → item-in-tier
    { "w": 5,  "item": "potion-greater-healing", "qty": "1" },
    { "w": 20, "nothing": true, "when": { "flag": "chest_trapped" } }   // conditional entry
  ],
  "pity": [{ "tier": "rare", "afterMisses": 8, "scope": "party" }] }
```

**Weighted selection**
- Use integer weights, a cumulative sum and a binary search.
- Vose's alias method gives O(1) sampling after O(n) setup ([Keith Schwarz](https://www.keithschwarz.com/darts-dice-coins/)). It only pays off for huge tables or volumes, which a TTRPG won't reach.

**Nested tables**
- An entry can be an item, a table reference, a tier, coins (a dice expression), or nothing.
- Detect cycles at import and cap depth at about 8.
- `unique` means drawing without replacement within one chest.

**Rarity tiers**
- Roll in two stages: first the tier, then an item within the tier.
- Adding items to one tier then doesn't dilute the others.
- Tier weights scale with chest level, region or a luck modifier.

**Bad-luck protection**
- **Hard pity:** a guaranteed tier after N misses. Hearthstone, for example, guarantees an epic within 10 packs and a legendary within 40 ([hearthstone.wiki.gg](https://hearthstone.wiki.gg/wiki/Card_Pack)), community-documented.
- **Soft pity / PRD:** the chance rises with each miss and resets on a hit, as in Dota 2's P(N)=C·N **[wiki unreachable (402); from memory]**.
- **Shuffle bag:** draw without replacement from a bag filled in the target proportions. This gives exact proportions per cycle, like Gloomhaven decks.
- Store the counters in world state, visible to the DM.

**Deterministic but re-rollable chests**
- `seed = hash(campaignSeed, mapId, chestId, tableId@version, rerollNonce)`.
  - Each chest is independent of the order chests are opened in, because no shared stream is used.
- Roll at map generation so the DM can preview. Players receive contents **only on open**.
- **Persist a snapshot** of {items, seed inputs, table version, pity snapshot}. Later edits to a table never change chests that already exist.
- **DM actions:**
  - **Reroll:** increments `rerollNonce` and logs the previous result.
  - **Lock.**
  - **Edit:** a manual override, flagged as such.
- If pity applies, include the pity counter in the inputs. The result is then a deterministic function of (seed, state).

---

## 6. Narrative tooling

### 6.1 Data model

```ts
type Flag = { id: string; type: 'bool' | 'int' | 'string' | 'enum'; value: unknown; visibility: Vis };
type Vis  = 'public' | 'party' | { players: string[] } | 'dm';
type Cond = { all: Cond[] } | { any: Cond[] } | { not: Cond }
          | { flag: string; op: '==' | '!=' | '>=' | '<=' | '>' | '<'; value: unknown }
          | { questStatus: string; is: 'active' | 'done' | 'failed' } | { clock: string; gte: number };
type Effect = { setFlag: [string, unknown] } | { incFlag: [string, number] } | { tickClock: [string, number] }
            | { revealLore: { entry: string; secret?: string; to: Vis } } | { giveItem: [string, string] }
            | { startQuest: string } | { setQuestStatus: [string, string] } | { npcAttitude: [string, number] };
type QuestNode = { id: string; kind: 'beat' | 'choice' | 'hub' | 'ending'; text: string; dmNotes?: string;
                   location?: string; npcs?: string[]; onEnter?: Effect[] };
type QuestEdge = { from: string; to: string; label?: string; when?: Cond; auto?: boolean; priority?: number; effects?: Effect[] };
type Quest = { id: string; title: string; status: 'hidden' | 'active' | 'done' | 'failed'; start: string;
               nodes: QuestNode[]; edges: QuestEdge[] };
type Storylet = { id: string; when: Cond; weight?: number; content: string; effects: Effect[]; once?: boolean };
```

**Conditions**
- Conditions are a JSON AST evaluated by our own small interpreter. Never use `eval`.
- `json-logic-js` (MIT) is an alternative.

**State changes**
- World state changes **only through Effects**. Each change is appended to an event log recording who, when, which node and why.
- The log gives undo, "previously on…" recaps, and LLM context.

**Structure patterns**
- **Branch-and-bottleneck** for main quests.
- **Hub** nodes for towns.
- **Storylets** (quality-based narrative: content unlocks when conditions match) for sandbox play and the AI DM ([Emily Short](https://emshort.blog/2016/04/12/beyond-branching-quality-based-and-salience-based-narrative-structures/)).
- **Clocks** for threats.

**Export:** versioned JSON (`"schema": "tta.quests/1"`) with stable IDs.

### 6.2 LLM NPCs that respect canon and secrets

**Lore entries**

```ts
LoreEntry = {
  id, title,
  aliases[], tags[],
  visibility: Vis,
  status: 'canon' | 'rumour' | 'draft',
  body,
  secrets: [{ id, text, knownBy: npcIds, revealWhen?: Cond }],
  links[]
}
```

Each NPC has `{ persona, voiceId, knows: tags/entryIds, attitude, speechStyle }`.

**Context assembly**, done on the server for each NPC turn:

1. **Filter first.** The candidates are entries the NPC *knows*, with secrets included only when `knownBy` contains the NPC and `revealWhen` holds (or the DM toggled it). DM-only material that the NPC doesn't know is **never in the prompt**.
2. **Retrieve.** Match keys and aliases against the last N messages, with secondary-key logic (AND/NOT), "constant" entries, insertion order and a token budget. This is the proven SillyTavern World Info design ([docs](https://docs.sillytavern.app/usage/core-concepts/worldinfo/)). Then expand by tags for the current location and active quests. Embeddings can come later.
3. **Prompt.** Persona, then labelled "facts you know (canon)", then scene state, then recent dialogue. Tell the model to say it doesn't know when a fact is absent.
4. **Structured output.** `{say, emotion, actions[], proposedFacts[]}`.
   - The server validates actions: the item exists, the price is within the table, and so on.
   - `proposedFacts` go to a **DM review queue** with status `rumour`. They never become canon automatically.
5. **Threat model.** Player text is untrusted (prompt injection, OWASP LLM01). The system prompt is not a secret store (LLM07, system prompt leakage). Sensitive-information disclosure (LLM02) is prevented by **not including secrets** at all ([OWASP GenAI Top 10](https://genai.owasp.org/llm-top-10/), [summary](https://www.hackerone.com/ai/owasp-top-10-llms-2025)).
6. **Audit.** Store the assembled context for every reply so the DM can see why an NPC said something.

**Solo AI-DM mode:**
- The AI DM may read the DM layer.
- Its narration still goes through the per-player projection (§7).
- Hidden rolls stay on the server.

---

## 7. Multiplayer architecture (LAN)

**Server-authoritative command/event loop**
- The client sends `{type, payload, clientSeq}`.
- The server then:
  1. checks the session's identity;
  2. checks role and token ownership;
  3. validates against the rules (movement, walls);
  4. applies the change;
  5. appends `event{seq}`;
  6. pushes a **per-recipient projection**.

**Rooms**
- `campaign:{id}` for presence.
- `scene:{id}` for map events.
- `user:{id}` for whispers and blind results.
- `dm:{campaign}`.

**Projection `view(state, user)`**
- It removes:
  - the DM layer (notes, traps, hidden tokens);
  - unexplored cells;
  - chest contents until opened;
  - NPC stats;
  - other players' private notes.
- Only the **diffs of the projection** are sent.
- Competitors filter on the client, so their data is readable in the browser console (Foundry, §1.1).

**Fog of war**
- `explored[party]` is a persistent bitset.
- `visible` is recomputed on each move using symmetric shadowcasting on the tile grid ([Albert Ford](https://www.albertford.com/shadowcasting/)) or rot.js FOV.
- The DM brush edits `explored`.
- **Never send the whole map image.** Send the tile grid plus the texture set for explored cells only (the client renders), or chunk images per explored chunk.
- For imported non-tile maps (P2), use visibility polygons from wall segments.

**Tokens**
- `owners[]`. Visibility levels: none, limited (see the token but not its stats), observer, owner.
- The DM can do everything.
- The server rejects moves on tokens a user doesn't own.

**Dice**
- Rolled on the server with `node:crypto` `randomInt` for live play. Seeded streams are used only for content and replays.
- Visibility can be public, gm, self or blind.
- Results go out with a full per-die breakdown. Client 3D dice are cosmetic and forced to the server's result.
- The roll log is persisted.
- The DM owns the box, so the trust root is the DM. Players can't fake rolls.

**Reconnection**
- Use a session token, and hold the player's seat for N minutes.
- The client sends `lastSeq`. The server replays from a ring buffer, or sends a full snapshot if too far behind.
- Socket.IO connection-state recovery does this for in-memory adapters: `maxDisconnectionDuration`, and `socket.recovered` on the server ([docs](https://socket.io/docs/v4/connection-state-recovery)).
- Colyseus has `allowReconnection(client, secs)` and a client `reconnectionToken` ([docs](https://docs.colyseus.io/room/reconnection)).
- Persist state to SQLite (WAL) so a server restart also recovers.

**Library choice**
- **Recommended:** `socket.io` 4.8.x (MIT), which has rooms, acks and recovery, plus our own projection layer.
- **Alternative:** Colyseus 0.18.x (MIT) has per-client `StateView`, but its docs say it is "not optimized" for large datasets ([StateView](https://docs.colyseus.io/state/view)). Raw `ws` 8.x (MIT) is the minimal option.

**LAN gotcha**
- `getUserMedia` (microphone for talking to NPCs) needs a **secure context**: HTTPS or localhost ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)).
- Plain `http://192.168.x.x` therefore won't get the microphone. Serve HTTPS from a local CA, e.g. mkcert or Caddy's internal CA **[tools not re-verified]**.

---

## 8. AI on one 16 GB GPU

### 8.1 VRAM budget

All figures are approximate.

| Stack | VRAM | Source |
|---|---|---|
| 8B LLM, Q4_K_M | 4.7 GB file + KV cache | file size from [SpecPicks](https://specpicks.com/reviews/best-ssd-local-llm-workstation-nvme-sata-latency-2026); KV cache [est.] |
| 12–14B LLM, Q4 | ~8–9 GB + KV cache | [est.] |
| Small TTS | ~0.5–4 GB | [est.] |
| SDXL / Flux-class image models | ~7 GB / 12+ GB | [est.] |
| Hunyuan3D-2 | 6 GB shape only; **16 GB shape + texture** | [README via search](https://github.com/Tencent/Hunyuan3D-2) |
| Hunyuan3D-2mini | ~5 GB | same |
| TRELLIS | "at least 16GB" | [HF discussion](https://huggingface.co/spaces/microsoft/TRELLIS/discussions/8) |

**Conclusion:** LLM + TTS fits together. The image and 3D stacks can't share the GPU with the LLM.

### 8.2 GPU broker (a single owner of the GPU)

**Modes:** `narrative` (LLM+TTS), `generation` (ComfyUI), `idle`. A switch goes through these steps:

1. **Drain.** Stop accepting new jobs for the current mode and let in-flight jobs finish. ComfyUI also has `/interrupt`.
2. **Unload.**
   - **Ollama:** `keep_alive: 0` on a request, or `ollama stop`. Set `OLLAMA_MAX_LOADED_MODELS=1`, since the default is 3 × number of GPUs ([FAQ](https://docs.ollama.com/faq)).
   - **ComfyUI:** `POST /free {"unload_models":true,"free_memory":true}`. This only sets flags that the prompt worker acts on between prompts ([server.py](https://github.com/comfyanonymous/ComfyUI/blob/master/server.py)), so poll `GET /system_stats` (it reports free VRAM) or `nvidia-smi` until the memory is actually free.
3. **Load.**
   - **Ollama:** preload with an empty request ([FAQ](https://docs.ollama.com/faq)). Use `keep_alive: -1` while in narrative mode.
   - **ComfyUI:** loads the model on the first prompt. Send a warm-up prompt.
   - Useful ComfyUI flags: `--reserve-vram`, `--disable-smart-memory`, `--lowvram`, `--novram` ([cli_args.py](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy/cli_args.py)).
4. **Broadcast progress** to all clients, so they show a "The world shifts…" loading screen with an ETA. The ETA comes from a moving average of past switch durations.

### 8.3 Load times

**Measured figures:**
- 8B Q4 (4.7 GB) loads in a median **1.8 s from NVMe**, versus **10–11 s from SATA** ([SpecPicks](https://specpicks.com/reviews/best-ssd-local-llm-workstation-nvme-sata-latency-2026); methodology not stated).
- Ollama reports `load_duration` (in nanoseconds) on each response. Log it to build real numbers for this machine.

**Estimates for this machine [est.]:**
- **Switching to narrative:** about 2–10 s for the LLM plus 1–10 s for TTS.
- **Switching to generation:** about 5–20 s for the first image checkpoint. 3D pipelines take 10–30 s or more.
- **RAM page cache:** with 31 GB RAM, the OS cache keeps recently used weights, so a warm reload is often faster than a cold one. It can't hold everything at once (e.g. 9 + 12 + 6 GB).

### 8.4 Job queue

**Job record** (a SQLite table):

```
{ id, kind: 'texture' | 'token' | '3d' | 'portrait' | 'tts-batch',
  requiredMode, priority, payload, status, progress, resultUri,
  cacheKey = hash(workflow, params, seed) }
```

Results are **content-addressed**, so identical requests are never generated twice.

**Policy:**
- Interactive narrative work, such as NPC replies, has priority during live play.
- Generation jobs **accumulate** and run as a batch when any of these happens:
  - the DM presses "Generate now" or "Intermission";
  - the session is in **prep mode**;
  - the server has been idle for more than X minutes.
- Once a batch starts, run until the queue is empty. Preempt only **between** jobs.
- Apply hysteresis: a minimum time in each mode, to avoid thrashing.
- Stream progress to clients using ComfyUI's `/ws` events.

**UX:** during play, texture and 3D requests show "queued for next break". Map generation still works immediately with existing textures, because procedural maps don't need the GPU.

---

## What I could not verify

- **Roll20:** I couldn't read the help-center dice reference (403), so the Roll20 column in §3.1 comes from search snippets and the community wiki. Current Roll20 and Owlbear prices are also unconfirmed.
- **Game rules:**
  - The PF2e multiple attack penalty.
  - The CoC fumble range (96–100 under 50) and the BRP special-success threshold.
  - The Mörk Borg DR scale and its attack/defence abilities.
  - Fate's aspect invoke (+2 or reroll).
  - PbtA thresholds, checked only via secondary sources.
  - The Gloomhaven deck counts, from an unofficial summary.
  - The Cypher target number = difficulty × 3: standard, but not shown in the extracted text.
  - Which Cypher reference document (CSRD or CRD) is current.
- **Licences:** I found no fan or open licence for Gloomhaven or Call of Cthulhu, and didn't check Chaosium's fan-use policy.
- **Unreachable pages:** the RogueBasin cave parameters (page timed out), Amit Patel's polygon-map page (unreachable) and the Dota PRD formula (402).
- **Hardware figures:** all VRAM and load-time numbers marked [est.] must be measured on the target RTX 4070 Ti SUPER.
- **Product status:** Shard Tabletop's development pace and Alchemy's tactical-map support were inferred from their marketing pages.
