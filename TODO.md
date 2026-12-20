# TODO

What's asked for, what's done and what's next. Order within a section is the order of work.
`[x]` works and is tested, `[~]` started, `[ ]` not started.

## 1. Campaign bundles (template, build, pack, save)

- [x] One-file bundles: `content/bundles/<key>.campaign` (a zip: `campaign.json` + `art/`)
- [x] The bundles decide what there is to play and to build on. Nothing is built into the app, the samples are bundles too
- [x] Bundles of your own are listed under Worlds, and open as one
- [x] `content/template/` to copy, with a small playable campaign in it, and `npm run campaign:new -- <name>`
- [x] `npm run campaign:build`: check the folder, use your own pictures, then finished art, then other bundles', then paint what's missing, then pack
- [x] `npm run campaign:unpack`: turn a bundle back into files
- [x] Player cards in `players/`: simple cards, or a party file exported from the app
- [x] Save: a `<key>.<date>-<name>.save.json` next to the bundle; resume brings back world, party, maps, story and table
- [x] Start page: add a bundle, list saves, resume
- [x] Save button at the table (DM, or whoever leads when there is no DM)
- [x] Tests: build, pack, load, play, save mid-fight, resume
- [x] The workshop as a web page without a server, on GitHub Pages
- [x] Public repository; a push to `main` puts out the page and both Docker images (ghcr.io)
- [x] Docker: a small image to play and one to make campaigns, with Parley and ComfyUI by address

## 2. Making your character

- [x] The story waits: everyone picks or builds a hero first, then the table says "Begin"
- [x] Change a ready-made hero before starting: name, looks, background, scores, skills, choices
- [x] Repaint the picture from those changes, keep the earlier ones and choose between them
- [x] The forge stays lit while everybody is getting ready, and the voices return at "Begin"
- [x] Somebody who joins late gets the same screen, and their hero walks in when they're ready
- [x] Guided level-up with recommendations

## 3. Campaign builder for DMs (in the spirit of StarCraft's map editor)

- [x] Map generator and painter (terrain, doors, chests, traps, lights)
- [x] Locations: named areas drawn on the map, for triggers and scenes to refer to
- [x] Placing: creatures and people on the map, hostile or friendly, grouped, hidden, keeping watch
- [x] Triggers: 10 conditions and 18 actions, once or every time, with recipes, plain sentences and on/off switches
- [x] Trigger list for the DM at the table: set one off, switch it, start over; the log says what fired
- [x] Countdowns everybody can see, if the DM wants that
- [x] NPC creator: need, topics, shop and recruiting as forms, then "Send to Parley"
- [x] Creature and item editor (copy an existing one, change it, queue its picture or use your own)
- [x] Ready-made heroes, and loading player cards
- [x] "Try & pack": the same checks the build does, a throwaway game as DM or player, a cover, and the bundle
- [x] A map generator for roads through the woods
- [x] Hexagon grids, which new maps have unless you pick squares; every map can be switched
- [x] Triggers, locations and placed units in the template and in bundles
- [x] Three working triggers in each shipped campaign, to open and learn from
- [x] Undo and redo in the map editor, also after saving or regenerating
- [x] "Bring in": people, maps, creatures, scenes, triggers and lore from another world or a bundle, with what they need
- [x] Connect Parley and ComfyUI in the app, each without the other: voices show only with Parley, painting only with ComfyUI. Also at the table, for trying out
- [x] Let the storyteller draft a trigger from a sentence ("when they open the box, the dead wake up")
- [x] "Bring in" and "Save to a file" on every tab, for everything a world is made of, from worlds, bundles and files
- [x] Connect an Ollama for dialog and drafts without voices
- [x] "Rewrite" on the writing fields, with Parley: shorter, plainer, more vivid, or in your own words. Nothing changes until you take it

Left for later:

- [ ] A drafted trigger should say what it had to guess. Ask for a door that isn't on the map and it picks one that is
- [ ] Rewrites bend a fact now and then (a 12B model). Mark what changed, next to the old text
- [ ] "Rewrite" is missing on a world's tagline, quest summaries, map notes, a need's task and the hint before a roll
- [ ] Try Ollama from the page on GitHub, with `OLLAMA_ORIGINS` set
- [ ] A campaign build only unloads an Ollama it knows from the settings, or from an app that keeps its worlds in the same folder. One picked in the app in Docker is only mentioned

