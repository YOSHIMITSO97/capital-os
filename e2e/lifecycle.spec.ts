import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { once } from "node:events";

// Exercise the actual service worker over loopback. Browser route interception
// does not reliably see requests initiated by a service worker.
async function fixture(baseURL: string) {
  let mode: "ok" | "slow" | "hang" | "partial" | 401 | 403 | 503 = "ok";
  let delay = 300;
  let authOnly = false;
  const server = createServer(async (req, res) => {
    const path = req.url!;
    const current = authOnly && !path.startsWith("/auth/") ? "ok" : mode;
    if (path !== "/sw.js") {
      if (current === "hang") return;
      if (current === "partial") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.write("<!doctype html>");
        return;
      }
      if (current === "slow" || typeof current === "number")
        await new Promise((r) => setTimeout(r, delay));
      if (typeof current === "number") {
        res.writeHead(current).end("Denied");
        return;
      }
    }
    if (path === "/auth/session" || path === "/auth/activity") {
      res
        .writeHead(204, { "X-Capital-Until": String(Date.now() + 600000) })
        .end();
      return;
    }
    try {
      const upstream = await fetch(new URL(path, baseURL));
      const data = Buffer.from(await upstream.arrayBuffer());
      res
        .writeHead(upstream.status, {
          "Content-Type": upstream.headers.get("content-type")!,
          "Cache-Control": "no-store",
          "X-Capital-Until": String(Date.now() + 600000),
          "X-Test-Mode": current,
        })
        .end(data);
    } catch {
      res.writeHead(502).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  return {
    origin: "http://127.0.0.1:" + addr.port,
    set(value: typeof mode, ms = 300, only = false) {
      delay = ms;
      authOnly = only;
      mode = value;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

test("early blur and background hide amounts until foreground verification", async ({
  page,
}) => {
  await page.goto("/#demo");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const amount = page.locator("strong");
  await expect(amount).toBeVisible();
  const synchronous = await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    return [
      document.querySelector<HTMLElement>("#root")!.inert,
      getComputedStyle(document.querySelector("strong")!).visibility,
    ];
  });
  expect(synchronous).toEqual([true, "hidden"]);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Экран скрыт")).toBeVisible();
  await expect(amount).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(amount).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(amount).toBeHidden();
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(amount).toBeVisible();
});

test("cold navigation with stale online flag, stalled headers and body, recovery", async ({
  page,
  context,
  baseURL,
}) => {
  test.setTimeout(55000);
  const app = await fixture(baseURL!);
  try {
    await context.addInitScript(() =>
      Object.defineProperty(navigator, "onLine", {
        value: true,
        configurable: true,
      }),
    );
    await page.goto(app.origin + "/#demo");
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.getByText("Оценить размер резерва").click();
    await expect(page.locator(".task[aria-pressed=true]:enabled")).toHaveCount(
      1,
    );
    await page.close();
    const cold = await context.newPage();
    app.set("hang");
    await cold.goto(app.origin + "/#demo", { timeout: 16000 });
    await expect(cold.locator(".connection")).toContainText(
      "Ограниченный режим",
      { timeout: 9000 },
    );
    await expect(cold.locator("strong")).toHaveCount(0);
    app.set("partial");
    await cold.reload({ timeout: 16000 });
    await expect(cold.locator(".notice")).toContainText("Ограниченный режим", {
      timeout: 9000,
    });
    await expect(cold.locator("strong")).toHaveCount(0);
    app.set("slow");
    const recovered = await cold.reload();
    expect(recovered?.headers()["x-test-mode"]).toBe("slow");
    await expect(cold.locator(".task[aria-pressed=true]")).toHaveCount(1);
  } finally {
    app.close();
  }
});

for (const code of [401, 403, 503] as const) {
  test(
    "delayed HTTP " + code + " beats cached shell",
    async ({ page, baseURL }) => {
      const app = await fixture(baseURL!);
      try {
        await page.goto(app.origin + "/#demo");
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        app.set(code);
        const r = await page.reload();
        expect(r?.status()).toBe(code);
        await expect(page.locator("body")).toHaveText("Denied");
        await expect(page.locator("strong")).toHaveCount(0);
      } finally {
        app.close();
      }
    },
  );
}
test("missing cache shows a retry screen instead of an empty document", async ({
  page,
  context,
}) => {
  await page.goto("/#demo");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(async () => {
    for (const name of await caches.keys())
      if (name.startsWith("capital-staging-")) await caches.delete(name);
  });
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Повторить загрузку" }),
  ).toBeVisible();
  await expect(page.locator("strong")).toHaveCount(0);
  await context.setOffline(false);
  await page.getByRole("link", { name: "Повторить загрузку" }).click();
  await expect(page.getByText("Настройка защиты")).toBeVisible();
});

test("HTML offers recovery even when the offline JS bundle is missing", async ({
  page,
  context,
}) => {
  await page.goto("/#demo");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  // The cache also contains optional lazy modules. Their order depends on
  // content hashes. Exercise a missing boot module on every build.
  const entry = await page.locator('script[type="module"][src]').evaluate(
    (node: HTMLScriptElement) => new URL(node.src).pathname,
  );
  expect(entry).toMatch(/^\/assets\/.*\.js$/);
  const removed = await page.evaluate(async (entryPath) => {
    let count = 0;
    for (const name of await caches.keys()) {
      if (!name.startsWith("capital-staging-")) continue;
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname !== entryPath) continue;
        if (!(await cache.delete(request)) || (await cache.match(request)))
          throw Error("Failed to remove the boot module");
        count++;
      }
    }
    return count > 0;
  }, entry);
  expect(removed).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Повторить загрузку" }),
  ).toBeVisible();
  await expect(page.locator("strong")).toHaveCount(0);
});

