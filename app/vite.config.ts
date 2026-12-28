import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { version } from "./package.json";
import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __VERSION__: JSON.stringify(version) },
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "localhost", watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2023" },
  test: { environment: "jsdom", setupFiles: "src/pruebas/preparar.ts", include: ["src/pruebas/*.test.tsx"] },
});
