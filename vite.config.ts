import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
export default defineConfig({
  preview: {
    allowedHosts: process.env.PREVIEW_HOST ? [process.env.PREVIEW_HOST] : [],
  },
  plugins: [
    VitePWA({
      manifest: {
        name: "CAPITAL OS",
        short_name: "CAPITAL OS",
        lang: "ru",
        theme_color: "#101116",
        background_color: "#101116",
        display: "standalone",
        icons: [192, 512].map((size) => ({
          src: "/icon-" + size + ".png",
          sizes: size + "x" + size,
          type: "image/png",
        })),
      },
      workbox: {
        cacheId: "capital-staging",
        globPatterns: ["**/*.{html,js,css,png}"],
      },
    }),
  ],
});
