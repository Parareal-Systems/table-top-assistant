// Plays voiced lines one after another, the way they were spoken.
// Browsers only allow sound after the page has been clicked, so the first
// click anywhere unlocks it.

import { backend } from "./backend.ts";
import { Signal, toast } from "./store.ts";

export interface AudioState { muted: boolean; volume: number; playing: string | null; blocked: boolean; queued: number }

class AudioQueue {
  state = new Signal<AudioState>({
    muted: localStorage.getItem("tta.muted") === "1",
    volume: Number(localStorage.getItem("tta.volume") ?? 0.9),
    playing: null, blocked: false, queued: 0,
  });
  private queue: { url: string; label: string }[] = [];
  private el: HTMLAudioElement | null = null;
  private unlocked = false;

  constructor() {
    const unlock = () => {
      this.unlocked = true;
      this.state.update((s) => ({ ...s, blocked: false }));
      if (!this.el) this.next();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
  }

  play(url: string, label = ""): void {
    if (this.state.get().muted) return;
    const at = url.startsWith("blob:") ? url : backend().file(url);
    if (!at) { toast("That line isn't kept any more"); return; }
    this.queue.push({ url: at, label });
    this.state.update((s) => ({ ...s, queued: this.queue.length }));
    if (!this.el) this.next();
  }

  stop(): void {
    this.queue = [];
    if (this.el) { this.el.pause(); this.el = null; }
    this.state.update((s) => ({ ...s, playing: null, queued: 0 }));
  }

  setMuted(muted: boolean): void {
    localStorage.setItem("tta.muted", muted ? "1" : "0");
    if (muted) this.stop();
    this.state.update((s) => ({ ...s, muted }));
  }

  setVolume(v: number): void {
    localStorage.setItem("tta.volume", String(v));
    if (this.el) this.el.volume = v;
    this.state.update((s) => ({ ...s, volume: v }));
  }

  private next(): void {
    const item = this.queue.shift();
    this.state.update((s) => ({ ...s, queued: this.queue.length, playing: item?.label ?? null }));
    if (!item) { this.el = null; return; }
    const el = new Audio(item.url);
    el.volume = this.state.get().volume;
    this.el = el;
    el.onended = () => this.next();
    el.onerror = () => this.next();
    el.play().catch(() => {
      // autoplay refused: keep the line and wait for a click
      this.queue.unshift(item);
      this.el = null;
      if (!this.unlocked) this.state.update((s) => ({ ...s, blocked: true, playing: null }));
      else setTimeout(() => this.next(), 300);
    });
  }
}

export const audio = new AudioQueue();
