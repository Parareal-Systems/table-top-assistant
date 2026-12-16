// A table-driven NPC generator.
//
// It works with no AI at all, and it also seeds the LLM: handing a 12B model a
// role, a quirk and a want stops it writing the same person every time.

import { createRng, type Rng } from "./rng.ts";
import type { Npc } from "./types.ts";

const SYL: Record<string, { first: [string[], string[]]; last: [string[], string[]] }> = {
  common: {
    first: [["Al", "Bran", "Cal", "Dor", "El", "Fen", "Gar", "Hal", "Is", "Jor", "Ket", "Lio", "Mar", "Ned", "Os", "Per", "Quin", "Ros", "Sel", "Tam", "Ul", "Ver", "Wil", "Yor"], ["a", "an", "ric", "wen", "ia", "o", "ard", "ine", "us", "elle", "in", "eth", "ora", "mund", "ey", "is"]],
    last: [["Ash", "Black", "Bright", "Cooper", "Dun", "Fair", "Green", "Hill", "Long", "Mill", "Oak", "Stone", "Thorn", "Under", "White", "Wood"], ["wood", "field", "brook", "smith", "ford", "well", "hart", "ley", "by", "son", "worth", "ridge"]],
  },
  dwarf: {
    first: [["Bal", "Dur", "Gim", "Har", "Kil", "Mor", "Nor", "Thra", "Vond", "Bro", "Dag", "Orsik"], ["in", "ar", "ek", "rim", "dal", "gar", "da", "unn", "ra", ""]],
    last: [["Stone", "Iron", "Deep", "Coal", "Granite", "Ember", "Anvil", "Gold"], ["beard", "fist", "delver", "hammer", "mantle", "forge", "shield"]],
  },
  elf: {
    first: [["Ae", "Ca", "Eli", "Fae", "Ila", "Lae", "Mi", "Nae", "Syl", "Tha", "Va", "Yse"], ["randir", "lith", "wyn", "riel", "thas", "nor", "lia", "andra", "vyr", "ss"]],
    last: [["Moon", "Star", "Silver", "Leaf", "Dawn", "Mist", "Wind"], ["whisper", "song", "bough", "glade", "shade", "runner", "fall"]],
  },
  orc: {
    first: [["Gro", "Kra", "Mog", "Ur", "Dra", "Sha", "Gor", "Zug", "Va"], ["sh", "gak", "nar", "ka", "tor", "zha", "gul", "rak"]],
    last: [["Skull", "Tusk", "Blood", "Ash", "Bone"], ["splitter", "biter", "maw", "render", "crusher"]],
  },
  grimdark: {
    first: [["Aug", "Bel", "Cass", "Dra", "Ezr", "Gal", "Hel", "Ign", "Lysa", "Mord", "Oct", "Sev", "Tib", "Vex", "Xan"], ["ustus", "isar", "ia", "ven", "a", "ian", "ena", "atius", "ndra", "ecai", "avia", "erin", "erius", "a", "der"]],
    last: [["Kor", "Var", "Hast", "Dross", "Morr", "Sev", "Tal", "Gant", "Rho", "Vos"], ["ane", "ek", "ing", "ius", "ow", "ers", "vir", "rim", "ac", "tor"]],
  },
};

const ROLES = {
  fantasy: ["innkeeper", "blacksmith", "village elder", "travelling merchant", "temple acolyte", "hedge witch", "city guard", "ferryman", "bard", "retired adventurer", "fence", "noble's steward", "herbalist", "gravedigger", "cartographer", "huntress", "tax collector", "street urchin", "mercenary captain", "librarian"],
  grimdark: ["hab-block warden", "ration clerk", "hive-ganger", "itinerant preacher", "void-ship rating", "data-scribe", "militia sergeant", "tech-adept", "smuggler", "relic hunter", "medicae orderly", "chem-dealer", "penitent pilgrim", "gate enforcer", "salvage crew boss"],
};

