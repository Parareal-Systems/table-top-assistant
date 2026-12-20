// The GPU has room for one stack at a time on a 16 GB card: Parley's LLM and
// voices for play ("table" mode), or the game asset engine for making things
// ("forge" mode). This switches between them in visible steps, so every client
// can show a loading screen with progress while it happens.

import { run, type Forge } from "./adapters/forge.ts";
import type { Ollama, OllamaStatus } from "./adapters/ollama.ts";
import type { Parley, ParleyStatus } from "./adapters/parley.ts";
import type { Config } from "./config.ts";

export type Mode = "table" | "forge";
export type StepState = "pending" | "running" | "done" | "failed" | "skipped";

export interface Step { key: string; label: string; state: StepState; detail?: string; progress?: number | null }

export interface ResourceState {
  mode: Mode;
  transition: null | { target: Mode; reason: string; steps: Step[]; startedAt: number; estimateSec: number };
  error: string | null;
  services: {
    /** `ready`: connected, so whatever needs it can be offered. The two don't need each other. */
    parley: (ParleyStatus & { ready: boolean; /** Its language model can be asked to write things, too. */ drafts: boolean }) | null;
    /** A language model without voices. `shares`: on ComfyUI's machine, so it makes room for painting. */
    ollama?: (OllamaStatus & { ready: boolean; shares: boolean }) | null;
    forge: { up: boolean; mock: boolean; ready: boolean; busy?: number; problem?: string | null } | null;
  };
  /** Which of Parley's two gave up the GPU to the forge, and so are resting now. */
  resting: { llm: boolean; voice: boolean };
  /** Which would have to: only one on ComfyUI's machine. With neither, painting and talking go on side by side. */
  shares: { llm: boolean; voice: boolean };
  /** Typical durations measured on this machine, seconds. */
  timings: Record<string, number>;
  checkedAt: number;
}

export class Resources {
  state: ResourceState;
  private renew: NodeJS.Timeout | null = null;
  private poll: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private listeners: ((s: ResourceState) => void)[] = [];
  /** Called right before the GPU is handed to the forge (to write loading-screen
   *  tales while the LLM is still loaded). */
  beforeForge: (() => Promise<void>) | null = null;
  private cfg: Config;
  private parley: Parley;
  private forge: Forge;
  private ollama: Ollama | undefined;
  private saveTimings: (t: Record<string, number>) => void;

  constructor(cfg: Config, parley: Parley, forge: Forge, timings: Record<string, number>, saveTimings: (t: Record<string, number>) => void, ollama?: Ollama) {
    this.cfg = cfg;
    this.parley = parley;
    this.forge = forge;
    this.ollama = ollama;
    this.saveTimings = saveTimings;
    this.state = { mode: "table", transition: null, error: null, services: { parley: null, forge: null }, resting: { llm: false, voice: false }, shares: { llm: true, voice: true }, timings, checkedAt: 0 };
  }

  onChange(l: (s: ResourceState) => void): void { this.listeners.push(l); }
  private emit(): void { for (const l of this.listeners) l(this.state); }

  async init(): Promise<void> {
    await this.refresh();
    if (this.ours()) { this.state.mode = "forge"; this.lent = true; this.state.resting = { llm: true, voice: true }; }
    this.poll = setInterval(() => { if (!this.state.transition) void this.refresh().then(() => this.returned()); }, this.cfg.swap.pollSec * 1000);
  }

  /** The GPU was lent out under our name before we started: to a campaign being
   *  built right now, or to this app before it went down. Whoever it was keeps
   *  the hold alive, or it runs out. Renewing it here would keep it for good. */
  private lent = false;
  private ours(): boolean { const h = this.state.services.parley?.hold; return !!h?.held && h.by === this.cfg.parley.clientName.slice(0, 40); }
  private async returned(): Promise<void> {
    if (!this.lent || this.running || !this.state.services.parley?.up || this.ours()) return;
    this.lent = false;
    // after a crash the forge may still be lit, and the voices stopped
    if (this.cfg.only !== "play" || this.forge.byUrl) return this.switchTo("table", "the GPU is free again");
    this.state.mode = "table";
    this.state.resting = { llm: false, voice: false };
    this.emit();
  }

  /** When each last answered. Busy, it may miss a question: that's no reason to take its buttons away. */
  private seen = { parley: 0, ollama: 0, forge: 0 };
  private lately(who: "parley" | "ollama" | "forge", up: boolean): boolean {
    if (up) this.seen[who] = Date.now();
    return up || Date.now() - this.seen[who] < 60_000;
  }
  /** Connected to something else, so what was heard before doesn't count. */
  moved(): Promise<void> {
    this.seen = { parley: 0, ollama: 0, forge: 0 };
    this.state.error = null;
    return this.refresh();
  }

