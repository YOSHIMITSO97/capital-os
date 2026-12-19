import { test, expect } from "@playwright/test";
for (const width of [320, 390, 1280]) {
  test("dashboard " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/#demo");
    await expect(page.locator("strong")).toHaveText("1 250 000 ₽");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.getByText("3М", { exact: true }).click();
    await expect(page.getByText("3М", { exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByLabel("Скрыть суммы").click();
    await expect(page.locator("strong")).toHaveText("•••••");
    await page.getByText("Финансы", { exact: true }).click();
    await expect(page.getByText("150 000 ₽")).toBeHidden();
    await page.getByLabel("Показать суммы").click();
    await expect(page.getByText("150 000 ₽")).toBeVisible();
    for (const name of ["Цели", "Рынки", "Ещё", "Действия"])
      await page.getByText(name, { exact: true }).click();
    const action = page.getByText("Оценить размер резерва");
    await action.click();
    await expect(action).toBeEnabled();
    await page.reload();
    await expect(action).toHaveAttribute("aria-pressed", "true");
  });
}
test("offline reload", async ({ page, context }) => {
  await page.goto("/#demo");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".notice")).toContainText("Ограниченный режим");
  await expect(page.locator("strong")).toHaveCount(0);
});
