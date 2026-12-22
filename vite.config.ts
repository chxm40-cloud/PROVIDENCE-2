import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

const host = process.env.TAURI_DEV_HOST;

/**
 * Data files pdf.js loads while drawing (character maps, standard fonts, image decoders),
 * served from the app itself under pdfjs/.
 */
function pdfjsData(): Plugin {
  const root = fileURLToPath(new URL("./node_modules/pdfjs-dist/", import.meta.url));
  const wanted = (dir: string, f: string) => dir !== "wasm" || /^(openjpeg|jbig2|qcms_bg)\.wasm$|^LICENSE/.test(f);
  const files = ["cmaps", "standard_fonts", "wasm"].flatMap((dir) =>
    readdirSync(root + dir)
      .filter((f) => wanted(dir, f))
      .map((f) => `${dir}/${f}`),
  );
  return {
    name: "pdfjs-data",
    configureServer(server) {
      server.middlewares.use("/pdfjs/", (req, res, next) => {
        const f = decodeURIComponent((req.url ?? "").split("?")[0].slice(1));
        if (!files.includes(f) || !existsSync(root + f)) return next();
        res.setHeader("Content-Type", f.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
        res.end(readFileSync(root + f));
      });
    },
    generateBundle() {
      for (const f of files) this.emitFile({ type: "asset", fileName: `pdfjs/${f}`, source: readFileSync(root + f) });
    },
  };
}

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [react(), pdfjsData()],
  // One version number for the whole app: package.json (kept equal to Cargo.toml and tauri.conf.json).
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2500,
    minify: !process.env.TAURI_ENV_DEBUG ? "oxc" : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
