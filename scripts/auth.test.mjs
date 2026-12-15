import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdir } from "node:fs/promises";
import { unstable_dev } from "wrangler";
import { chromium } from "@playwright/test";

const random = () => randomBytes(32).toString("hex");
const paths = [
  "/",
  "/index.html",
  "/sw.js",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/registerSW.js",
  ...(await readdir("dist/assets")).map((n) => "/assets/" + n),
];
async function start(t, vars) {
  const server = await unstable_dev("worker/index.js", {
    config: "wrangler.jsonc",
    local: true,
    localProtocol: "https",
    ip: "127.0.0.1",
    port: 0,
    persist: false,
    envFiles: [],
    vars,
    logLevel: "error",
    experimental: {
      disableDevRegistry: true,
      disableExperimentalWarning: true,
      forceLocal: true,
      watch: false,
    },
  });
  t.after(() => server.stop());
  const browser = await chromium.launch({
    args: ["--ignore-certificate-errors"],
    executablePath: process.env.CHROMIUM_PATH,
  });
  t.after(() => browser.close());
  const baseURL = "https://127.0.0.1:" + server.port;
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  return { context, api: context.request, baseURL };
}

test("closed without secret", { timeout: 30000 }, async (t) => {
  const { api } = await start(t, {});
  for (const path of [...paths, "/auth/login"])
    assert.equal((await api.get(path)).status(), 503, path);
});
test(
  "owner session protects all Vite files and logout revokes it",
  { timeout: 45000 },
  async (t) => {
    const password = random();
    const { context, api, baseURL } = await start(t, {
      OWNER_PASSWORD: password,
    });
    const headers = { Origin: baseURL };
    for (const path of [
      ...paths,
      "/assets/../index.html?x=1",
      "/%69ndex.html",
      "/auth/session",
      "/missing",
    ]) {
      const response = await api.get(path, { maxRedirects: 0 });
      assert.equal(response.status(), 401, path);
      assert.ok(!(await response.text()).includes('id="root"'));
    }
    assert.equal((await api.head("/sw.js")).status(), 401);
    assert.equal(
      (
        await api.get(paths.at(-1), {
          headers: { Range: "bytes=0-4", Cookie: "__Host-capital=" + random() },
        })
      ).status(),
      401,
    );
    assert.equal(
      (
        await api.post("/auth/login", {
          form: { password },
          headers: { Origin: "https://another.invalid" },
        })
      ).status(),
      403,
    );
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.goto("/");
    await page.getByLabel("Пароль владельца").fill(password);
    await page.getByText("Войти", { exact: true }).click();
    await page.locator("strong").waitFor();
    const cookie = (await context.cookies()).find(
      (c) => c.name === "__Host-capital",
    );
    assert.ok(
      cookie?.secure &&
        cookie.httpOnly &&
        cookie.sameSite === "Strict" &&
        cookie.path === "/" &&
        cookie.expires > Date.now() / 1000,
    );
    assert.ok(
      !(await page.evaluate(() => document.cookie.includes("__Host-capital"))),
    );
    for (const path of paths) {
      const response = await api.get(path);
      assert.equal(response.status(), 200, path);
      assert.match(response.headers()["cache-control"], /no-store/);
    }
    assert.equal((await api.post("/auth/logout")).status(), 403);
    await page.waitForFunction(
      async () =>
        (await navigator.serviceWorker.getRegistration())?.active?.state ===
        "activated",
    );
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.reload();
    await context.setOffline(true);
    await page.reload();
    await page.locator("strong").waitFor();
    await page.getByText("Ещё", { exact: true }).click();
    await page.getByText("Выйти из аккаунта").click();
    await page.getByRole("alert").waitFor();
    await context.setOffline(false);
    await page.getByText("Выйти из аккаунта").click();
    await page.getByLabel("Пароль владельца").waitFor();
    assert.equal((await api.get("/auth/session")).status(), 401);
    assert.equal(
      (
        await api.get("/sw.js", {
          headers: { Cookie: cookie.name + "=" + cookie.value },
        })
      ).status(),
      401,
    );
    assert.ok(
      !(await page.evaluate(() => caches.keys())).some((k) =>
        k.startsWith("capital-staging-"),
      ),
    );
    for (let i = 0; i < 4; i++)
      assert.equal(
        (
          await api.post("/auth/login", {
            headers,
            form: { password: random() },
          })
        ).status(),
        401,
      );
    const limited = await api.post("/auth/login", {
      headers,
      form: { password },
    });
    assert.equal(limited.status(), 429);
    assert.ok(Number(limited.headers()["retry-after"]) > 0);
  },
);

test(
  "online denial wins over the installed PWA cache",
  { timeout: 30000 },
  async (t) => {
    const password = random();
    const { context, api, baseURL } = await start(t, {
      OWNER_PASSWORD: password,
    });
    const login = await api.post("/auth/login", {
      form: { password },
      headers: { Origin: baseURL },
      maxRedirects: 0,
    });
    assert.equal(login.status(), 303);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto("/");
    await page.waitForFunction(
      async () =>
        (await navigator.serviceWorker.getRegistration())?.active?.state ===
        "activated",
    );
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.reload();
    await page.locator("strong").waitFor();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.clearCookies();
    const response = await page.reload();
    assert.equal(response.status(), 401);
    await page.getByLabel("Пароль владельца").waitFor();
    assert.equal(await page.locator("strong").count(), 0);
    assert.ok(
      !(await page.evaluate(() => caches.keys())).some((k) =>
        k.startsWith("capital-staging-"),
      ),
    );
  },
);

test(
  "expired offline shell is denied and removed",
  { timeout: 30000 },
  async (t) => {
    const password = random();
    const { context, api, baseURL } = await start(t, {
      OWNER_PASSWORD: password,
    });
    const login = await api.post("/auth/login", {
      form: { password },
      headers: { Origin: baseURL },
      maxRedirects: 0,
    });
    assert.equal(login.status(), 303);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto("/");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    // Simulate an elapsed offline deadline without changing the server or device clock.
    const adjusted = await page.evaluate(async () => {
      for (const key of await caches.keys()) {
        if (!key.startsWith("capital-staging-")) continue;
        const cache = await caches.open(key);
        const index = (await cache.keys()).find(
          (r) => new URL(r.url).pathname === "/index.html",
        );
        if (!index) continue;
        const cached = await cache.match(index);
        const headers = new Headers(cached.headers);
        if (Number(headers.get("X-Capital-Until")) <= Date.now()) return false;
        headers.set("X-Capital-Until", String(Date.now() - 1000));
        await cache.put(index, new Response(cached.body, { headers }));
        return true;
      }
      return false;
    });
    assert.equal(adjusted, true);
    await context.setOffline(true);
    const response = await page.reload();
    assert.equal(response.status(), 401);
    assert.equal(await page.locator("strong").count(), 0);
    assert.ok(
      !(await page.evaluate(() => caches.keys())).some((k) =>
        k.startsWith("capital-staging-"),
      ),
    );
  },
);