## 4. Art

- [x] All three sample campaigns and the template, every picture looked at
- [ ] The Last Shelter: Mara has no slate in her hands, the feral stalker has patches like cloth, the root tendril stands like a person

## 5. Play-through checks (in the browser)

- [x] The Drowned Bell: hero pick, map, dialogue, finding out the need, recruiting, shop, fights, level-up, save and resume
- [x] Workshop: a campaign from nothing, tried out and packed
- [x] Reactions, party export
- [x] The Silent Relay and The Lantern Road: start, talking, first fights (the tests play both to the end)
- [x] "With friends": two players, one joining late
- [x] The Candle Ferry from hero pick to ending, with real Parley voices and the real art

## 6. Housekeeping

- [x] `npm run dev`
- [x] README, example config
- [x] Rule set validator checks callings, creatures, powers and turns
- [x] Deleting a world or a person removes them from Parley too, also if Parley was asleep at the time
- [x] Nothing about new pictures at the table without a ComfyUI
- [x] ComfyUI and Parley take turns on the GPU only on the same machine; on two they don't wait for each other, also for the storyteller and the voices apart
- [x] A picture that ComfyUI doesn't finish is taken off it, and its job says when other work there slows it down
- [ ] Two programs painting at once on one ComfyUI (a campaign built beside the app) still push each other's models out. Let them take turns
- [ ] A world's textures in one job, so the models load once instead of once a texture
- [x] "new pictures at the table need a ComfyUI" passes when a real ComfyUI answers at 127.0.0.1:8188
- [x] The full test run no longer fails at random: the test player waits for a slow server, and blames an error on the action it belongs to
- [ ] A tab that was open during an update goes on with the old version until it's reloaded. It should notice and offer to reload
- [x] Tests talk to a stand-in for Parley, so they never need the real one
- [x] Only Breeze voices, the narrator's too, with effects for rats, giants, ghosts and radios; every line equally loud
- [x] Everybody speaks in lines of their own, also when Parley makes up the answer
- [x] On GitHub, with changes made on branches
- [x] A licence for the code (MIT), and a file with the notices of what we use from others: `npm run notices` after a dependency changes

## 7. The workshop on GitHub Pages

