# Table Top Assistant

A tabletop for a group of friends, run from one of your own machines. It makes
maps, keeps the rules, rolls the dice, plays the monsters, gives every NPC a
face and a voice, and lets a DM build whole campaigns. Play it alone, with
friends around one screen, or each on their own device.

It's for private play, not for sale. The rule sets that ship with it are a
5E-compatible one (from the SRD 5.2.1, CC-BY-4.0), a grim far-future one, a
survival one and a 2d6 story game. The last three are original, and use no
publisher's setting.

## Make a campaign without installing anything

**[Open the workshop in your browser](https://parareal-systems.github.io/table-top-assistant/)**

That page is the whole workshop: maps, people, quests, triggers, rules, trying it
out, and packing it into a bundle. There's no server behind it. What you make is
kept by your browser and goes nowhere else, so download a bundle of what you want
to keep. It starts empty: download one of the [campaigns here](content/bundles) and **Add a
bundle** to see how it's done, or start from nothing.

Nobody can join you there. For a game with friends, start `play` below. **Play** in
a world then asks where: here in the browser, or on your own server. That opens in a
new tab, takes the world along, and asks you before it adds anything.

It can use a Parley and a ComfyUI of your own, on your machine or your network
(**Connect voices or pictures**, at the top). Your browser calls them directly, and
nothing goes through GitHub. Each has to let the page in first:

| | Address, for example | What to add |
| --- | --- | --- |
| Parley, for the voices | `http://127.0.0.1:8770` | `PARLEY_ALLOWED_ORIGINS=https://parareal-systems.github.io` in its `.env` |
| Ollama, for dialog without voices | `http://127.0.0.1:11434` | `OLLAMA_ORIGINS=https://parareal-systems.github.io` in its environment |
| ComfyUI, for the pictures | `http://127.0.0.1:8188` | `--enable-cors-header https://parareal-systems.github.io` to its command |

That's the address the page ends up at; for a copy of your own, the dialog shows
the line with yours. Start each again after that. Use Chrome or Edge: they ask once
whether the page may reach your network, other browsers may just refuse. Give
machines by number (`http://192.168.1.20:8188`), because browsers don't let a secure
page call other names without encryption. Parley's language model lets no page in,
so people answer in their own words there, but **Rewrite** and the drafts need
Ollama or the app itself.

## Start it

```sh
npm install
npm run build
npm start          # http://localhost:8800, and the addresses for your network
```

Node 24 or newer. Everything works without a graphics card or any other
service: NPCs then answer from their written lines, and new pictures are simple
stand-ins.

For voices, conversation and painted art it uses other projects:

- **Parley** plays the NPCs: each one becomes a Parley character with its own
  voice, manner and knowledge. Only its Breeze voices are used, so switch them
  on there (`PARLEY_BREEZE=on`); without them people write and don't speak.
  Effects make a rat sound tiny and a giant huge. A voice that's somebody's own
  recording is only used when a DM picks it.
- **Ollama** is enough if you don't want voices. Connect it in the app, pick a
  model, and people answer in their own words, in writing; the drafts and
  **Rewrite** work too. With a Parley that has a model loaded, Parley answers.
- **The game asset engine** (ComfyUI in Docker) paints textures, people and
  creatures, and can build 3D meshes.

On one machine both want the whole graphics card, so they take turns. **Table
mode** has the voices, **the forge** has the painter. The app switches between
them by itself (it unloads the language model, Parley's or Ollama's, rests the voices,
starts the container, and puts it all back), and shows the world's lore and tales while you
wait. On different machines they don't wait for each other: a picture is painted
as soon as it's asked for, and the table goes on talking meanwhile. The
storyteller and the voices are asked apart, so only the one on ComfyUI's machine
rests. An address that can't be looked up counts as the same machine.

While something is painted, its job says when ComfyUI is also busy with work
that isn't the app's, which makes it slower. A picture that goes on for half an
hour, or waits behind other work for an hour and a half, is taken off ComfyUI
instead of being left there.

**Connections**, at the top right of every page, shows what's there and takes
another address for any of them; the host can do it at the table too, so also while
trying a campaign out. None needs another. Without Parley nobody is heard, but
you can still pick voices for a campaign you pack. Without Parley and Ollama
there's no storyteller in the workshop, and without ComfyUI nothing about
painting. Another Parley can be connected while the forge is lit: the old one gets
back what it lent first. Only another ComfyUI waits until the picture being
painted is done. If the storyteller won't load again after painting, the table
comes back anyway and says so.

The storyteller is whatever language model Parley has loaded, or else the one you
picked in Ollama. The app never swaps Parley's by itself. When none is loaded, or the one Parley was set to didn't load, the button
at the top says **Pick a model** and Connections lists what Parley has. **Load** puts
one in use, or changes it at any other time, for everybody on that Parley. Models
that run at a company are in the list too, and are only used when you pick them.

Copy `tta.config.example.json` to `tta.config.local.json` and change what's
different on your machine. `voiceStop` and `voiceStart` are only needed when
Parley's voice service refuses to lend out the GPU, as it does in Kubernetes.

### In Docker

There are two small images, 45 MB each to download, at
`ghcr.io/parareal-systems/table-top-assistant`:

| Image | What it's for | What it mounts | What it talks to |
| --- | --- | --- | --- |
| `play` | The games | A folder of bundles, `content/bundles` at first | Parley for the voices, ComfyUI to repaint heroes |
| `create` | Making campaigns, in the browser or as files | `./content` | ComfyUI for the pictures, Parley to hear the voices |

```sh
docker compose up -d play        # http://localhost:8800
docker compose up -d create      # http://localhost:8801
docker compose logs play         # shows the host key it asks for
docker compose pull              # fetches newer images; --build makes them from these files
```

Without these files, with your bundles in a folder called `bundles`:

```sh
docker run -d --name tta -p 8800:8800 -v ./bundles:/bundles -v tta:/data \
  -e TTA_PARLEY_URL=http://192.168.1.20:8781 ghcr.io/parareal-systems/table-top-assistant:play
```

Set these on the command line or in a file called `.env`:

| Setting | For | What it is |
| --- | --- | --- |
| `TTA_PARLEY_URL` | both | Where Parley is. With `PARLEY_LAN=on` that's port 8781 of its machine's network address, such as `http://192.168.1.20:8781`. Its voices and language model are found from that; `TTA_PARLEY_VOICE_URL` and `TTA_PARLEY_LLM_URL` say otherwise. A Parley behind a proxy (on a Mac, say) has its voices at `/voice` of its address, and they're found there by themselves. Its language model isn't let through, so give `TTA_PARLEY_LLM_URL` for the storyteller |
| `TTA_COMFY_URL` | both | Where ComfyUI is, such as `http://192.168.1.20:8188`. It needs the Krea 2 Turbo models, or name a workflow of your own with `TTA_COMFY_WORKFLOW` |
| `TTA_OLLAMA_URL`, `TTA_OLLAMA_MODEL` | both | Where Ollama is, such as `http://192.168.1.20:11434`, and which of its models to use, for dialog without voices. Both can be picked in the app as well |
| `TTA_BUNDLES` | `play` | Another folder of bundles. Saves are written there too |
| `TTA_HOST_KEY` | both | A host key of your own, instead of a made-up one |
| `TTA_HOST_IP` | both | This machine's address on your network, such as `192.168.1.20`. A container can't see it, so it tells the app that a ComfyUI or Parley given by that address is on the same machine as one given as `host.docker.internal`. Only needed when you mix the two |
| `TTA_PLAY_PORT`, `TTA_CREATE_PORT` | both | Other ports |
| `TTA_CREATE_URL`, `TTA_PLAY_URL` | `play`, `create` | Where **Build** and **Play**, at the top of the start page, lead: each to the other one. Only needed if that isn't at its port of the same machine. If the other one isn't running, **Build** opens the workshop on GitHub Pages |

Both work without any of these services: people then write instead of speak, and you
bring your own pictures. You can also connect them later, in the app.

**On Linux, with Parley or ComfyUI on the same machine**, add the second file. It
puts the app on the machine's own network. Without it, the container can't reach
what listens on 127.0.0.1, and Parley's network policy turns it away from the
`PARLEY_LAN=on` address too:

```sh
docker compose -f compose.yaml -f compose.host.yaml up -d play
```

`COMPOSE_FILE=compose.yaml:compose.host.yaml` in `.env` does that for every command.
The machine's firewall then applies to the app as well: open port 8800 in it for
friends on your network.

**One graphics card for both?** Connect both, and they take turns here too: Parley's
language model is unloaded while something is painted, and ComfyUI's models after.
Give both by the same kind of address, or set `TTA_HOST_IP`, so the app can tell
they're on one machine. On two machines nothing takes turns.
Its voices are only lent from its own machine, so add the second file above if
the card is too small for them and a painter at once.

## Play

The start page lists the bundles in `content/bundles`. Six come along:

| Campaign | Rules | Party |
| --- | --- | --- |
| The Drowned Bell | 5E-compatible | Four heroes, and somebody at the inn who needs a favour |
| The Silent Relay | Grim future | Troopers in a listening post that has stopped answering |
| The Lantern Road | 2d6 story game | Travellers on a road where the lanterns are going out |
| The Candle Ferry | 5E-compatible | One short evening in the marsh. It's also the template for your own |
| The Winter Toll | 5E-compatible | Three heroes at a snowed-in mountain bridge, whose keeper takes names for a toll. About two hours |
| The Last Shelter | Survival | Four survivors of a failing colony moon, with a camp to keep alive. The first act, for 2 to 4 sessions |

Put other bundles in that folder, or take these out, and that's what there is to
play and to build on. The images bring none: they play what's in the folder you
mount.

**Play alone** starts right away. **With friends** gives you a code: they open the
address on their own device and type it in.

Before the story starts, everybody picks a hero or makes one, changes what they
like, and can have the picture repainted to match. People who come late get the
same, and walk in when they're ready.

On your turn the table shows your card, what you can do, and what you have
left. What you can't do is greyed out, and says why. Hover over anything to
find out what it is. Levelling up explains every choice and recommends one.

Maps have hexagons, and one step is one hexagon in any of the six directions. A
world's rules decide what new maps get (Rules, Grid), and every map can be
switched to squares and back in the Maps tab.

### Keeping a camp alive

In a survival game the party has a home to come back to, with people in it. The
strip above the story and the **Camp** tab show the day, what's in store, how long
it lasts, and tracks such as morale and threat. At home you put what you found into
the stores, take what you need for the road, make things, and build what makes the
next day easier. **Sleep until morning** ends the day, and the camp eats.

On the road everybody eats and drinks from their own pack, and a pack only holds so
much. The weather can turn, and a night in the open gives nothing back. Whoever goes
without gets hungry, worn out or ill, and feels it in their rolls until somebody
sees to it. Hunger and weather never take the last wound by themselves.

**The party file** (Party tab) holds every player with their level, skills and
inventory as one JSON. Load it into another game, or use it as player cards in
a campaign of your own. The app also keeps one per world in `data/parties/`.

**Save** writes the whole game next to its campaign:
`content/bundles/<campaign>.<date>-<name>.save.json`. Resume it from the start page.

## Build a campaign

Two ways, and you can go from one to the other at any time.

### In the app

Make a world on the start page, from nothing or on top of a bundle (**Build on
this**). Bundles in `content/bundles` other than the first four above are
listed under Worlds by themselves: click one to work on it. When its file
changes later, the start page offers to start again from it. Work through the tabs:

- **Maps**: generate one from a seed or start blank, on hexagons or squares, then paint. Draw
  *locations* where something should happen, and place creatures and people.
  Creatures can keep watch, belong to a group, or fight for the party.
- **NPCs**: write one, roll one, or have the storyteller draft one. Give them
  things to talk about, a shop, or a need that makes them join the party once
  it's met. **Send to Parley** makes them a character with a voice.
- **Heroes**: ready-made player cards. A party file opens under **Bring in…**.
- **Quests**: scenes and the choices between them, with fights and rolls.
- **Triggers**: "when all of this is true, do that", as in the old map editors.
  Ambushes, reinforcements, countdowns, secret doors, rewards. With Parley
  connected, say it in a sentence and the storyteller sets it up for you to check.
- **Rules**: items, creatures, loot, dice and house rules. **Survival** in there
  adds a camp with supplies to any rules: start from *Frontier Survival d6*, or press
  **Add survival to these rules**.
- **✨ Rewrite**, beside most writing fields when Parley is connected: its
  storyteller says it shorter, plainer or the way you ask, or writes it when the
  field is empty. You see it first, and take it or leave it.
- **Bring in…** and **Save to a file…**, on every tab: take single people, heroes,
  maps, scenes, triggers, lore, ground, or any part of the rules from another
  world, a bundle or a file, or write them to one. You see first what has to come
  along, such as a map's creatures or the items in somebody's shop. Its pictures
  always do. What's open on its own has **Save to a file** too. Such a `.parts` file
  works in any world, here or at a friend's. Bundles open the same way, and so do
  the exports of older versions: maps, quests, lore, rules, party files and worlds.
  What's full of numbers (creatures, items, callings, heroes) only fits worlds with
  the same kind of rules, unless you take all the rules along.
- **Try & pack**: finds mistakes, plays a throwaway copy, and packs it all into
  one file.

### As files

```sh
npm run campaign:new -- my-campaign      # copies content/template to content/campaigns/my-campaign
npm run campaign:check -- my-campaign    # finds mistakes
npm run campaign:build -- my-campaign    # gathers and paints the pictures, then packs
npm run campaign:unpack -- some-bundle   # turns a bundle back into files
```

[content/template/README.md](content/template/README.md) explains the files. The
build uses your own pictures first, then those of other bundles, and paints
whatever is left. In Docker, put `docker compose run --rm create` in front and
leave out npm: `docker compose run --rm create campaign build my-campaign`.

Either way you get `content/bundles/my-campaign.campaign`. It shows up on the start
page, and friends can add it to theirs.

## At the table as the DM

The DM tab has narration, the scene, the map and fog, and every trigger: what it
waits for, whether it has gone off, and a button to set it off now. The log says
which trigger did what. Nobody else sees any of that.

## For working on it

```sh
npm run dev          # server with restarts, web app with hot reload on :5173
npm test
npm run typecheck
npm run pages:build  # the workshop as a web page, into packages/browser/dist
```

| Where | What |
| --- | --- |
| `packages/engine` | Rules, dice, maps, characters, fights, quests, triggers. Plain TypeScript, also runs in the browser |
| `packages/server` | Tables over WebSocket, the workshop API, campaigns, Parley, the asset engine |
| `packages/web` | The app: React, with the map on a canvas |
| `packages/browser` | The workshop as a web page: the same server code, with stand-ins for files, database and sockets |
| `content/template` | The Candle Ferry, with comments in every file: a small campaign to copy |
| `content/samples` | The Drowned Bell, The Silent Relay and The Lantern Road, as files. The tests play them |
| `content/campaigns` | The Winter Toll and The Last Shelter, as files, and yours |
| `content/bundles` | What there is to play: packed campaigns, and saves (only the six that come along are in git; `.gitignore` names them) |
| `data` | Worlds, pictures and parties on this machine. Made at the first start, not in git; `TTA_DATA_DIR` puts it elsewhere |

The server decides everything: browsers only ask. The workshop trusts the
machine it runs on. From any other it wants the host key printed at startup.

A change to the code is tested on every pull request. On `main` it then goes out: the
web page with `.github/workflows/site.yml`, both images with `images.yml`. Each runs
only when something it's made of, or a campaign the tests use, has changed.

After changing a campaign, pack it again: `npm run campaign:build -- drowned-bell`.
For the template and the samples, a test makes sure that the bundles are what their
folders say. For the two in `content/campaigns` nothing does.

## Licence

The code is under the [MIT License](LICENSE). The rules from the SRD, the pictures and the software it's built with
have licences of their own: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). After changing a dependency, run
`npm run notices`.