// Observe inserted nodes as well as the final state. A single intermediate
// Dashboard mount would already let the app read the demo database.
for (const [code, label] of [
  [401, "Требуется вход"],
  [403, "Доступ запрещён"],
  [503, "Сервер недоступен"],
] as const) {
  test(
    "session " + code + " before, at and after deadline never mounts Dashboard",
    async ({ page, baseURL }) => {
      test.setTimeout(50000);
      const app = await fixture(baseURL!);
      try {
        await page.goto(app.origin + "/#demo");
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await expect(page.locator("strong")).toBeVisible();
        await page.addInitScript(() => {
          new MutationObserver((records) => {
            for (const record of records)
              for (const node of Array.from(record.addedNodes))
                if (
                  node instanceof Element &&
                  (node.matches("strong,.task") ||
                    node.querySelector("strong,.task"))
                )
                  document.documentElement.dataset.exposed = "yes";
          }).observe(document, { childList: true, subtree: true });
        });
        for (const delay of [300, 4000, 5200]) {
          app.set(code, delay, delay <= 4000);
          await page.reload();
          if (delay > 4000)
            await expect(page.locator(".notice")).toContainText(
              "Ограниченный режим",
              { timeout: 5500 },
            );
          await expect(page.locator(".connection")).toContainText(label, {
            timeout: 8500,
          });
          await expect(page.locator("html")).not.toHaveAttribute(
            "data-exposed",
            "yes",
          );
          await expect(page.locator("strong")).toHaveCount(0);
        }
      } finally {
        app.close();
      }
    },
  );
}

test("late success stays restricted, manual recovery, revocation on reconnect and manual privacy resume", async ({
  page,
  baseURL,
  context,
}) => {
  const app = await fixture(baseURL!);
  try {
    app.set("slow", 4800, true);
    await page.goto(app.origin + "/#demo");
    await expect(page.locator(".connection")).toContainText("Подключение");
    await expect(page.locator(".notice")).toContainText("Ограниченный режим", {
      timeout: 7500,
    });
    await page.waitForTimeout(1100);
    await expect(page.locator("strong")).toHaveCount(0);
    app.set("slow", 350, true);
    await page.getByText("Повторить подключение").click();
    await expect(page.locator(".connection")).toContainText("Подключение");
    await expect(
      page.getByText("Соединение восстановлено", { exact: false }),
    ).toHaveCount(1);
    await expect(page.locator(".notice")).toHaveCount(0);
    await expect(page.locator("strong")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.getByText("Вернуться в приложение").click();
    await expect(page.locator(".connection")).toContainText("В сети");
    await context.setOffline(true);
    await expect(page.locator(".notice")).toHaveCount(1);
    app.set(401, 500, true);
    await context.setOffline(false);
    await expect(page.locator(".connection")).toContainText("Требуется вход");
    await expect(page.locator("strong")).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Войти в аккаунт" }),
    ).toBeVisible();
  } finally {
    app.close();
  }
});

test("pending logout survives restart and cannot be bypassed by focus or online", async ({
  page,
  context,
}) => {
  await page.goto("/#demo");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await expect(page.locator("strong")).toBeVisible();
  await context.setOffline(true);
  await page.getByText("Выйти из аккаунта").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("alert")).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  // Vite has no logout endpoint, so pending must remain locked.
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator("strong")).toHaveCount(0);
});
