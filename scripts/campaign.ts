// The campaign harness: start one from the template, check it, build it.
//
//   npm run campaign:new -- my-campaign
//   npm run campaign:check -- my-campaign
//   npm run campaign:unpack -- salt-road [folder]     (a bundle back into files)
//   npm run campaign:build -- my-campaign [--no-paint | --placeholders] [--redo key,key] [--keep-forge] [--out file]

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { buildFolder, checkFolder } from "../packages/server/src/campaign/build.ts";
import { places } from "../packages/server/src/campaign/check.ts";
import { Mistake } from "../packages/server/src/campaign/folder.ts";
import { writeFolder } from "../packages/server/src/campaign/export.ts";
import { KEY, Library, openPackage, slug } from "../packages/server/src/campaign/library.ts";
import { ROOT, loadConfig } from "../packages/server/src/config.ts";

const [command, ...rest] = process.argv.slice(2);
const takes = ["--redo", "--out"];
const opt = (f: string) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : undefined; };
const name = rest.find((a, i) => !a.startsWith("--") && !takes.includes(rest[i - 1] ?? ""));
const content = resolve(ROOT, "content"), home = join(content, "campaigns");
/** In the container for making campaigns the command is just "campaign", and it brings a template of its own. */
const how = (c: string, what: string) => (process.env.TTA_CONTAINER ? `campaign ${c} ${what}` : `npm run campaign:${c} -- ${what}`);
const template = [join(content, "template"), resolve(ROOT, "template")].find((d) => existsSync(d))!;
const t0 = Date.now();
const say = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${s}`);
const quit = (why: string): never => { console.error(why); process.exit(1); };

function find(): string {
  const places = [home, join(content, "samples"), content], is = (d: string) => existsSync(join(d, "campaign.jsonc")) || existsSync(join(d, "campaign.json"));
  const all = () => `There are: ${places.flatMap((p) => (existsSync(p) ? readdirSync(p).filter((d) => is(join(p, d))) : [])).join(", ")}. Or start your own: ${how("new", "my-campaign")}`;
  if (!name) return quit(`Which one? ${all()}`);
  return [...places.map((p) => resolve(p, name)), resolve(process.env.INIT_CWD ?? process.cwd(), name)].find(is) ?? quit(`There is no campaign called ${name}. ${all()}`);
}

try {
  if (command === "new") {
    const key = slug(name ?? "");
    if (!KEY.test(key)) quit(`Give it a name: ${how("new", "my-campaign")}`);
    const dir = join(home, key);
    if (existsSync(dir)) quit(`${relative(ROOT, dir)} is there already`);
    mkdirSync(home, { recursive: true });
    cpSync(template, dir, { recursive: true, filter: (f) => !f.includes("/.build") });
    const f = join(dir, "campaign.jsonc"), was = readFileSync(f, "utf8");
    writeFileSync(f, was.replace('"key": "candle-ferry"', `"key": "${key}"`).replace('"title": "The Candle Ferry"', (t) => (name === key ? t : `"title": ${JSON.stringify(name)}`)));
    console.log(`Made ${relative(ROOT, dir)}. Open its README.md, change what you like, then:\n  ${how("build", key)}`);
  } else if (command === "check") {
    const { folder, warnings, maps } = checkFolder(find());
    const d = folder.data;
    console.log(`${d.title}: ${d.quest.nodes.length} scenes, ${d.npcs.length} people, ${d.heroes.length} player cards, ${maps.size} maps, ${folder.pictures.length} characters and creatures to picture`);
    for (const [k, m] of maps) console.log(`  map ${k} has: ${places(m).join(", ")}`);
    for (const w of warnings) console.log(`  note: ${w}`);
    console.log("It holds together.");
  } else if (command === "build") {
    const r = await buildFolder(loadConfig(), find(), {
      say, art: rest.includes("--no-paint") ? "skip" : rest.includes("--placeholders") ? "placeholders" : "paint",
      redo: opt("--redo")?.split(","), keepForge: rest.includes("--keep-forge"), out: opt("--out") ? resolve(process.env.INIT_CWD ?? process.cwd(), opt("--out")!) : undefined,
    });
    for (const w of r.warnings) say(`note: ${w}`);
    const by = (s: string) => r.pictures.filter((p) => p.source === s);
    const line = [["yours", "yours"], ["finished", "finished"], ["native", "from other campaigns"], ["painted", "painted"], ["kept", "unchanged"], ["placeholder", "placeholders"], ["missing", "missing"]].map(([k, l]) => [by(k!).length, l] as const).filter(([n]) => n).map(([n, l]) => `${n} ${l}`).join(", ");
    say(`Pictures: ${line}`);
    if (by("missing").length) say(`Without a picture: ${by("missing").map((p) => p.key).join(", ")} (they show as plain tokens)`);
    say(`Packed ${relative(ROOT, r.file)} (${(r.bytes / 2 ** 20).toFixed(1)} MB)${opt("--out") ? "" : `. "${r.title}" is on the start page now`}.`);
    process.exit(r.failed.length ? 2 : 0);
  } else if (command === "unpack") {
    const [from, to] = rest.filter((a) => !a.startsWith("--"));
    if (!from) quit(`Which one? ${how("unpack", "<file or name> [folder]")}`);
    const cwd = process.env.INIT_CWD ?? process.cwd(), file = resolve(cwd, from!);
    const c = from!.endsWith(".campaign") && existsSync(file) ? openPackage(readFileSync(file)) : new Library(loadConfig().bundlesDir).get(from!) ?? quit(`There is no bundle called ${from}`);
    const dir = to ? resolve(cwd, to) : join(home, c.key);
    const files = writeFolder(c, dir);
    console.log(`Wrote ${files.length} files to ${relative(ROOT, dir)}. Change what you like, then:\n  ${how("build", relative(home, dir).startsWith("..") ? relative(cwd, dir) : relative(home, dir))}`);
  } else quit("Use: new, check, build or unpack");
} catch (e) {
  if (e instanceof Mistake) quit(`This needs fixing first:\n${e.list.map((x) => `  - ${x}`).join("\n")}`);
  throw e;
}