  async refresh(): Promise<void> {
    const [p, f, shares, o, near] = await Promise.all([this.parley.status().then((s) => this.adopt(s)), this.forge.health(), this.sharing(), this.ollama?.cfg.url ? this.ollama.status() : null, this.ollamaShares()]), problem = this.forge.problem();
    this.state.shares = shares;
    // what's drafted goes straight to the model, and one that runs at a company can't be reached that way
    const m = p.model, hosted = !!m?.current && (m.items?.find((i) => i.id === m.current)?.hosted ?? m.current.includes(":"));
    const talks = this.lately("parley", p.up), paints = this.lately("forge", f.up);
    this.state.services = {
      parley: { ...p, ready: this.cfg.parley.enabled && talks, drafts: this.cfg.parley.enabled && talks && !!this.cfg.parley.llmUrl && !hosted },
      ollama: o && { ...o, ready: !!o.model && this.lately("ollama", o.up), shares: near },
      // the asset engine is started when it's needed, so its folder is enough
      forge: { up: f.up, mock: this.forge.mock, busy: f.busy, problem, ready: !problem && (!this.forge.byUrl || paints || this.state.mode === "forge") },
    };
    this.state.checkedAt = Date.now();
    this.emit();
    this.follow();
  }

  /** Parley may have a model loaded and not be using it, because the one it was
   *  told to use didn't load. Then that's the one: it costs no waiting. Hosted
   *  ones are always there, but they cost money, so only a person picks those. */
  private async adopt(p: ParleyStatus): Promise<ParleyStatus> {
    const m = p.model, there = m?.items?.find((i) => i.status === "loaded" && !i.hosted);
    if (!m || !there || p.hold?.held || m.status === "loaded" || m.status === "loading") return p;
    return this.parley.selectModel(there.id).then((model) => ({ ...p, model }), () => p);
  }

  /** While a model loads, everybody sees how far it is. */
  private next: NodeJS.Timeout | null = null;
  private over = false;
  private follow(): void {
    if (this.next) clearTimeout(this.next);
    this.next = !this.over && this.state.services.parley?.model?.status === "loading" && !this.state.transition ? setTimeout(() => void this.refresh(), 1500) : null;
  }

  async loadModel(model: string): Promise<void> {
    const p = this.state.services.parley;
    if (this.busy || this.state.resting.llm || p?.hold?.held) throw Object.assign(new Error("The graphics card is lent out for painting. Load a model when that's done"), { status: 409 });
    await this.parley.selectModel(model);
    await this.refresh();
  }

  /** Gives the storyteller and the voices back what they lent the forge, as far
   *  as they answer, and forgets the loan: for a Parley about to be replaced, or
   *  one that failed to come back. The forge stays lit only for work waiting. */
  async letGo(keepForge: boolean): Promise<void> {
    this.stopRenewing();
    if (this.holding.llm) await this.parley.gpuRelease().catch(() => undefined);
    if (this.holding.voice) await this.wakeVoice().catch(() => undefined);
    this.holding = { llm: false, voice: false };
    this.lent = false;
    this.state.resting = { llm: false, voice: false };
    if (!keepForge) this.state.mode = "table";
    this.state.error = null;
    this.emit();
  }

  /** Which of Parley's two are on ComfyUI's machine. */
  private async sharing(): Promise<{ llm: boolean; voice: boolean }> {
    const p = this.cfg.parley, on = (url: string) => this.forge.sharesGpuWith(url).catch(() => true);
    // Parley lends its GPU to no page, so there's nothing to take turns with
    if (this.forge.mock || !p.enabled || this.cfg.page) return { llm: false, voice: false };
    const [llm, voice] = await Promise.all([on(p.llmUrl), on(p.voiceUrl)]);
    return { llm, voice };
  }

  /** Ollama loads its model whenever it's asked, so it needs no hold: it's unloaded once, and not asked while the forge burns. */
  private async ollamaShares(): Promise<boolean> {
    if (!this.ollama?.on || this.forge.mock || this.cfg.page) return false;
    return this.forge.sharesGpuWith(this.ollama.cfg.url).catch(() => true);
  }
  get ollamaRests(): boolean { return this.state.mode === "forge" && !!this.state.services.ollama?.shares; }

  get busy(): boolean { return !!this.state.transition; }

