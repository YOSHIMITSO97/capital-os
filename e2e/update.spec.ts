import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { once } from "node:events";

test("Workbox preserves IndexedDB through update and rollback on one origin", async ({
  page,
  context,
  baseURL,
}) => {
  // Isolate both revisions on one temporary origin without rewriting dist.
  let revision = "first";
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, baseURL);
      const response = await fetch(url);
      let body = Buffer.from(await response.arrayBuffer());
      if (url.pathname === "/sw.js") {
        body = Buffer.from(
          body
            .toString()
            .replace(
              /"revision":"[^"]+","url":"index.html"/,
              `"revision":"${revision}","url":"index.html"`,
            ),
        );
      }
      if (url.pathname === "/" || url.pathname === "/index.html") {
        body = Buffer.from(
          body.toString().replace("<title>", "<title>" + revision + " "),
        );
      }
      res.writeHead(response.status, {
        "Content-Type":
          response.headers.get("content-type") ?? "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Capital-Until": response.headers.get("X-Capital-Until")!,
      });
      res.end(body);
    } catch {
      res.writeHead(502).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Missing test port");
    const origin = "http://127.0.0.1:" + addr.port;
    await page.goto(origin+"/#demo");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page).toHaveTitle("first CAPITAL OS");
    const action = page.getByText("Оценить размер резерва");
    await action.click();
    await expect(action).toBeEnabled();
    let current = page;
    for (const next of ["second", "first"]) {
      revision = next;
      await current.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        await registration.update();
      });
      await current.waitForFunction(
        async () => !!(await navigator.serviceWorker.ready).waiting,
      );
      await current.close();
      current = await context.newPage();
      await current.goto(origin+"/#demo");
      await expect(current).toHaveTitle(next + " CAPITAL OS");
      await context.setOffline(true);
      await current.reload();
      await expect(current).toHaveTitle(next + " CAPITAL OS");
      await expect(current.locator(".notice")).toBeVisible();
      await expect(current.locator("strong")).toHaveCount(0);
      await context.setOffline(false);
      await current.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(current.getByText("Оценить размер резерва")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(current.locator("strong")).toHaveText("1 250 000 ₽");
      await context.setOffline(false);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
