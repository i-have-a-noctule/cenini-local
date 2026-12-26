import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const INLINE_EVERY_ASSET = Number.MAX_SAFE_INTEGER;

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsInlineLimit: INLINE_EVERY_ASSET,
    rollupOptions: { input: "app.html" },
  },
});
