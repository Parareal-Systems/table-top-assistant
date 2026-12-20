// Who speaks with which voice. Only Parley's Breeze voices are used: they are
// the ones that sound like people. Effects make one voice into several
// characters, and into things that aren't people at all.

import type { Npc } from "@tta/engine";

interface Kind { sex: "woman" | "man"; age: number; sound: string; low?: boolean }

/** Breeze voices that are named for how they sound. Any other Breeze voice is
 *  somebody's own recording, and is only ever picked by hand. */
const CAST: Record<string, Kind> = {
  Irish_Deep: { sex: "man", age: 62, sound: "deep, Irish, in no hurry", low: true },
  Low_Storyteller: { sex: "man", age: 50, sound: "low, a storyteller", low: true },
  Lively_Adventurer: { sex: "man", age: 38, sound: "lively, quick to answer", low: true },
  Scottish_Lilting: { sex: "man", age: 27, sound: "light, Scottish", low: true },
  Warm_Low: { sex: "woman", age: 58, sound: "warm and low" },
  Warm_Friendly: { sex: "woman", age: 49, sound: "warm and friendly" },
  Wren_c: { sex: "woman", age: 37, sound: "level, quiet, dark" },
  Wren_b: { sex: "woman", age: 42, sound: "calm, rounded" },
  Belfast_Lively: { sex: "woman", age: 33, sound: "lively, Belfast" },
  Indian_Lively: { sex: "woman", age: 35, sound: "lively, Indian" },
  Quick_Wry: { sex: "woman", age: 29, sound: "quick, high and wry" },
  Wren: { sex: "woman", age: 24, sound: "young, warm and bright" },
};

export const EFFECTS: { id: string; label: string }[] = [
  { id: "tiny", label: "Tiny: a rat, a moth, a pixie" },
  { id: "smaller", label: "Smaller build: a halfling, a fox" },
  { id: "bigger", label: "Bigger build: a dwarf, a badger" },
  { id: "bigger+deeper", label: "Huge and clear: a giant man" },
  { id: "giant", label: "Giant (with a woman's voice)" },
  { id: "elder", label: "Old and shaky" },
  { id: "bigger+elder", label: "Big and old" },
  { id: "deeper", label: "Deeper" },
  { id: "higher", label: "Higher" },
  { id: "radio", label: "Over a radio" },
  { id: "robot", label: "Robot" },
  { id: "alien", label: "Alien" },
  { id: "chorus", label: "Doubled: a ghost, something uncanny" },
  { id: "hall", label: "In a large hall" },
  { id: "cave", label: "In a cave" },
  { id: "muffled", label: "Behind a door" },
];

/** The single effects; a "+" joins several. */
export const FX = ["deeper", "higher", "bigger", "smaller", "giant", "tiny", "elder", "robot", "alien", "radio", "phone", "muffled", "hall", "cave", "chorus"];

const PREFIX = "breeze: ";
export const isBreeze = (voice: string | undefined): voice is `breeze: ${string}` => !!voice?.startsWith(PREFIX);
const kind = (voice: string): Kind | undefined => CAST[voice.slice(PREFIX.length)];
/** Cast by itself, and known at other tables too; not somebody's own recording. */
export const isShared = (voice: string | undefined): boolean => isBreeze(voice) && !!kind(voice);

export interface VoiceChoice { voice: string; hint: string; builtin: boolean }
/** Every voice that other tables know too, to pick from while no Parley is connected. */
export const shared = (): VoiceChoice[] => choices(Object.keys(CAST).map((k) => PREFIX + k));
/** The Breeze voices among everything the voice service lists. */
export function choices(names: string[]): VoiceChoice[] {
  return names.filter(isBreeze).map((voice) => { const k = kind(voice); return { voice, hint: k ? `${k.sex} of about ${k.age}, ${k.sound}` : "", builtin: !!k }; });
}

const WORDS: [RegExp, string][] = [
  // "giant rat" is a rat: small things come first
  [/\b(rat|mouse|mice|moth|bee|beetle|cricket|vole|shrew|bat|sparrow|pixie|fairy|sprite|imp|homunculus)s?\b/i, "tiny"],
  [/\b(half-?giant|giant|ogre|troll|titan|cyclops|ettin|treant|golem|dragon)s?\b/i, "giant"],
  [/\b(robot|android|automaton|construct|servitor|warforged)s?\b/i, "robot"],
  [/\b(half-augmented|augmented|augmetic|cyborg)s?\b/i, "radio"],
  [/\b(ghost|spectre|specter|spirit|wraith|phantom|lich|shade)s?\b/i, "chorus"],
  [/\b(alien|xenos)\b/i, "alien"],
  [/\b(halfling|gnome|goblin|kobold|fox|hare|rabbit|otter|squirrel|hedgehog|stoat|weasel|frog)s?\b/i, "smaller"],
  [/\b(dwarf|dwarves|dwarven|orc|half-orc|ork|goliath|bugbear|gnoll|minotaur|bear|badger|boar|vat-grown)s?\b/i, "bigger"],
];