- [x] A link to the sample bundles beside "Bundles", since a first visit starts with nothing
- [x] "Play" asks where: in the browser, or on a Table Top Assistant of your own, which gets the world handed over
- [x] A link to the project on GitHub in the header
- [x] Links between playing and building: **Build** and **Play** on the two start pages, and from a table back to its world
- [ ] Add a sample with one click, instead of downloading it from GitHub and adding the file
- [x] Voices there, through a Parley that names the page in `PARLEY_ALLOWED_ORIGINS`
- [x] Trying a world out there works again (it called `setImmediate`, which browsers don't have), and a test finds such gaps
- [ ] Rewrite and drafted triggers there. They ask Parley's language model directly, which lets no page in; see the storyteller in 10
- [ ] Paint with a real ComfyUI through the new Connections dialog. So far it was only tried with a stand-in

## 8. What other DM tools do better

Compared with D&D Beyond, Kobold Plus Fight Club, Owlbear Rodeo, Roll20, Foundry, Obsidian, Inkarnate, donjon and
others. Details, sources and licences: [docs/research/dm-tools.md](docs/research/dm-tools.md). In order of worth:

- [ ] Creatures from the D&D rules that are free to use (SRD 5.2.1, CC-BY), with search and filters. Start with the 158 simple ones up to challenge 5; take XP from the rules' own text
- [ ] How hard is this fight? The rules' XP budget for 5E, and the share of the party's health it should cost for every rule set
- [ ] Play-test the Hollow Marshal and the Hush alone: by arithmetic both may be too hard for one hero
- [ ] Your own picture as a map, with the grid lined up on it. Players must only be sent the parts they've seen
- [ ] Universal VTT files (Dungeondraft, Dungeon Alchemist, Inkarnate): import, then export. Needs walls between cells first
- [ ] Background sound for maps and scenes, and as a trigger action. Your own files, plus a few public domain ones
- [ ] Lore and people as a folder of Markdown notes, out and back in (Obsidian, Notion), and a recap of each session
- [ ] "Roll me something": names, traps, town events, secrets, from the Lazy GM's Resource Document (CC-BY)
- [ ] At the table: "hurt" or "nearly down" instead of a monster's exact health, conditions that run out, secret parts in lore, "show this picture to everybody"
- [ ] Import donjon dungeons

Never ship: Tabletop Audio's recordings, 5etools data, the 2014 encounter table, donjon's code, maps made in Inkarnate.
No import from D&D Beyond: its terms don't allow it.

## 9. Other styles of play

What several games need, in order of work:

- [ ] Fix percentile rolls: scenes never pass on the hero's skill, so everyone rolls against 50 (percentile horror, grim investigation)
- [ ] Checks, attacks and saves roll whatever dice the rule set names; today saves always use a d20 and an unknown attack is read as 2d6 (all)
- [ ] Skills with a number of their own, not only trained or untrained (cyberpunk, percentile horror, Blades, vampires)
- [ ] A licence notice for every rule set, in the repository, on the credits page and in copies and bundles (before the first game)
- [ ] Scenes with more than pass or fail: great, clean, at a price, disaster, each with its own text and effects (all)
- [ ] Spend something on a roll, before or after it: push, reroll, luck, help from a friend (all)
- [ ] Tracks that fill up and hurt when full, one for each hero: stress, sanity, strain. Shared ones (morale, threat) are there, in a survival game (Blades, percentile horror, cyberpunk, vampires)
- [ ] A clue the story needs never hangs on one roll, and the players get a list of what they've found (percentile horror, vampires, grim investigation)
- [ ] Opposed rolls, with dodging and parrying (percentile horror, grim investigation, cyberpunk)
- [ ] Progress clocks with 4, 6 or 8 segments, seen by everybody, that triggers can fill; a survival game's tracks do this, other rules have none yet (Blades, Daggerheart style, and good for every campaign)
- [ ] Dice pools the size of your skill: read the highest or count successes, with marked dice (Blades, vampires)
- [ ] Points shared by the whole table, or held by the DM (Daggerheart style, grim investigation)
- [ ] A sheet for the crew or the patron (Blades, grim investigation)
- [ ] Actions that cost two or three, and a penalty for attacking again and again (Pathfinder)
- [ ] Fights without a fixed turn order (Blades, Daggerheart style)

Games worth adding, in this order:

- [ ] Cyberpunk on the Cities Without Number rules (free for any use): the closest to what already works
- [ ] Percentile horror on Basic Roleplaying, the open rules behind Call of Cthulhu (ORC licence), with our own setting
- [ ] Blades in the Dark rules for heists (CC-BY), with a city of our own
- [ ] Pathfinder 2e from the Remaster books (ORC licence), without Paizo's names
- [ ] Grim investigation for a powerful patron, on the percentile rules, own names
- [ ] Gothic vampires with hunger dice, own names and wording
- [ ] Heroic fantasy in the manner of Daggerheart (two dice, and it matters which is higher), own names and wording
- [ ] Scenarios played with cards instead of dice, our own design; needs hands and decks first

Left out on purpose:

- Catan, Ticket to Ride, Codenames, Wingspan: no game master, characters or story map, so a different app
- The books, names and settings of Call of Cthulhu, Vampire, Cyberpunk RED, Imperium Maledictum and Gloomhaven: not free to publish
- Daggerheart's own rules text: its licence only allows virtual tabletops on the publisher's list

## 10. Speaking to the table

- [ ] Dictate a fight: say "service pistol attack ash reaver 1", Parley's speech-to-text writes it down, its storyteller turns it into the move (who acts, with what, at whom), and the table shows it to confirm before the dice roll. Also for moves, powers and items, by the DM and by players
- [ ] The storyteller through Parley's own API, not the language model's address: a Parley behind a proxy (on a Mac, say) only lets its voices through, at /voice

## Parked

- 3D character meshes. An NPC's mesh can be queued from its portrait, but that has never been run for real. Nothing in play depends on it.
