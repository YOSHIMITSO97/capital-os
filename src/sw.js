import { clientsClaim, setCacheNameDetails } from "workbox-core";
import {
  precache,
  matchPrecache,
  cleanupOutdatedCaches,
} from "workbox-precaching";

setCacheNameDetails({ prefix: "capital-staging" });
// Install the shell, but do not register Workbox's cache-first fetch route.
const shell = self.__WB_MANIFEST.filter((entry) =>
  /^(index\.html|registerSW\.js|manifest\.webmanifest|icon-(192|512)\.png|assets\/[\w.-]+\.(js|css))$/.test(
    entry.url,
  ),
);
const paths = new Set(shell.map((entry) => "/" + entry.url));
precache(shell);
cleanupOutdatedCaches();
clientsClaim();

async function forget() {
  const keys = await caches.keys();
  await Promise.all(
    keys
      .filter((key) => key.startsWith("capital-staging-"))
      .map((key) => caches.delete(key)),
  );
  await self.registration.unregister();
}
async function load(request, url) {
  let response;
  try {
    response = await fetch(request);
  } catch {
    // Never use a cached response for an HTTP denial or an authentication request.
    if (url.search || (url.pathname !== "/" && !paths.has(url.pathname)))
      return Response.error();
    const asset = await matchPrecache(
      url.pathname === "/" ? "index.html" : url.pathname,
    );
    if (!asset) return Response.error();
    const until = Number(asset.headers.get("X-Capital-Until"));
    if (until > Date.now()) return asset;
    await forget();
    return new Response("Войдите при подключении к сети.", {
      status: 401,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if ([401, 403, 503].includes(response.status)) await forget();
  return response;
}
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    url.origin === self.location.origin &&
    event.request.method === "GET" &&
    url.pathname !== "/auth/login"
  ) {
    event.respondWith(load(event.request, url));
  }
});
