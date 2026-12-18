import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** What the server takes from Node, and what stands in for it in a page. */
const node = ["fs", "path", "crypto", "zlib", "os", "url", "child_process"].map((m) => ({ find: `node:${m}`, replacement: here(`./src/node/${m}.ts`) }));

export default defineConfig({
  // Pages puts it in a folder named after the repository
  base: "./",
  publicDir: here("../web/public"),
  plugins: [react()],
  resolve: {
    alias: [
      ...node,
      { find: /^node:dns\/promises$/, replacement: here("./src/node/dns.ts") },
      { find: /^ws$/, replacement: here("./src/node/ws.ts") },
      { find: /^sharp$/, replacement: here("./src/node/sharp.ts") },
      { find: /^(\.\.?\/)+db\.ts$/, replacement: here("./src/node/db.ts") },
    ],
  },
  server: { port: 5174 },
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 2500 },
});
