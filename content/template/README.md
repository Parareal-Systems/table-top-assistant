# Your campaign

This folder is a whole, small, playable campaign. Change it bit by bit until
it's yours.

```sh
npm run campaign:new -- my-campaign      # copies this folder to content/campaigns/my-campaign
npm run campaign:check -- my-campaign    # finds mistakes, lists the places on your maps
npm run campaign:build -- my-campaign    # gathers and paints the pictures, then packs
```

The build writes one file, `content/bundles/my-campaign.campaign`. It shows up on
the start page by itself. To play it on another machine, send them that file:
they add it with **Add a campaign**.

In Docker the same commands are `docker compose run --rm create campaign new
my-campaign`, `... campaign check my-campaign` and `... campaign build my-campaign`.

You can also start from one of the samples instead of this one. They're the same
kind of folder, in `content/samples/`: build them, or copy one to
`content/campaigns/` and give it a `"key"` of its own in `campaign.jsonc`.

## What's in here

| File | What it is |
| --- | --- |
| `campaign.jsonc` | Title, tone, whose rules, what the cover shows |
| `rules.jsonc` | New or changed items, creatures, loot and house rules (optional) |
| `maps.jsonc` | The maps, each grown from a seed, on hexagons or squares, with locations and creatures placed on them |
| `people/` | The NPCs: one file each, with topics, shops and who can be recruited |
| `players/` | Player cards, or a party file saved from the app |
| `lore.jsonc` | What people know, and what's secret |
| `story.jsonc` | The scenes and how they link up |
| `triggers.jsonc` | "When this is true, do that": ambushes, countdowns, secret doors, rewards (optional) |
| `art/` | Your own pictures (optional) |

Any list can be one file or a folder: `people.jsonc` with a list in it works as
well as `people/`, and so do `lore/`, `maps/`, `creatures/` and `items/`.

## Voices

People speak with Parley's Breeze voices. Give somebody one with
`"voice": "breeze: Warm_Low"`, or leave it out and one is picked from `casting`
(woman or man, and age). The voices to choose from are in the app, on the page of
any NPC. If a friend's Parley doesn't have the voice, it finds another that suits.

`"fx"` changes the voice: `tiny`, `smaller`, `bigger`, `bigger+deeper`, `elder`,
`radio`, `robot`, `alien`, `chorus`, `hall`, `cave`. Join two with a `+`. Leave it
out and it follows from what they are: a rat is tiny, a dwarf is bigger, a ghost
is doubled, and somebody over seventy sounds it. `"fx": "none"` turns that off.
`giant` is best with a woman's voice; for a man, `bigger+deeper` stays clear.

## Survival games

With `"rules": "survival-d6"` the party has a camp with people, supplies and things
to build. To say how yours stands, put a `survival` part in `rules.jsonc`. It takes
the place of the one in the base rules, so write all of it:

```jsonc
"survival": {
  "camp": "Haven", "people": 21,
  "supplies": [
    // "daily" is what the camp uses: a formula over people and what's built (1 or 0).
    // Below zero it's made. "each" is what a traveller uses a day, from their own pack.
    { "key": "food", "name": "Food", "icon": "🥫", "start": 63, "each": 1,
      "daily": "ceil(people / 7) - 2 * built_growbeds",
      "short": { "condition": "hungry", "text": "The pots stay empty.", "change": { "morale": -1 } } },
    { "key": "materials", "name": "Materials", "icon": "🔩", "start": 4 },
  ],
  "tracks": [
    // "good": high is good, and 0 is the bad end. Without it the bad end is the top.
    { "key": "morale", "name": "Morale", "start": 6, "max": 10, "good": true,
      "end": { "text": "Two bunks are empty in the morning.", "change": { "people": -2 }, "to": 3 } },
    { "key": "threat", "name": "Threat", "start": 0, "max": 3, "resets": "map" },
  ],
  "builds": [{ "key": "growbeds", "name": "Grow beds", "summary": "2 food a day less.", "cost": { "materials": 3 } }],
  "recipes": [{ "key": "ration", "item": "ration", "cost": { "food": 1 } }],   // "needs": a build
  "carry": { "slots": "5 + packRoom", "over": "overloaded" },
  "nights": { "safe": "1d3" },
}
```

`weather` and what a night in the open does are in there too: the Survival section
of the Rules tab shows everything, and **Save to a file…** writes it down for you.

- **Items** can have `"bulk": 2` (how much room they take, 1 if left out) and
  `"supply": { "food": 1 }` (what they're worth in the stores or on the road).
- **Conditions** can have `"mods": { "check": -1, "skills": { "athletics": -1 }, "speed": -2 }`,
  `"harm": { "every": "day", "damage": "1", "skill": "medicine", "dc": 6 }` (or
  `"journey"`), and `"rest": true` when a safe night ends them.
- **Scenes and checks** can take days, and give or take supplies: see the top of
  `story.jsonc`.
- **Triggers** can wait for a supply, a track or a day, and change them.

Any other rules can have a `survival` part as well, as long as they have the
conditions it names.

## Where pictures come from

For every person, player, creature and kind of ground, the build takes the first
of these that exists:

1. **Yours**: `"picture": "art/some-file.png"` or `"picture": "https://..."` on the
   entry, or a file in `art/` named after its key.
2. **Finished art** in `art/finished/`: pictures that are ready to use as they are.
   The samples keep theirs there, and unpacking a bundle puts them there.
3. **Another bundle's**, when one in `content/bundles/` has a picture with that key
   (a `skeleton`, say), or when you ask for one with
   `"picture": "native:drowned-bell/tamsin"`.
4. **Painted** by ComfyUI from `looks` or `appearance`.

Painting borrows the graphics card from the voices and gives it back afterwards.
(From Docker it can't: free the card yourself if Parley is on the same one.)
Starting takes a few minutes, then each picture takes well under a minute.
Painted pictures are kept in `.build/`, so the next build only paints what you
changed.

| Option | What it does |
| --- | --- |
| `--no-paint` | Pack now and leave out anything that would need painting |
| `--placeholders` | Simple stand-ins instead of paintings, to try things out fast |
| `--redo oda,bog-candle` | Paint these again (`--redo all` for everything) |

## Saving

While you play, **Save** writes `my-campaign.<date>-<name>.save.json` next to the
bundle. Keep the two together: the start page lists a campaign's saves under it,
and **Resume** puts the story, the party, the maps and the table back as they were.
Saves go on working after you rebuild the campaign. The saved story stays as it
was, and new pictures are used.
