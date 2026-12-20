import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdir } from "node:fs/promises";
import { unstable_dev } from "wrangler";
import { chromium, webkit } from "@playwright/test";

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
async function start(t, vars, engine = chromium) {
  const server = await unstable_dev("scripts/local-worker.js", {
    config: "scripts/wrangler.local.jsonc",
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
  const browser = await engine.launch(engine === webkit ? {} : {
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
        await api.post("/__fixture/session", {
          form: { password },
          headers: { Origin: "https://another.invalid" },
        })
      ).status(),
      403,
    );
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.goto("/");
    assert.equal(await page.getByLabel("Пароль владельца").count(),0);
    assert.equal((await api.post("/auth/login",{headers,form:{password},maxRedirects:0})).status(),410);
    assert.equal((await api.get("/auth/session")).status(),401);
    assert.equal((await api.post("/__fixture/session",{headers,form:{password},maxRedirects:0})).status(),303);
    await page.goto("/");
    await page.getByText("Настройка защиты").waitFor();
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
    // Exercise retained demo IDs only in the local fixture.
    await page.goto("/#demo");
    await page.reload();
    await page.locator("strong").waitFor();
    const action = page.getByText("Оценить размер резерва");
    await action.click();
    await page.locator('.task[aria-pressed="true"]:enabled').waitFor();
    await context.setOffline(true);
    await page.reload();
    await page.locator(".notice").waitFor();
    assert.equal(await page.locator("strong").count(), 0);
    await page.getByText("Выйти из аккаунта").click();
    await page.getByRole("alert").waitFor();
    await context.setOffline(false);
    await page.getByText("Единый вход ещё не подключён").waitFor();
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
    // Logout removes credentials and shell caches but preserves the demo IDs.
    const retained = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("capital-staging-demo");
          req.onsuccess = () => {
            const db = req.result;
            const read = db
              .transaction("actions")
              .objectStore("actions")
              .get("done-v1");
            read.onsuccess = () => resolve(read.result);
            read.onerror = () => reject(read.error);
            db.close();
          };
          req.onerror = () => reject(req.error);
        }),
    );
    assert.deepEqual(retained, ["reserve"]);
    for (let i = 0; i < 5; i++)
      assert.equal(
        (
          await api.post("/__fixture/session", {
            headers,
            form: { password: random() },
          })
        ).status(),
        401,
      );
    const limited = await api.post("/__fixture/session", {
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
    const login = await api.post("/__fixture/session", {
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
    await page.getByText("Настройка защиты").waitFor();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.clearCookies();
    const response = await page.reload();
    assert.equal(response.status(), 401);
    await page.getByText("Единый вход ещё не подключён").waitFor();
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
    const login = await api.post("/__fixture/session", {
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

test("fixed production HTTPS origin rejects aliases irrespective of supplied headers", async () => {
  const { isOwnerOrigin } = await import("../worker/origin.js");
  const host = "capital-os-dev.danyatalipov97.workers.dev";
  const canonical = "https://" + host;
  assert.ok(isOwnerOrigin(new Request(canonical + "/")));
  assert.ok(
    isOwnerOrigin(
      new Request(canonical + ":443/index.html", { headers: { Host: host } }),
    ),
  );
  assert.ok(
    !isOwnerOrigin(
      new Request(canonical, { headers: { Host: "other.invalid" } }),
    ),
  );
  for (const alternative of [
    "http://" + host,
    "https://" + host + ":8443",
    "https://" + host + ".",
    "https://preview-" + host,
    "https://" + host + ".invalid",
    "https://127.0.0.1",
    "https://localhost",
    "https://other.invalid",
  ]) {
    for (const path of [
      ...paths,
      "/auth/login",
      "/auth/session",
      "/auth/logout",
    ]) {
      const request = new Request(alternative + path, {
        headers: {
          Host: host,
          Origin: canonical,
          "X-Forwarded-Host": host,
          Forwarded: "host=" + host,
        },
      });
      assert.equal(isOwnerOrigin(request), false, alternative + path);
    }
  }
});

test(
  "alternative Host gets no login form, assets or API even with a valid session",
  { timeout: 30000 },
  async (t) => {
    const password = random();
    const { api, baseURL } = await start(t, { OWNER_PASSWORD: password });
    const headers = {
      Host: "other.invalid",
      "X-Forwarded-Host": "capital-os-dev.danyatalipov97.workers.dev",
    };
    async function rejectAlias() {
      for (const path of [...paths, "/auth/login", "/auth/session"]) {
        const response = await api.get(path, { headers, maxRedirects: 0 });
        assert.equal(response.status(), 403, path);
        assert.equal((await response.body()).length, 0);
      }
    }
    await rejectAlias();
    const login = await api.post("/__fixture/session", {
      form: { password },
      headers: { Origin: baseURL },
      maxRedirects: 0,
    });
    assert.equal(login.status(), 303);
    assert.equal((await api.get("/auth/session")).status(), 204);
    await rejectAlias();
    for (const path of ["/auth/login", "/auth/logout"]) {
      const response = await api.post(path, {
        headers: { ...headers, Origin: baseURL },
        form: { password },
        maxRedirects: 0,
      });
      assert.equal(response.status(), 403);
    }
    assert.equal((await api.get("/auth/session")).status(), 204);
  },
);

test(
  "HSTS, idle window, origin checks and authenticated global revocation",
  { timeout: 30000 },
  async (t) => {
    const password = random();
    const { api, baseURL, context } = await start(t, {
      OWNER_PASSWORD: password,
    });
    const headers = { Origin: baseURL };
    function secure(r, status) {
      assert.equal(r.status(), status);
      const h = r.headers();
      assert.equal(h["strict-transport-security"], "max-age=300");
      assert.equal(h["x-frame-options"], "DENY");
      assert.equal(h["cross-origin-opener-policy"], "same-origin");
      assert.match(h["permissions-policy"], /camera=\(\)/);
      assert.match(h["cache-control"], /no-store/);
    }
    secure(await api.get("/"), 401);
    secure(await api.post("/auth/logout-all", { headers }), 401);
    const login = () =>
      api.post("/__fixture/session", { headers, form: { password }, maxRedirects: 0 });
    secure(await login(), 303);
    const first = (await context.cookies())[0];
    secure(await login(), 303);
    secure(await api.get("/sw.js"), 200);
    for (const path of ["/auth/logout-all", "/auth/activity"]) {
      secure(await api.get(path), 405);
      secure(await api.post(path), 403);
    }
    const activity = await api.post("/auth/activity", { headers });
    secure(activity, 204);
    const left = Number(activity.headers()["x-capital-until"]) - Date.now();
    assert.ok(left > 1790000 && left <= 1801000);
    const prior = () =>
      api.get("/auth/session", {
        headers: { Cookie: first.name + "=" + first.value },
      });
    secure(await prior(), 204);
    secure(await api.post("/auth/logout-all", { headers }), 204);
    secure(await prior(), 401);
    secure(await api.get("/auth/session"), 401);
  },
);

test(
  "owner can revoke other browsers from the setup screen",
  { timeout: 30000 },
  async (t) => {
    const password = random();
    const { api, baseURL, context } = await start(t, {
      OWNER_PASSWORD: password,
    });
    const headers = { Origin: baseURL };
    const login = () =>
      api.post("/__fixture/session", { headers, form: { password }, maxRedirects: 0 });
    await login();
    const prior = (await context.cookies())[0];
    await login();
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    await page.goto("/");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.getByText("Выйти на всех устройствах").waitFor();
    const touched = page.waitForResponse(
      (r) => r.url().endsWith("/auth/activity") && r.status() === 204,
    );
    await page.getByRole("button", { name: "Создать", exact: true }).click();
    await touched;
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByText("Выйти на всех устройствах").click();
    await page.getByText("Единый вход ещё не подключён").waitFor();
    assert.equal(
      (
        await api.get("/auth/session", {
          headers: { Cookie: prior.name + "=" + prior.value },
        })
      ).status(),
      401,
    );
  },
);

test(
  "encrypted CAS: requires session and origin, rejects plaintext, races and replays",
  { timeout: 30000 },
  async (t) => {
    const password = random();
    const { api, baseURL, context } = await start(t, {
      OWNER_PASSWORD: password,
    });
    const url = "/api/vault",
      headers = { Origin: baseURL };
    assert.equal((await api.get(url)).status(), 401);
    const login = () =>
      api.post("/__fixture/session", { headers, form: { password }, maxRedirects: 0 });
    await login();
    assert.equal((await api.get(url)).status(), 204);
    const b = (n) => randomBytes(n).toString("base64");
    const wrap = () => ({ iv: b(12), salt: b(16), data: b(48) });
    const packet = {
      format: 1,
      master: wrap(),
      rescue: wrap(),
      sealed: wrap(),
      payload: 1,
      revision: 1,
      device: crypto.randomUUID(),
      vault: crypto.randomUUID(),
      change: crypto.randomUUID(),
      date: new Date().toISOString(),
      tag: b(32),
    };
    const put = async (box, base = null) =>
      (
        await api.put(url, {
          headers,
          data: { base, baseTag: base ? packet.tag : null, box },
        })
      ).status();
    assert.equal(await put({ ...packet, note: "synthetic" }), 400);
    assert.equal(
      (await api.put(url, { data: { base: null, box: packet } })).status(),
      403,
    );
    assert.equal(await put(packet), 204);
    assert.equal(await put(packet), 204);
    const next = () => ({
      ...packet,
      change: crypto.randomUUID(),
      revision: 2,
      sealed: wrap(),
    });
    const a = next(),
      c = next();
    assert.deepEqual(
      (
        await Promise.all([put(a, packet.change), put(c, packet.change)])
      ).sort(),
      [204, 409],
    );
    const read = await api.get(url);
    assert.match(read.headers()["cache-control"], /no-store/);
    const current = await read.json();
    assert.ok([a.change, c.change].includes(current.change));
    assert.equal(await put(packet, current.change), 409);
    const large = { ...next(), revision: 3 };
    large.sealed.data = b(590000);
    assert.equal(await put(large, current.change), 204);
    assert.equal((await (await api.get(url)).json()).tag, large.tag);
    assert.equal(
      await put(
        { ...large, sealed: { ...large.sealed, data: b(601000) } },
        large.change,
      ),
      413,
    );
    await api.post("/auth/logout-all", { headers });
    assert.equal((await api.get(url)).status(), 401);
    assert.equal(await put(current, packet.change), 401);
    await context.clearCookies();
  },
);

test(
  "two independent devices reconcile offline edits with authenticated Worker without silent overwrite",
  { timeout: 80000 },
  async (t) => {
    const password = random(),
      phrase = random();
    const { api, baseURL, context } = await start(t, {
      OWNER_PASSWORD: password,
    });
    const laptop = await context
      .browser()
      .newContext({ baseURL, ignoreHTTPSErrors: true });
    const btn = (p, name) => p.getByRole("button", { name, exact: true });
    const wait = (p, text) =>
      p.locator(".sync-chip").filter({ hasText: text }).waitFor();
    const open = async (ctx) => {
      assert.equal(
        (
          await ctx.request.post("/__fixture/session", {
            form: { password },
            headers: { Origin: baseURL },
            maxRedirects: 0,
          })
        ).status(),
        303,
      );
      const p = await ctx.newPage();
      p.setDefaultTimeout(9500);
      p.on("dialog", (d) => d.accept());
      await p.goto("/");
      await p.waitForFunction(() => !!navigator.serviceWorker.controller);
      return p;
    };
    const unlock = async (p, restore = false) => {
      await p.getByLabel(restore ? "Мастер-фраза" : "Пароль", {exact:true}).fill(phrase);
      await btn(p, restore ? "Разблокировать" : "Войти").click();
    };
    const add = async (p, name) => {
      await btn(p, "Финансы").click();
      await btn(p, "Счета").click();
      await btn(p, "Добавить счёт").click();
      await p.getByLabel("Название").fill(name);
      await p.getByLabel("Начальный остаток").fill("100,01");
      await btn(p, "Сохранить").click();
      await p.getByText(name, { exact: true }).waitFor();
    };
    const a = await open(context);
    const connected = a.waitForResponse(r => r.url().endsWith("/auth/register-account") && r.status() === 204, {timeout:20000});
    await btn(a, "Создать").click();
    await a.getByLabel("Мастер-фраза").fill(phrase);
    await a.getByLabel("Повторите фразу").fill(phrase);
    await a.getByLabel("Я сохранил").check();
    await btn(a, "Создать хранилище").click();
    await a.getByLabel("Показать суммы").click();
    await btn(a, "Цели").click();
    await btn(a, "Добавить квест").click();
    await a.getByLabel("Название квеста").fill("TestQuestSync");
    await a.locator('.questBoard [name="target"]').fill("10");
    await a.locator('.questBoard [name="deadline"]').fill("2090-10-10");
    await btn(a, "Сохранить квест").click();
    await a.getByText("TestQuestSync", {exact:true}).waitFor();
    await add(a, "SyntheticFirst");
    await wait(a, "Синхронизировано");
    const cipher = await (await api.get("/api/vault")).text();
    assert.ok(!cipher.includes("SyntheticFirst") && !cipher.includes(phrase));
    await connected;
    const b = await laptop.newPage();
    b.setDefaultTimeout(15000);
    b.on("dialog", d => d.accept());
    await b.goto("/");
    await unlock(b);
    await b.waitForFunction(() => !!navigator.serviceWorker.controller);
    await b.getByLabel("Показать суммы").click();
    await b.getByText("100,01 ₽", { exact: true }).first().waitFor();
    await context.setOffline(true);
    await a.getByText("Офлайн", { exact: false }).first().waitFor();
    await unlock(a);
    const updateQuest = async (p, value) => {
      await btn(p, "Цели").click();
      await btn(p, "Изменить квест").click();
      await p.locator('.questBoard [name="actual"]').fill(value);
      await btn(p, "Сохранить квест").click();
      await p.locator(".questBoard").getByText(value+"0%", {exact:true}).waitFor();
    };
    await updateQuest(a, "2");
    await updateQuest(b, "5");
    await add(a, "DeviceA");
    await add(b, "DeviceB");
    await wait(b, "Синхронизировано");
    const before = await (await laptop.request.get("/api/vault")).text();
    await context.setOffline(false);
    await a.getByRole("button", { name: "Войти", exact: true }).waitFor();
    await unlock(a);
    await wait(a, "Конфликт");
    await btn(a, "Цели").click();
    await a.locator(".questBoard").getByText("20%", {exact:true}).waitFor();
    assert.ok(!before.includes("TestQuestSync"));
    assert.equal(await (await api.get("/api/vault")).text(), before);
    await btn(a, "Финансы").click();
    await btn(a, "Счета").click();
    await a.getByText("DeviceA").waitFor();
    await btn(a, "Ещё").click();
    await btn(a, "Копии").click();
    const file = a.waitForEvent("download");
    await btn(a, "Скачать копию").click();
    await a
      .getByLabel("Проверить сохранённый файл")
      .setInputFiles(await (await file).path());
    await a.getByText("Целостность копии подтверждена").waitFor();
    await a.locator(".sync-chip").click();
    await a.getByLabel("Фраза серверной версии").fill(phrase);
    await btn(a, "Принять серверную версию").click();
    await wait(a, "Синхронизировано");
    await btn(a, "Финансы").click();
    await btn(a, "Счета").click();
    await a.getByText("DeviceB").waitFor();
    await btn(a, "Цели").click();
    await a.locator(".questBoard").getByText("50%", {exact:true}).waitFor();
    await context.setOffline(true);
    await a.getByRole("button", { name: "Войти", exact: true }).waitFor();
    await unlock(a);
    await add(a, "DeviceA2");
    await context.setOffline(false);
    await a.getByRole("button", { name: "Войти", exact: true }).waitFor();
    await unlock(a);
    await wait(a, "Синхронизировано");
    await b.locator(".sync-chip").click();
    await btn(b, "Синхронизировать").click();
    await wait(b, "Синхронизировано");
    await btn(b, "Финансы").click();
    await btn(b, "Счета").click();
    await b.getByText("DeviceA2").waitFor();
    await laptop.request.post("/auth/logout-all", {
      headers: { Origin: baseURL },
    });
    await a.locator(".sync-chip").click();
    await btn(a, "Синхронизировать").click();
    await a.getByText("Требуется вход", { exact: false }).first().waitFor();
    assert.equal(await a.getByText("DeviceB").count(), 0);
    await laptop.close();
  },
);

test("immutable segments and atomic publication survive interrupted staging", async (t) => {
  const password = random();
  const { api, baseURL } = await start(t, { OWNER_PASSWORD: password });
  const headers = { Origin: baseURL };
  const wrap = () => ({
    iv: randomBytes(12).toString("base64"),
    salt: randomBytes(16).toString("base64"),
    data: randomBytes(48).toString("base64"),
  });
  const chunk = wrap();
  const hash = Buffer.from(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(chunk)),
    ),
  ).toString("hex");
  const url = "/api/vault",
    part = url + "/v1/" + hash;
  const box = {
    format: 1,
    master: wrap(),
    rescue: wrap(),
    sealed: wrap(),
    payload: 1,
    revision: 1,
    device: crypto.randomUUID(),
    vault: crypto.randomUUID(),
    change: crypto.randomUUID(),
    date: new Date().toISOString(),
    tag: randomBytes(32).toString("base64"),
    refs: [hash],
  };
  const commit = async () =>
    (
      await api.put(url, { headers, data: { box, base: null, baseTag: null } })
    ).status();
  assert.equal((await api.get(part)).status(), 401);
  assert.equal((await api.put(part, { headers, data: chunk })).status(), 401);
  await api.post("/__fixture/session", {
    headers,
    form: { password },
    maxRedirects: 0,
  });
  assert.equal(await commit(), 412);
  assert.equal((await api.put(part, { data: chunk })).status(), 403);
  assert.equal((await api.put(part, { headers, data: wrap() })).status(), 400);
  for (let i = 0; i < 2; i++)
    assert.equal((await api.put(part, { headers, data: chunk })).status(), 204);
  assert.equal((await api.get(url)).status(), 204);
  assert.equal(await commit(), 204);
  assert.equal(await commit(), 204);
  assert.deepEqual(await (await api.get(part)).json(), chunk);
  const next = {
    ...box,
    change: crypto.randomUUID(),
    revision: 2,
    refs: ["f".repeat(64)],
  };
  assert.equal(
    (
      await api.put(url, {
        headers,
        data: { box: next, base: box.change, baseTag: box.tag },
      })
    ).status(),
    412,
  );
  assert.deepEqual(await (await api.get(url)).json(), box);
});

for (const engine of [chromium, webkit]) {
  test(`${engine.name()} returning browser unlocks with master phrase only`, async (t) => {
  const password = random(),
    phrase = random();
  const { context, baseURL } = await start(t, { OWNER_PASSWORD: password, TEST_LEGACY_ACCOUNT: "1" }, engine);
  const p = await context.newPage();
  p.setDefaultTimeout(7000);
  p.on("dialog", (d) => d.accept());
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const login = async () => {
    await p.goto("/auth/login?activate=1");
    assert.equal(await p.getByLabel("Пароль владельца").count(),0);
    assert.equal((await context.request.post("/__fixture/session", {
      headers:{Origin:baseURL},form:{password},maxRedirects:0,
    })).status(),303);
    await p.goto("/");
  };
  await login();
  await click("Создать");
  await p.getByLabel("Мастер-фраза").fill(phrase);
  await p.getByLabel("Повторите фразу").fill(phrase);
  await p.getByLabel("Я сохранил").check();
  const backupKey = await p.locator(".recovery code").innerText();
  // Simulate an existing paired vault created before account registration.
  await context.addCookies([{name:"legacy_fixture",value:"1",url:baseURL}]);
  const skipped = p.waitForResponse(r => r.url().endsWith("/auth/register-account"), {timeout:20000});
  await click("Создать хранилище");
  await p.getByLabel("Показать суммы").click();
  await click("Финансы");
  await click("Счета");
  await click("Добавить счёт");
  await p.getByLabel("Название").fill("Synthetic");
  await p.getByLabel("Начальный остаток").fill("845");
  await click("Сохранить");
  await p.getByText("Synthetic", { exact: true }).waitFor();
  await p
    .locator(".sync-chip")
    .filter({ hasText: "Синхронизировано" })
    .waitFor();
  assert.equal((await skipped).status(),503);
  await context.clearCookies({name:"legacy_fixture"});
  const prior = await context.browser().newContext({baseURL,ignoreHTTPSErrors:true});
  const old = await prior.newPage();
  await old.goto("/");
  await old.getByText("Единый вход ещё не подключён").waitFor({timeout:8000});
  assert.equal(await old.locator("input[type=password]").count(),0);
  await old.getByText("Восстановить доступ").click();
  await old.getByText(/Резервный ключ ещё не подключён/).waitFor({timeout:8000});
  assert.equal(await old.getByLabel("Пароль владельца").count(),0);
  await prior.close();
  await context.clearCookies({name:"__Host-capital"});
  await p.reload();
  const registered = p.waitForResponse(r=>r.url().endsWith("/auth/register-account"),{timeout:15000});
  await p.getByLabel("Пароль",{exact:true}).fill(phrase);
  await click("Войти");
  assert.equal((await registered).status(),204);
  await p.locator(".plot strong").filter({hasText:/845/}).first().waitFor();
  const fresh = await context.browser().newContext({baseURL, ignoreHTTPSErrors:true});
  const q = await fresh.newPage();
  q.setDefaultTimeout(15000);
  const errors = [];
  q.on("pageerror", e => errors.push(e.message));
  q.on("request", r => {
    if ((r.postData() || "").includes(phrase) || JSON.stringify(r.headers()).includes(phrase) || r.url().includes(encodeURIComponent(phrase)))
      errors.push("Password left browser");
  });
  await q.goto("/");
  assert.equal(await q.getByLabel("Пароль владельца").count(), 0);
  assert.equal(await q.locator("input[type=password]").count(), 1);
  const account = q.getByLabel("Пароль", {exact:true});
  await account.fill(random());
  await q.getByRole("button", {name:"Войти"}).click();
  await q.getByText(/Проверьте логин owner/).waitFor();
  assert.equal((await fresh.request.get("/api/vault")).status(), 401);
  await account.fill(phrase);
  await q.evaluate(() => {
    window.secondForm=false;
    new MutationObserver(() => {
      if(document.querySelector(".welcome, .signIn, .accessOptions")) window.secondForm=true;
    }).observe(document, {subtree:true, childList:true});
  });
  const authorized = q.waitForResponse(r => r.url().endsWith("/auth/account"));
  await q.getByRole("button", {name:"Войти"}).click();
  assert.equal((await authorized).status(),204);
  try {
    await q.getByLabel("Показать суммы").click();
    await q.locator(".plot strong").filter({hasText:/845/}).first().waitFor();
  } catch (e) {
    throw Error(JSON.stringify(errors)+" "+(await q.locator("body").innerText()).slice(0,320)+" "+e.message);
  }
  assert.deepEqual(errors, []);
  await q.waitForFunction(() => [...document.querySelectorAll(".plot strong")].some(el => /845/.test(el.innerText)));
  assert.match(await q.locator(".plot strong").first().textContent(), /845/);
  assert.equal(await q.evaluate(() => window.secondForm),false);
  assert.equal(await q.locator("input[type=password]").count(),0);
  await fresh.close();
  await click("Ещё");
  await click("Безопасность");
  await p.getByText("Резервный ключ для нового устройства").click();
  await p.getByLabel("Сохранённый резервный ключ").fill(random());
  await click("Подключить резервный ключ");
  await p.getByText("Ключ не подходит к текущему журналу.").waitFor();
  const registration = p.waitForResponse(r=>r.url().endsWith("/auth/register-recovery"),{timeout:15000});
  await p.getByLabel("Сохранённый резервный ключ").fill(backupKey);
  await click("Подключить резервный ключ");
  assert.equal((await registration).status(),204);
  await p.getByText("Резервный ключ подключён для входа с нового устройства.").waitFor();
  const recovered=await context.browser().newContext({baseURL,ignoreHTTPSErrors:true});
  const restorePage=await recovered.newPage();
  restorePage.setDefaultTimeout(15000);
  restorePage.on("request",r=>{
    if (JSON.stringify(r.headers()).includes(backupKey) || (r.postData()||"").includes(backupKey)
        || r.url().includes(encodeURIComponent(backupKey))) errors.push("Recovery key left browser");
  });
  await restorePage.goto("/");
  await restorePage.getByText("Восстановить доступ").click();
  const codeField=restorePage.getByLabel("Ключ восстановления",{exact:true});
  await codeField.fill(random());
  await restorePage.getByRole("button",{name:"Открыть журнал"}).click();
  await restorePage.getByText("Проверьте ключ восстановления.").waitFor();
  assert.equal((await recovered.request.get("/api/vault")).status(),401);
  await codeField.fill(backupKey);
  await restorePage.getByRole("button",{name:"Открыть журнал"}).click();
  await restorePage.getByText(/Журнал открыт ключом/).waitFor();
  await restorePage.getByLabel("Показать суммы").click();
  await restorePage.getByRole("button",{name:"Главная",exact:true}).click();
  await restorePage.locator(".plot strong").filter({hasText:/845/}).first().waitFor();
  assert.deepEqual(errors,[]);
  await recovered.close();
  await click("Заблокировать");
  await p.getByLabel("Пароль", {exact:true}).waitFor();
  const cookies = await context.cookies();
  assert.ok(cookies.some(c => c.name === "__Host-capital-shell" && c.httpOnly && c.secure));
  await context.clearCookies({ name: "__Host-capital" });
  assert.equal((await context.request.get("/api/vault")).status(), 401);
  assert.equal((await context.request.post("/auth/resume", {
    headers: { Origin: baseURL, "X-Capital-Proof": random() },
  })).status(), 401);
  const jump = await context.request.get("/auth/login", { maxRedirects: 0 });
  assert.equal(jump.status(), 303);
  assert.equal(jump.headers().location, "/");
  await p.goto("/auth/login");
  await p.getByLabel("Пароль", {exact:true}).waitFor();
  assert.equal(await p.locator("input[type=password]").count(), 1);
  assert.equal(await p.locator(".privateHome, .accessOptions, .shortcuts").count(), 0);
  assert.equal(await p.getByLabel("Логин").inputValue(), "owner");
  assert.equal(await p.getByLabel("Пароль владельца").count(), 0);
  assert.equal(await p.getByLabel("Пароль приложения").count(), 0);
  await p.getByLabel("Пароль", {exact:true}).fill(random());
  await click("Войти");
  await p.getByRole("alert").first().waitFor();
  assert.equal((await context.request.get("/api/vault")).status(), 401);
  await p.getByLabel("Пароль", {exact:true}).fill(phrase);
  await click("Войти");
  await p.locator(".plot strong").first().waitFor();
  assert.match(await p.locator(".plot strong").first().innerText(), /845/);
  assert.equal((await context.request.get("/api/vault")).status(), 200);
  assert.equal((await context.request.post("/auth/logout-all", {
    headers: { Origin: baseURL },
  })).status(), 204);
  assert.equal((await context.request.get("/")).status(), 401);
});
}
