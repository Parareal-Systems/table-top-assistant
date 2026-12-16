import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const target = process.env.TTA_SERVER ?? "http://127.0.0.1:8800";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": target,
      "/media": target,
      "/ws": { target: target.replace(/^http/, "ws"), ws: true },
    },
  },
  build: { outDir: "dist", sourcemap: true, chunkSizeWarningLimit: 1500 },
});
