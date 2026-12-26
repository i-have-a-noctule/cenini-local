import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const INLINE_EVERY_ASSET = Number.MAX_SAFE_INTEGER;

// The landing's example chat: the real views and a scripted backend in one file, like app.html.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: "dist-landing-demo",
    emptyOutDir: true,
    assetsInlineLimit: INLINE_EVERY_ASSET,
    rollupOptions: { input: "landing-demo.html" },
  },
});
