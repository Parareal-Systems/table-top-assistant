// The GPU has room for one stack at a time on a 16 GB card: Parley's LLM and
// voices for play ("table" mode), or the game asset engine for making things
// ("forge" mode). This switches between them in visible steps, so every client
// can show a loading screen with progress while it happens.

import { run, type Forge } from "./adapters/forge.ts";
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
    parley: (ParleyStatus & { ready: boolean }) | null;
    forge: { up: boolean; mock: boolean; ready: boolean; busy?: number; problem?: string | null } | null;
  };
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
  private saveTimings: (t: Record<string, number>) => void;

  constructor(cfg: Config, parley: Parley, forge: Forge, timings: Record<string, number>, saveTimings: (t: Record<string, number>) => void) {
    this.cfg = cfg;
    this.parley = parley;
    this.forge = forge;
    this.saveTimings = saveTimings;
    this.state = { mode: "table", transition: null, error: null, services: { parley: null, forge: null }, timings, checkedAt: 0 };
  }

  onChange(l: (s: ResourceState) => void): void { this.listeners.push(l); }
  private emit(): void { for (const l of this.listeners) l(this.state); }

  async init(): Promise<void> {
    await this.refresh();
    if (this.ours()) { this.state.mode = "forge"; this.lent = true; }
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
    this.emit();
  }

  /** When each last answered. Busy, it may miss a question: that's no reason to take its buttons away. */
  private seen = { parley: 0, forge: 0 };
  private lately(who: "parley" | "forge", up: boolean): boolean {
    if (up) this.seen[who] = Date.now();
    return up || Date.now() - this.seen[who] < 60_000;
  }
  /** Connected to something else, so what was heard before doesn't count. */
  moved(): Promise<void> {
    this.seen = { parley: 0, forge: 0 };
    this.state.error = null;
    return this.refresh();
  }

  async refresh(): Promise<void> {
    const [p, f] = await Promise.all([this.parley.status(), this.forge.health()]), problem = this.forge.problem();
    const talks = this.lately("parley", p.up), paints = this.lately("forge", f.up);
    this.state.services = {
      parley: { ...p, ready: this.cfg.parley.enabled && talks },
      // the asset engine is started when it's needed, so its folder is enough
      forge: { up: f.up, mock: this.forge.mock, busy: f.busy, problem, ready: !problem && (!this.forge.byUrl || paints || this.state.mode === "forge") },
    };
    this.state.checkedAt = Date.now();
    this.emit();
  }

  get busy(): boolean { return !!this.state.transition; }

  /** Switches mode. Resolves when the switch is done (or failed). */
  switchTo(target: Mode, reason: string): Promise<void> {
    if (this.running) return this.running;
    const lent = this.lent;
    this.lent = false;
    if (this.state.mode === target && !this.state.error) { if (lent && target === "forge") this.startRenewing(); return Promise.resolve(); }
    this.running = this.doSwitch(target, reason).finally(() => { this.running = null; });
    return this.running;
  }

  private async doSwitch(target: Mode, reason: string): Promise<void> {
    const comfy = !this.forge.mock, talks = comfy && this.cfg.parley.enabled;
    const steps: Step[] = target === "forge"
      ? [
        { key: "tales", label: "The storyteller writes down a few tales", state: "pending" },
        { key: "llm-hold", label: "Unloading the language model", state: talks && this.cfg.swap.holdLlm ? "pending" : "skipped" },
        { key: "voice-hold", label: "Resting the voices", state: talks && this.cfg.swap.holdVoice ? "pending" : "skipped" },
        { key: "forge-start", label: "Lighting the forge (ComfyUI)", state: "pending" },
      ]
      : [
        { key: "forge-stop", label: "Banking the forge's fire", state: comfy ? "pending" : "skipped" },
        { key: "voice-release", label: "Waking the voices", state: talks && this.cfg.swap.holdVoice ? "pending" : "skipped" },
        { key: "llm-release", label: "Waking the storyteller (loading the LLM)", state: talks && this.cfg.swap.holdLlm ? "pending" : "skipped" },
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
        this.startRenewing();
        await step("forge-start", async (s) => {
          await this.forge.start((detail, frac) => { s.detail = detail; s.progress = frac; this.emit(); });
        });
        this.state.mode = "forge";
      } else {
        await step("forge-stop", async (s) => {
          await this.forge.stop((d) => { s.detail = d; this.emit(); });
        });
        this.stopRenewing();
        await step("voice-release", async (s) => { s.detail = await this.wakeVoice(); });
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
      }
    } catch (e) {
      this.state.error = `Switching to ${target} mode failed: ${(e as Error).message}`;
      // Leave Parley usable if we never got the forge going.
      if (target === "forge" && this.state.mode === "table") {
        this.stopRenewing();
        await this.parley.gpuRelease().catch(() => undefined);
        await this.wakeVoice().catch(() => undefined);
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
    if (this.forge.mock) return;
    const ttl = this.cfg.swap.holdTtlSec;
    this.renew = setInterval(() => {
      if (this.cfg.swap.holdLlm) void this.parley.gpuHold("Forging game assets", ttl).catch(() => undefined);
      if (this.cfg.swap.holdVoice) void this.parley.voiceHold("Forging game assets", ttl).catch(() => undefined);
    }, 60_000);
  }

  private stopRenewing(): void {
    if (this.renew) clearInterval(this.renew);
    this.renew = null;
  }

  stop(): void {
    this.stopRenewing();
    if (this.poll) clearInterval(this.poll);
  }
}

function defaultTiming(key: string): number {
  return ({ tales: 15, "llm-hold": 10, "voice-hold": 3, "forge-start": 90, "forge-stop": 15, "voice-release": 2, "llm-release": 40 } as Record<string, number>)[key] ?? 10;
}
