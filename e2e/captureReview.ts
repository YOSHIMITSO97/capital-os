import { expect, type Page } from "@playwright/test";
// Each synthetic fixture has explicit ruble amounts and known dates. An
// unexpected unresolved item must fail here rather than post a partial batch.
export async function reviewFixture(page: Page) {
  const ready = page.locator('.cap55stats [data-stat="1"] strong');
  await ready.waitFor();
  const next = page.locator(".cap55row[data-review=true]").first();
  const count = Number(
    await page.locator('.cap55stats [data-stat="2"] strong').innerText(),
  );
  for (let i = 0; i < count; i++) {
    await next.click();
    await page.getByLabel(/Проверил сумму/).check();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Готово", exact: true })
      .click();
  }
  await expect(page.locator('.cap55stats [data-stat="2"] strong')).toHaveText(
    "0",
  );
  await page.getByText("Влияние на журнал", { exact: true }).click();
  await page.locator(".impact").first().waitFor();
  return count;
}