/** What an NPC's kind and age do to their voice. Nothing, for most people. */
export function effectFor(npc: Pick<Npc, "ancestry" | "role" | "casting">): string | undefined {
  const size = WORDS.find(([re]) => re.test(npc.ancestry || npc.role))?.[1];
  const old = (npc.casting?.age ?? 0) >= 70;
  return old && (!size || size === "bigger") ? [size, "elder"].filter(Boolean).join("+") : size;
}

/** Ways to tell two people with one voice apart. */
const TWIST = ["bigger", "smaller", "deeper", "higher"];

export interface Part { voice?: string; fx?: string }
/** A voice and effect that suit the NPC and that nobody else there has. */
export function castVoice(npc: Pick<Npc, "name" | "ancestry" | "role" | "casting" | "fx"> & Partial<Pick<Npc, "appearance" | "personality" | "motivation" | "secrets">>, names: string[], others: Part[], narrator?: string): Part {
  const all = names.filter(isShared), pool = all.filter((v) => v !== narrator);
  const mine = pool.length ? pool : all;
  if (!mine.length) return {};
  let h = 0;
  for (const c of npc.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const c = npc.casting, about = [npc.appearance, npc.personality, npc.motivation, npc.secrets].join(" ");
  const sex = c?.sex ?? (/\b(she|her|woman|girl)\b/i.test(about) ? "woman" : /\b(he|his|him|man|boy)\b/i.test(about) ? "man" : undefined);
  const fits = mine.filter((v) => !sex || kind(v)!.sex === sex), open = fits.length ? fits : mine;
  // without an age, the name decides, so somebody always gets the same voice
  const order = c ? [...open].sort((a, b) => Math.abs(kind(a)!.age - c.age) - Math.abs(kind(b)!.age - c.age)) : [...open.slice(h % open.length), ...open.slice(0, h % open.length)];
  // on a voice that's low already, "giant" swallows the words
  const sound = (v: string) => { const fx = npc.fx || effectFor(npc); return fx === "giant" && !npc.fx && kind(v)!.low ? "bigger+deeper" : fx; };
  const has = (v: string, fx?: string) => others.some((o) => o.voice === v && (fx === undefined || o.fx === fx));
  const voice = order.find((v) => !has(v)) ?? order.find((v) => !has(v, sound(v) ?? "")) ?? order[0]!;
  const fx = sound(voice) ?? (has(voice) ? TWIST.find((t) => !has(voice, t)) : undefined);
  return { voice, fx };
}

/** Every voice and effect comes out at its own loudness, some ten decibels
 *  apart, so each line is brought to the same one. 16-bit WAV only; anything
 *  else goes through as it is. */
export function level(wav: Buffer, target = 0.1): Buffer {
  if (wav.length < 44 || wav.toString("latin1", 0, 4) !== "RIFF") return wav;
  let at = 12, bits = 0, format = 0;
  while (at + 8 <= wav.length) {
    const id = wav.toString("latin1", at, at + 4), size = wav.readUInt32LE(at + 4), from = at + 8;
    if (id === "fmt ") { format = wav.readUInt16LE(from); bits = wav.readUInt16LE(from + 14); }
    if (id === "data") {
      if (bits !== 16 || (format !== 1 && format !== 0xfffe)) return wav;
      const end = Math.min(wav.length - 1, from + size);
      let sum = 0, n = 0, peak = 0;
      for (let i = from; i < end; i += 2) { const x = Math.abs(wav.readInt16LE(i)) / 32768; if (x > peak) peak = x; if (x > 0.01) { sum += x * x; n++; } }
      if (!n) return wav;
      const gain = Math.min(3, 0.97 / peak, target / Math.sqrt(sum / n)), out = Buffer.from(wav);
      for (let i = from; i < end; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(wav.readInt16LE(i) * gain))), i);
      return out;
    }
    at = from + size + (size % 2);
  }
  return wav;
}