  /** Switches mode. Resolves when the switch is done (or failed). */
  switchTo(target: Mode, reason: string): Promise<void> {
    if (this.running) return this.running;
    const lent = this.lent;
    this.lent = false;
    if (this.state.mode === target && !this.state.error) { if (lent && target === "forge") { this.holding = { llm: true, voice: true }; this.startRenewing(); } return Promise.resolve(); }
    this.running = this.doSwitch(target, reason).finally(() => { this.running = null; });
    return this.running;
  }

  /** Which of the storyteller and the voices gave up the GPU for the forge. Not
   *  knowing (after a restart) counts as both, so they are woken. */
  private holding = { llm: true, voice: true };

  private async doSwitch(target: Mode, reason: string): Promise<void> {
    const comfy = !this.forge.mock;
    const talks = comfy && this.cfg.parley.enabled;
    // each makes room only if ComfyUI is on its machine: on another one it paints with its own GPU
    if (target === "forge") this.state.shares = await this.sharing();
    const shares = target === "forge"
      ? { llm: talks && this.state.shares.llm, voice: talks && this.state.shares.voice }
      : { llm: talks && this.holding.llm, voice: talks && this.holding.voice };
    const near = target === "forge" && await this.ollamaShares();
    const steps: Step[] = target === "forge"
      ? [
        { key: "tales", label: "The storyteller writes down a few tales", state: shares.llm || near ? "pending" : "skipped" },
        { key: "llm-hold", label: "Unloading the language model", state: shares.llm && this.cfg.swap.holdLlm ? "pending" : "skipped" },
        { key: "voice-hold", label: "Resting the voices", state: shares.voice && this.cfg.swap.holdVoice ? "pending" : "skipped" },
        ...(near ? [{ key: "ollama-unload", label: "Unloading Ollama's model", state: "pending" as const }] : []),
        { key: "forge-start", label: "Lighting the forge (ComfyUI)", state: "pending" },
      ]
      : [
        { key: "forge-stop", label: "Banking the forge's fire", state: comfy ? "pending" : "skipped" },
        { key: "voice-release", label: "Waking the voices", state: shares.voice && this.cfg.swap.holdVoice ? "pending" : "skipped" },
        { key: "llm-release", label: "Waking the storyteller (loading the LLM)", state: shares.llm && this.cfg.swap.holdLlm ? "pending" : "skipped" },
      ];
    const est = steps.filter((s) => s.state === "pending").reduce((a, s) => a + (this.state.timings[s.key] ?? defaultTiming(s.key)), 0);
    this.state.transition = { target, reason, steps, startedAt: Date.now(), estimateSec: Math.round(est) };
    this.state.error = null;
    this.emit();

    const step = async (key: string, fn: (s: Step) => Promise<void>) => {
      const s = steps.find((x) => x.key === key)!;
      if (s.state === "skipped") return;
      s.state = "running";
      const t0 = Date.now();
      this.emit();
      try {
        await fn(s);
        s.state = "done";
        const took = (Date.now() - t0) / 1000;
        // keep a running average so loading screens can show a fair estimate
        this.state.timings[key] = this.state.timings[key] ? Math.round((this.state.timings[key]! * 2 + took) / 3) : Math.round(took);
      } catch (e) {
        s.state = "failed";
        s.detail = (e as Error).message;
        throw e;
      } finally {
        this.emit();
      }
    };
    const ttl = this.cfg.swap.holdTtlSec;

    try {
      if (target === "forge") {
        // nobody has to give up the GPU for a forge that can't be lit
        const missing = await this.forge.missing();
        if (missing) throw new Error(missing);
        await step("tales", async (s) => {
          if (!this.beforeForge) { s.detail = "nothing to write"; return; }
          await Promise.race([this.beforeForge(), new Promise((r) => setTimeout(r, 30_000))]).catch((e) => { s.detail = String((e as Error).message); });
        });
        await step("llm-hold", async (s) => {
          const r = await this.parley.gpuHold(`Forging game assets: ${reason}`, ttl);
          s.detail = r.unloaded ? `unloaded ${r.unloaded}` : "no model was loaded";
          if (r.warning) s.detail += ` (${r.warning})`;
        });
        await step("voice-hold", async (s) => {
          try { await this.parley.voiceHold(`Forging game assets`, ttl); s.detail = "speech models unloaded"; }
          catch (e) {
            if (!this.cfg.swap.voiceStop.length) { s.detail = `the voice service kept its models (${(e as Error).message})`; return; }
            await this.command(this.cfg.swap.voiceStop);
            s.detail = "voice service stopped until the forge is done";
          }
        });
        // it may be asleep or gone, and then it isn't in the way
        if (near) await step("ollama-unload", async (s) => { s.detail = await this.ollama!.unload().then(() => "unloaded", (e: Error) => e.message); });
        this.holding = { ...shares };
        this.startRenewing();
        await step("forge-start", async (s) => {
          await this.forge.start((detail, frac) => { s.detail = detail; s.progress = frac; this.emit(); });
        });
        this.state.mode = "forge";
        this.state.resting = { ...this.holding };
      } else {
        await step("forge-stop", async (s) => {
          await this.forge.stop((d) => { s.detail = d; this.emit(); });
        });
        this.stopRenewing();
        await step("voice-release", async (s) => { s.detail = await this.wakeVoice(); });
        this.holding = { llm: false, voice: false };
        await step("llm-release", async (s) => {
          const r = await this.parley.gpuRelease();
          s.detail = r.reloading ? `loading ${r.reloading}` : "nothing to reload";
          if (!r.reloading) return;
          const t0 = Date.now();
          while (Date.now() - t0 < 300_000) {
            const st = await this.parley.status();
            if (st.model?.status === "loaded") { s.detail = `${st.model.current} is ready`; return; }
            if (st.model?.status === "failed") throw new Error(`the LLM failed to load`);
            s.progress = st.model?.progress ?? null;
            s.detail = `loading ${r.reloading}${st.model?.progress ? ` (${Math.round(st.model.progress * 100)}%)` : ""}`;
            this.emit();
            await new Promise((res) => setTimeout(res, 1500));
          }
          throw new Error("the LLM took over 5 minutes to load");
        });
        this.state.mode = "table";
        this.state.resting = { llm: false, voice: false };
      }
    } catch (e) {
      this.state.error = `Switching to ${target} mode failed: ${(e as Error).message}`;
      // Leave Parley usable if we never got the forge going.
      if (target === "forge" && this.state.mode === "table") {
        this.stopRenewing();
        if (shares.llm) await this.parley.gpuRelease().catch(() => undefined);
        if (shares.voice) await this.wakeVoice().catch(() => undefined);
        this.holding = { llm: false, voice: false };
        this.state.resting = { llm: false, voice: false };
      }
      // the forge is out and the loan given back: a storyteller that won't load again is no reason to stay in forge mode
      if (target === "table" && steps.find((s) => s.key === "forge-stop")?.state !== "failed" && steps.find((s) => s.key === "forge-stop")?.state !== "pending") {
        this.state.mode = "table";
        this.state.resting = { llm: false, voice: false };
      }
    } finally {
      this.saveTimings(this.state.timings);
      this.state.transition = null;
      await this.refresh().catch(() => undefined);
      this.emit();
    }
  }

