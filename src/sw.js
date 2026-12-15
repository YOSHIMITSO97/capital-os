import { clientsClaim, setCacheNameDetails } from "workbox-core";
import {
  precache,
  matchPrecache,
  cleanupOutdatedCaches,
} from "workbox-precaching";

setCacheNameDetails({ prefix: "capital-staging" });
// Install the shell, but do not register Workbox's cache-first fetch route.
precache(self.__WB_MANIFEST);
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
    if (url.pathname.startsWith("/auth/")) return Response.error();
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
  if (response.status === 401 || response.status === 503) await forget();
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
