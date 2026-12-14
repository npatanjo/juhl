import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed port and no clearing of the terminal.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: { target: "es2022", chunkSizeWarningLimit: 3000 },
  // The CSG engine finds its .wasm file next to itself; don't pre-bundle it.
  optimizeDeps: { exclude: ["manifold-3d"] },
  test: { include: ["tests/**/*.test.ts"] },
} as any);
