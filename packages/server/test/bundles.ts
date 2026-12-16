// The sample bundles, built from their folders into wherever a test wants them.

import { join, resolve } from "node:path";
import { buildFolder } from "../src/campaign/build.ts";
import { PACKAGE_EXT } from "../src/campaign/library.ts";
import { loadConfig, type Config } from "../src/config.ts";

export const CONTENT = resolve(import.meta.dirname, "../../../content");
export const SAMPLES = ["drowned-bell", "silent-relay", "lantern-road"];

/** The settings of this machine, with other bundles. */
export const configFor = (bundlesDir: string): Config => ({ ...loadConfig(), bundlesDir });

export async function buildSamples(to: string): Promise<void> {
  const cfg = configFor(to);
  for (const key of SAMPLES) await buildFolder(cfg, join(CONTENT, "samples", key), { say: () => undefined, art: "placeholders", out: join(to, `${key}${PACKAGE_EXT}`) });
}
