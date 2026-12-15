import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { once } from "node:events";

test("Workbox replaces cached HTML and retains IndexedDB on the same origin", async ({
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
    await page.goto(origin);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page).toHaveTitle("first CAPITAL OS");
    const action = page.getByText("Оценить размер резерва");
    await action.click();
    await expect(action).toBeEnabled();
    revision = "second";
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await page.waitForFunction(
      async () => !!(await navigator.serviceWorker.ready).waiting,
    );
    // Release the old controlled document before testing the new worker.
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(origin);
    await expect(reopened).toHaveTitle("second CAPITAL OS");
    await context.setOffline(true);
    await reopened.reload();
    await expect(reopened).toHaveTitle("second CAPITAL OS");
    await expect(reopened.getByText("Оценить размер резерва")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
