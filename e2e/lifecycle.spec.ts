import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { once } from "node:events";

// Exercise the actual service worker over loopback. Browser route interception
// does not reliably see requests initiated by a service worker.
async function fixture(baseURL: string) {
  let mode: "ok" | "slow" | "hang" | "partial" | 401 | 403 | 503 = "ok";
  const server = createServer(async (req, res) => {
    const path = req.url!;
    const current = mode;
    if (path !== "/sw.js") {
      if (current === "hang") return;
      if (current === "partial") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.write("<!doctype html>");
        return;
      }
      if (current === "slow" || typeof current === "number")
        await new Promise((r) => setTimeout(r, 300));
      if (typeof current === "number") {
        res.writeHead(current).end("Denied");
        return;
      }
    }
    if (path === "/auth/session") {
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
    set(value: typeof mode) {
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
  await page.goto("/");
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
    await page.goto(app.origin);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.getByText("Оценить размер резерва").click();
    await expect(page.locator(".task[aria-pressed=true]:enabled")).toHaveCount(
      1,
    );
    await page.close();
    const cold = await context.newPage();
    app.set("hang");
    await cold.goto(app.origin, { timeout: 16000 });
    await expect(cold.locator(".task[aria-pressed=true]")).toHaveCount(1);
    await expect(cold.locator("strong")).toBeVisible();
    app.set("partial");
    await cold.reload({ timeout: 16000 });
    await expect(cold.locator("strong")).toBeVisible();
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
        await page.goto(app.origin);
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
  await page.goto("/");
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
  await expect(page.locator("strong")).toBeVisible();
});

test("HTML offers recovery even when the offline JS bundle is missing", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const removed = await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      if (!name.startsWith("capital-staging-")) continue;
      const cache = await caches.open(name);
      const js = (await cache.keys()).find((r) =>
        /^\/assets\/.*\.js$/.test(new URL(r.url).pathname),
      );
      if (js) return cache.delete(js);
    }
    return false;
  });
  expect(removed).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Повторить загрузку" }),
  ).toBeVisible();
  await expect(page.locator("strong")).toHaveCount(0);
});
