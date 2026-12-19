import { openDB } from "idb";
import { clientsClaim, setCacheNameDetails } from "workbox-core";
import {
  precache,
  matchPrecache,
  cleanupOutdatedCaches,
} from "workbox-precaching";

setCacheNameDetails({ prefix: "capital-staging" });
// Install the shell, but do not register Workbox's cache-first fetch route.
const shell = self.__WB_MANIFEST.filter((entry) =>
  /^(index\.html|registerSW\.js|manifest\.webmanifest|icon-(192|512)\.png|assets\/[\w.-]+\.(js|css|woff2))$/.test(
    entry.url,
  ),
);
const paths = new Set(shell.map((entry) => "/" + entry.url));
precache(shell);
cleanupOutdatedCaches();
clientsClaim();

async function forget(status) {
  if (status === 401 || status === 403) {
    const pages = await self.clients.matchAll({ type: "window" });
    for (const page of pages) page.postMessage("capital-denied");
  }
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith("capital-staging-"))
      .map((key) => caches.delete(key)),
  );
  await self.registration.unregister();
}
// A VPN can keep a request (including its body) pending while the device
// reports online. Only the small, known static shell is eligible for fallback.
const deadlineMs = 4000;
const denials = new Set([401, 403, 503]);

function unavailable(request, status = 504) {
  if (request.mode !== "navigate") return Response.error();
  return new Response(
    `<!doctype html><html lang="ru"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>CAPITAL OS</title>
    <body style="background:#101116;color:#f6f6fa;font:17px system-ui;padding:10vh 24px">
    <h1>CAPITAL OS</h1>
    <p>Приложение недоступно. Проверьте соединение и войдите снова.</p>
    <a style="color:#acb3ff" href="/">Повторить загрузку</a></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}

// A previously enrolled device can load neutral resources after the
// demo deadline. Never read or decrypt a financial snapshot in the SW.
async function enrolled() {
  const db = await openDB("capital-enrollment", 1, {
    upgrade(db) {
      db.createObjectStore("flags");
    },
  });
  try {
    return (await db.get("flags", "ready")) === true;
  } finally {
    db.close();
  }
}
async function load(request, url) {
  const eligible =
    !url.search && (url.pathname === "/" || paths.has(url.pathname));
  const controller = new AbortController();
  let timer, response;
  const network = async () => {
    response = await fetch(request, { signal: controller.signal });
    if (eligible && (response.status === 200 || denials.has(response.status))) {
      // Keep the original URL and headers of module responses.
      await response.clone().arrayBuffer();
    }
    return response;
  };
  try {
    await Promise.race([
      network(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("network timeout"));
        }, deadlineMs);
      }),
    ]);
  } catch {
    // A received HTTP error always wins, even if a body read fails.
    if (response && denials.has(response.status)) {
      await forget(response.status);
      return unavailable(request, response.status);
    }
    if (response && !response.ok) return response;
    if (!eligible) return unavailable(request);
    const asset = await matchPrecache(
      url.pathname === "/" ? "index.html" : url.pathname,
    ).catch(() => undefined);
    if (!asset) return unavailable(request);
    const until = Number(asset.headers.get("X-Capital-Until"));
    if (Number.isFinite(until) && until > Date.now()) return asset;
    if (await enrolled().catch(() => false)) return asset;
    await forget();
    return unavailable(request, 401);
  } finally {
    clearTimeout(timer);
  }
  if (denials.has(response.status)) await forget(response.status);
  return response;
}
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    url.origin === self.location.origin &&
    event.request.method === "GET" &&
    !url.pathname.startsWith("/auth/") &&
    !url.pathname.startsWith("/api/")
  ) {
    event.respondWith(load(event.request, url));
  }
});
