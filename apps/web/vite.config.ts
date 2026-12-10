import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { operatorApiMiddleware } from "./server/vitePlugin.ts";

// In dev the operator API runs inside Vite, backed by fixtures, so the app is
// one command. In the host it runs from server/handler.ts against the live loop.
export default defineConfig({
  plugins: [react(), operatorApiMiddleware()],
  build: { outDir: "dist", emptyOutDir: true },
  test: { environment: "node", include: ["src/**/*.test.ts", "server/**/*.test.ts"] }
} as never);
