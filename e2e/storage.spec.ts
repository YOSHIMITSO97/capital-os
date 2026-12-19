import { test, expect } from "@playwright/test";

// Browser-level checks use local preview, without production credentials.
// scripts/auth.test.mjs separately exercises the authenticated HTTPS Worker.
test("offline actions stay local to their origin and outside the app cache", async ({
  page,
  context,
}) => {
  await page.goto("/#demo");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const task = page.getByText("Оценить размер резерва");
  await task.click();
  await expect(task).toBeEnabled();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".connection")).toContainText("Офлайн");
  await expect(task).toHaveCount(0);
  await expect(page.locator("strong")).toHaveCount(0);
  const denied = await page.evaluate(async () => {
    return Promise.all(
      ["/auth/session", "/api/ledger", "/index.html?private=1"].map(
        async (path) => {
          try {
            return (await fetch(path)).ok;
          } catch {
            return false;
          }
        },
      ),
    );
  });
  expect(denied).toEqual([false, false, false]);
  const data = await page.evaluate(async () => {
    const keys = await caches.keys();
    const paths = [];
    for (const key of keys) {
      if (!key.startsWith("capital-staging-")) continue;
      const cache = await caches.open(key);
      for (const request of await cache.keys())
        paths.push(new URL(request.url).pathname);
    }
    return {
      paths,
      local: localStorage.length,
      session: sessionStorage.length,
    };
  });
  expect(data.paths).toContain("/index.html");
  for (const path of data.paths)
    expect(path).toMatch(
      /^\/(index\.html|registerSW\.js|manifest\.webmanifest|icon-\d+\.png|assets\/[\w.-]+\.(css|js|woff2))$/,
    );
  expect(data.local).toBe(0);
  expect(data.session).toBe(0);
  await context.setOffline(false);

  // Another origin in the same profile, served entirely by Playwright.
  const other = await context.newPage();
  await other.route("https://isolated.invalid/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Isolated</title>",
    }),
  );
  await other.goto("https://isolated.invalid/");
  const separate = await other.evaluate(async () => {
    const empty = await new Promise<boolean>((resolve, reject) => {
      const req = indexedDB.open("capital-staging-demo");
      req.onupgradeneeded = () => {
        req.transaction?.abort();
        resolve(true);
      };
      req.onsuccess = () => {
        req.result.close();
        resolve(false);
      };
      req.onerror = () => reject(req.error);
    });
    return { empty, caches: await caches.keys() };
  });
  expect(separate).toEqual({ empty: true, caches: [] });
  await other.close();
  await page.reload();
  await expect(task).toHaveAttribute("aria-pressed", "true");
});

test("hide immediately on pagehide, restore demo on pageshow", async ({
  page,
}) => {
  await page.goto("/#demo");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect(page.locator("#root")).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.locator("strong")).toBeVisible();
});
