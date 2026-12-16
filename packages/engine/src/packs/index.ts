import type { Ruleset } from "../types.ts";
import { GRIMDARK } from "./grimdark.ts";
import { SRD5 } from "./srd5.ts";
import { STORY2D6 } from "./story2d6.ts";

export { GRIMDARK, SRD5, STORY2D6 };

/** The rule sets that ship with the platform. They are copied into each install's
 *  database on first start, then edited there like any other. */
export const BUILTIN_RULESETS: Ruleset[] = [SRD5, GRIMDARK, STORY2D6];
