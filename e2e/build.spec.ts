import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

test("installed build identity is available offline on a narrow screen", async ({
  page,
  context,
}) => {
  const sha =
    process.env.VERCEL_GIT_COMMIT_SHA ||
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const version = readFileSync("VERSION", "utf8").trim();
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("strong")).toHaveCount(0);
  const about = page.getByRole("article", { name: "О приложении" });
  await expect(about).toBeVisible();
  await expect(about.locator("code")).toHaveText(sha.slice(0, 7));
  await expect(about).toContainText(version + " · закрытая альфа");
  const time = about.locator("time");
  const iso = await time.getAttribute("datetime");
  expect(new Date(iso!).toISOString()).toBe(iso);
  const local = new Date(Date.parse(iso!) + 10800000).toISOString();
  const [year, month, day] = local.slice(0, 10).split("-");
  await expect(time).toHaveText(
    `${day}.${month}.${year}, ${local.slice(11, 16)} МСК`,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
});
