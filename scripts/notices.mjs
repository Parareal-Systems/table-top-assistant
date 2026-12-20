// Writes THIRD_PARTY_NOTICES.md: what the app and its images are made of, with the licence texts that have to come along.
// Run after `npm ci`, and again when a dependency changes: npm run notices
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n").trim();
const lock = JSON.parse(read("package-lock.json"));
const version = (name) => lock.packages[`node_modules/${name}`].version;
const fence = (text) => "```text\n" + text + "\n```\n";

const packages = Object.entries(lock.packages)
  .filter(([path, p]) => path.startsWith("node_modules/") && !p.dev && !p.link && !p.optional)
  .map(([path, p]) => ({ path, name: path.replace("node_modules/", ""), version: p.version, license: p.license }));

const texts = packages.filter((p) => !p.license.startsWith("Apache")).map((p) => {
  const file = readdirSync(p.path).find((f) => /^licen[sc]e/i.test(f));
  if (!file) throw new Error(`${p.name} has no licence file`);
  return `### ${p.name}\n\n${fence(read(`${p.path}/${file}`))}`;
});

const srd = read("packages/engine/src/packs/srd5.ts").match(/attribution: ("(?:[^"\\]|\\.)*")/);
if (!srd) throw new Error("The SRD's attribution is not in srd5.ts any more");
const apache = "node_modules/sharp/LICENSE";
if (!existsSync(apache)) throw new Error("Run npm ci first");

writeFileSync("THIRD_PARTY_NOTICES.md", `# Third-party notices

Table Top Assistant's own code is under the [MIT License](LICENSE). It comes with the work of others, under their
own licences. Made by \`npm run notices\`; don't edit it by hand.

## Game rules

The rule set "5E-compatible (SRD 5.2.1) Lite" is adapted: shortened, in our own words, with chest tables of our own.

> ${JSON.parse(srd[1])}

The other rule sets are original.

## Pictures

The pictures in the campaigns were painted by an AI model, for the most part Krea 2 Turbo, the app's own choice. The
MIT License doesn't cover them: the [Krea 2 Community License](https://huggingface.co/krea/Krea-2-Turbo) sets terms for pictures made with it,
among them a limit on the yearly revenue of whoever uses them commercially.

## Software

| Package | Version | Licence |
|---|---|---|
${packages.map((p) => `| [${p.name}](https://www.npmjs.com/package/${p.name}) | ${p.version} | ${p.license} |`).join("\n")}

The Docker images also have what sharp needs to read pictures: \`@img/sharp-*\` ${version("@img/sharp-linux-x64")} (Apache-2.0) and
\`@img/sharp-libvips-*\` ${version("@img/sharp-libvips-linux-x64")}, which holds libvips and the libraries it uses. Several of those are under the
LGPL-3.0-or-later, among them libvips itself, glib, pango, librsvg and libheif. They are separate files, loaded when the
app runs, so you can put your own build in their place. The package's README in the image lists every one with its
licence, and the source is at [sharp-libvips](https://github.com/lovell/sharp-libvips). The licence texts are at
[gnu.org: LGPL](https://www.gnu.org/licenses/lgpl-3.0.txt), [GPL](https://www.gnu.org/licenses/gpl-3.0.txt). The images start from Alpine Linux, whose packages (Node.js,
tini and what they need) have [licences of their own](https://pkgs.alpinelinux.org/packages).

## Licence texts

${texts.join("\n")}
### ${packages.filter((p) => p.license.startsWith("Apache")).map((p) => p.name).join(", ")}, @img/sharp-*

${fence(read(apache))}`);