  private async command(cmd: string[]): Promise<void> {
    const r = await run(cmd[0]!, cmd.slice(1), process.cwd(), undefined, {}, 60_000);
    if (r.code !== 0) throw new Error(`${cmd[0]}: ${r.out.trim().split("\n").pop()}`);
  }

  /** Gives speech back: the hold if it took one, a start if it was stopped. */
  private async wakeVoice(): Promise<string> {
    const { voiceStart } = this.cfg.swap;
    if (voiceStart.length && !(await this.parley.status()).voice.up) {
      await this.command(voiceStart);
      return "voice service starting again";
    }
    try { await this.parley.voiceRelease(); return "speech models load on the next line"; }
    catch (e) { return `(${(e as Error).message})`; }
  }

  private startRenewing(): void {
    this.stopRenewing();
    if (this.forge.mock || !(this.holding.llm || this.holding.voice)) return;
    const ttl = this.cfg.swap.holdTtlSec;
    this.renew = setInterval(() => {
      if (this.cfg.swap.holdLlm && this.holding.llm) void this.parley.gpuHold("Forging game assets", ttl).catch(() => undefined);
      if (this.cfg.swap.holdVoice && this.holding.voice) void this.parley.voiceHold("Forging game assets", ttl).catch(() => undefined);
    }, 60_000);
  }

  private stopRenewing(): void {
    if (this.renew) clearInterval(this.renew);
    this.renew = null;
  }

  stop(): void {
    this.over = true;
    this.stopRenewing();
    if (this.poll) clearInterval(this.poll);
    if (this.next) clearTimeout(this.next);
  }
}

function defaultTiming(key: string): number {
  return ({ tales: 15, "ollama-unload": 3, "llm-hold": 10, "voice-hold": 3, "forge-start": 90, "forge-stop": 15, "voice-release": 2, "llm-release": 40 } as Record<string, number>)[key] ?? 10;
}