const TRAITS = ["patient", "nervous", "boastful", "kind but blunt", "suspicious of strangers", "relentlessly cheerful", "weary", "curious", "proud", "superstitious", "pragmatic", "gossipy", "soft-spoken", "quick to laugh", "stubborn", "generous", "calculating", "absent-minded", "devout", "sardonic"];
const WANTS = ["to pay off an old debt", "to find a missing sibling", "to be left alone", "respect from their guild", "to leave this place for good", "to protect their family", "a rare ingredient", "revenge on a former partner", "to finish their life's work", "a quiet retirement", "to win back a lost love", "to expose a corrupt official", "fortune, fast", "to atone for something", "news from home"];
const QUIRKS = ["hums while thinking", "collects buttons", "never sits with their back to the door", "speaks of themselves in the third person when nervous", "taps the table twice before answering", "is always eating something", "quotes a proverb no one has heard of", "names their tools", "keeps a ledger of every favour", "laughs at their own jokes a beat too early", "whistles through a gap in their teeth", "constantly polishes a ring"];
const VOICES = ["slow and warm, with long pauses", "quick and clipped", "loud, with a booming laugh", "a dry whisper", "sing-song and theatrical", "gravelly and tired", "precise, every word chosen", "rambling, loses the thread", "formal and old-fashioned", "nervous, lots of 'um'"];
const LOOKS = {
  build: ["wiry", "broad-shouldered", "stooped", "tall and gaunt", "short and stout", "athletic", "heavyset", "slight"],
  hair: ["close-cropped grey hair", "a wild red mane", "a shaved head", "long black braids", "thinning sandy hair", "silver-streaked curls", "a neat white beard", "ink-black hair tied back"],
  detail: ["a burn scar along one arm", "ink-stained fingers", "a missing ear tip", "bright mismatched eyes", "a crooked nose", "rings on every finger", "a faded tattoo on the neck", "a heavy limp", "spectacles on a chain", "calloused hands"],
  dress: ["a patched leather apron", "faded travelling clothes", "fine but worn velvet", "a stained work tunic", "layered furs", "a hooded grey cloak", "a uniform a size too small", "robes embroidered with sigils"],
};
const SECRETS = ["owes money to dangerous people", "is an informant for a rival faction", "saw the crime everyone is talking about", "is not who they claim to be", "hid something valuable nearby", "is slowly falling ill and tells no one", "once betrayed a friend who is now in town", "knows a hidden way in", "is being blackmailed", "is secretly of noble birth"];

const ANCESTRY = {
  fantasy: [["human", 6], ["dwarf", 2], ["elf", 2], ["halfling", 2], ["half-orc", 1], ["gnome", 1], ["tiefling", 1], ["dragonborn", 1]] as [string, number][],
  grimdark: [["human", 10], ["abhuman", 1], ["augmented human", 2]] as [string, number][],
};

export interface NpcSeedOptions {
  seed?: string;
  flavor?: "fantasy" | "grimdark";
  role?: string;
  ancestry?: string;
  disposition?: Npc["disposition"];
}

export type NpcDraft = Omit<Npc, "id" | "worldId" | "updated" | "stats" | "knows" | "tags"> & { tags: string[] };

function name(rng: Rng, culture: keyof typeof SYL): string {
  const s = SYL[culture] ?? SYL.common!;
  const first = rng.pick(s.first[0]) + rng.pick(s.first[1]);
  const last = rng.pick(s.last[0]) + rng.pick(s.last[1]);
  return `${first} ${last}`;
}

export function generateNpc(o: NpcSeedOptions = {}): NpcDraft {
  const rng = createRng(`npc/${o.seed ?? Math.random()}`);
  const flavor = o.flavor ?? "fantasy";
  const ancestry = o.ancestry ?? rng.weighted(ANCESTRY[flavor], ([, w]) => w)[0];
  const culture: keyof typeof SYL = flavor === "grimdark" ? "grimdark" : ancestry === "dwarf" ? "dwarf" : ancestry === "elf" ? "elf" : ancestry === "half-orc" ? "orc" : "common";
  const role = o.role ?? rng.pick(ROLES[flavor]);
  const trait = rng.pick(TRAITS), trait2 = rng.pick(TRAITS.filter((t) => t !== trait));
  const quirk = rng.pick(QUIRKS);
  const want = rng.pick(WANTS);
  const n = name(rng, culture);
  return {
    name: n,
    role,
    ancestry,
    appearance: `A ${rng.pick(LOOKS.build)} ${ancestry} with ${rng.pick(LOOKS.hair)}, ${rng.pick(LOOKS.detail)}, wearing ${rng.pick(LOOKS.dress)}.`,
    personality: `${cap(trait)} and ${trait2}; ${quirk}.`,
    voiceStyle: rng.pick(VOICES),
    motivation: `Wants ${want}.`,
    secrets: `Secretly ${rng.pick(SECRETS)}.`,
    greeting: rng.pick([
      `Well now, you're not from around here. What do you need?`,
      `*looks up* Can I help you, or are you just passing through?`,
      `Mind the mud on your boots. What brings you in?`,
      `Ah, customers. Or trouble. Which is it?`,
      `You've the look of people who ask questions. Go on, then.`,
    ]),
    disposition: o.disposition ?? rng.weighted([["friendly", 4], ["neutral", 5], ["hostile", 1]] as const, ([, w]) => w)[0],
    tags: [flavor, role.split(" ").pop()!],
    voice: undefined,
  };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
