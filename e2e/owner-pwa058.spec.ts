import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

// C07 · exercise the installed production shell, including service-worker
// fallback. No durable storage or account is needed for these public assets.
test.beforeEach(async ({ page, context }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const missing = await page.evaluate(async () => {
    const paths = [
      "/index.html",
      "/manifest.webmanifest",
      "/icon-192.png",
      "/icon-512.png",
      ...[
        ...document.querySelectorAll<HTMLScriptElement>(
          'script[type="module"][src]',
        ),
      ].map((e) => e.src),
      ...[
        ...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
      ].map((e) => e.href),
    ];
    const absent: string[] = [];
    for (const path of paths) {
      if (!(await caches.match(path, { ignoreSearch: true }))?.ok)
        absent.push(path);
    }
    return absent;
  });
  expect(missing).toEqual([]);
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole("article", { name: "О приложении" }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
});

test("C07 · манифест, значки PWA и apple-touch-icon открываются без сети", async ({
  page,
}) => {
  const apple = page.locator('link[rel="apple-touch-icon"]');
  const manifest = page.locator('link[rel="manifest"]');
  await expect(apple).toHaveAttribute("href", "/icon-192.png");
  await expect(manifest).toHaveAttribute("crossorigin", "use-credentials");
  const metadata = await manifest.evaluate(async (link: HTMLLinkElement) => {
    const response = await fetch(link.href, { cache: "no-store" });
    if (!response.ok) throw Error("No offline manifest");
    return response.json();
  });
  const sizes = [192, 512];
  expect(metadata).toMatchObject({
    name: "CAPITAL OS Personal Beta",
    short_name: "CAPITAL β",
    lang: "ru",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: "#090f23",
    background_color: "#090f23",
    icons: expect.arrayContaining(
      sizes.map((size) => ({
        src: "/icon-" + size + ".png",
        sizes: size + "x" + size,
        type: "image/png",
      })),
    ),
  });
  await expect(
    page.locator('meta[name="apple-mobile-web-app-title"]'),
  ).toHaveAttribute("content", metadata.short_name);
  // The installed splash is dark. The running shell follows the chosen theme.
  const theme = page.locator('meta[name="theme-color"]');
  await expect(theme).toHaveAttribute("content", "#eef2f8");
  await page.getByRole("switch", { name: "Тёмная тема" }).click();
  await expect(theme).toHaveAttribute("content", metadata.theme_color);

  for (const size of sizes) {
    const pixels = await page.evaluate(async (size) => {
      const response = await fetch("/icon-" + size + ".png", {
        cache: "no-store",
      });
      const blob = await response.blob();
      const image = new Image();
      image.src = URL.createObjectURL(blob);
      try {
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        const data = ctx.getImageData(0, 0, size, size).data;
        const rgb = (x: number, y: number) => {
          const i = (Math.floor(y * size) * size + Math.floor(x * size)) * 4;
          return [...data.slice(i, i + 3)];
        };
        return {
          mime: blob.type,
          width: image.naturalWidth,
          height: image.naturalHeight,
          opaque: data.every((value, i) => i % 4 !== 3 || value === 255),
          // Open C on navy. Include both strokes, the counter and the gap.
          samples: [
            rgb(0.5, 0.27),
            rgb(0.25, 0.5),
            rgb(0.5, 0.72),
            rgb(0.5, 0.5),
            rgb(0.7, 0.5),
            rgb(0.02, 0.02),
            rgb(0.98, 0.98),
          ],
        };
      } finally {
        URL.revokeObjectURL(image.src);
      }
    }, size);
    expect(pixels).toMatchObject({
      mime: "image/png",
      width: size,
      height: size,
      opaque: true,
    });
    // Same palette and shape at both scales, allowing for resampling.
    const palette = [
      [146, 230, 255],
      [71, 118, 242],
      [118, 193, 255],
      [13, 28, 71],
      [12, 25, 62],
      [21, 47, 118],
      [7, 13, 32],
    ];
    for (const [i, sample] of pixels.samples.entries()) {
      for (const [channel, value] of sample.entries()) {
        expect(Math.abs(value - palette[i][channel])).toBeLessThanOrEqual(3);
      }
    }
  }
});

test("C07 · встроенная графика Signature декодируется из автономной сборки", async ({
  page,
}) => {
  const dir = "src/signature/media";
  const assets = readdirSync(dir).filter((name) => name.endsWith(".webp"));
  expect(assets.length).toBeGreaterThanOrEqual(21);
  const expected = assets.map((name) =>
    createHash("sha256")
      .update(readFileSync(dir + "/" + name))
      .digest("hex"),
  );
  const decoded = await page.evaluate(async () => {
    const decode = async (src: string) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight)
        throw Error("Empty artwork");
    };
    const hashes: string[] = [];
    for (const entry of document.querySelectorAll<HTMLScriptElement>(
      'script[type="module"][src]',
    )) {
      const bundle = await fetch(entry.src, { cache: "no-store" });
      const code = await bundle.text();
      for (const [url] of code.matchAll(
        /data:image\/webp;base64,[A-Za-z0-9+/=]+/g,
      )) {
        await decode(url);
        const bytes = Uint8Array.from(atob(url.split(",")[1]), (c) =>
          c.charCodeAt(0),
        );
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        hashes.push(
          [...new Uint8Array(hash)]
            .map((n) => n.toString(16).padStart(2, "0"))
            .join(""),
        );
      }
    }
    const el = document.createElement("div");
    el.className = "cos-bg";
    document.body.append(el);
    const surfaces = new Set<string>();
    for (const id of [
      "arctic-blue",
      "midnight-capital",
      "royal-indigo",
      "aurora",
      "ocean-glass",
      "graphite",
      "silver-mist",
      "emerald-growth",
    ]) {
      el.dataset.bg = id;
      const css = getComputedStyle(el).getPropertyValue("--cos-art");
      const url = css
        .match(/url\(["']?(data:image\/svg\+xml,.*)["']?\)/)?.[1]
        ?.replace(/["']$/, "");
      if (!url) throw Error("No offline background " + id);
      await decode(url);
      surfaces.add(url);
    }
    el.remove();
    return { hashes, backgrounds: surfaces.size };
  });
  expect(decoded.hashes).toEqual(expect.arrayContaining(expected));
  expect(decoded.backgrounds).toBe(8);
});
