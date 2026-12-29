import { defineConfig, type PreviewServer, type ViteDevServer } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const revision =
  process.env.VERCEL_GIT_COMMIT_SHA ||
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (!/^[a-f0-9]{40}$/i.test(revision)) throw new Error("Invalid Git SHA");

// Only Vite dev/preview has no authentication Worker. Never shipped in dist.
function demoSession(server: PreviewServer | ViteDevServer) {
  server.middlewares.use((req, res, next) => {
    if (req.url === "/api/vault") {
      res.writeHead(req.method === "GET" ? 204 : 503).end();
      return;
    }
    if (req.url !== "/auth/session" && req.url !== "/auth/activity")
      return next();
    res
      .writeHead(204, {
        "Cache-Control": "no-store",
        "X-Capital-Until": String(Date.now() + 1800000),
      })
      .end();
  });
}

export default defineConfig({
  define: {
    __BUILD__: JSON.stringify({
      version: readFileSync("VERSION", "utf8").trim(),
      sha: revision.slice(0, 7),
      date: new Date().toISOString(),
    }),
  },
  preview: {
    // Local Vite preview has no Worker. Simulate only its offline deadline.
    headers: { "X-Capital-Until": String(Date.now() + 3600000) },
    allowedHosts: process.env.PREVIEW_HOST ? [process.env.PREVIEW_HOST] : [],
  },
  build: {
    assetsInlineLimit: (path) => (path.endsWith(".webp") ? true : undefined),
    rollupOptions: {
      output: {
        assetFileNames: (asset) =>
          asset.names[0]?.endsWith(".traineddata.gz")
            ? "ocr-v1/[name][extname]"
            : asset.names[0]?.endsWith(".mjs")
              ? "assets/[name]-[hash].js"
              : "assets/[name]-[hash][extname]",
      },
    },
  },
  plugins: [
    {
      name: "local-demo",
      configurePreviewServer: demoSession,
      configureServer: demoSession,
    },
    VitePWA({
      manifest: {
        name: "CAPITAL OS Personal Beta",
        short_name: "CAPITAL β",
        lang: "ru",
        theme_color: "#090f23",
        background_color: "#090f23",
        display: "standalone",
        icons: [192, 512].map((size) => ({
          src: "/icon-" + size + ".png",
          sizes: size + "x" + size,
          type: "image/png",
        })),
      },
      useCredentials: true,
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.js",
      injectManifest: {
        globIgnores: ["**/tesseract-core-*.js", "**/*.traineddata.gz"],
        globPatterns: ["**/*.{html,js,css,png,woff2}"],
      },
    }),
  ],
});
