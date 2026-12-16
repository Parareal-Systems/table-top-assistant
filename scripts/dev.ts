// For working on the app: the server restarts when its code changes, and Vite
// serves the web app with hot reload on http://localhost:5173.

import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { ROOT, loadConfig } from "../packages/server/src/config.ts";

const cfg = loadConfig(), kids: ChildProcess[] = [];
const run = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) => {
  const p = spawn(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  kids.push(p);
  p.on("exit", (code) => { for (const k of kids) if (k !== p && k.exitCode === null) k.kill("SIGTERM"); process.exitCode ??= code ?? 0; });
};
run("node", ["--watch", "--watch-preserve-output", "packages/server/src/main.ts"], ROOT);
run("npx", ["vite"], resolve(ROOT, "packages/web"), { TTA_SERVER: `http://127.0.0.1:${cfg.port}` });
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { for (const k of kids) k.kill("SIGTERM"); });
