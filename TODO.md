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
- [ ] Let the storyteller draft a trigger from a sentence ("when they open the box, the dead wake up")

## 4. Art

- [x] All three sample campaigns and the template, every picture looked at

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
- [x] Tests talk to a stand-in for Parley, so they never need the real one
- [x] Only Breeze voices, the narrator's too, with effects for rats, giants, ghosts and radios; every line equally loud
- [x] Everybody speaks in lines of their own, also when Parley makes up the answer
- [x] On GitHub, with changes made on branches

## Parked

- 3D character meshes. An NPC's mesh can be queued from its portrait, but that has never been run for real. Nothing in play depends on it.
