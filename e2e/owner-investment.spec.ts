import { test, expect } from "@playwright/test";

// Synthetic prices on a manual account. No quote service, no broker requests.
test("Signature · покупка, переоценка, частичная продажа, комиссия и дивиденды", async ({
  page,
}) => {
  test.setTimeout(110000);
  const phrase = "Synthetic investment owner 425";
  const btn = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const tab = async (name: string, value: string) => {
    await page
      .locator("nav")
      .getByRole("button", { name, exact: true })
      .click();
    await expect(page.locator(".sum")).toHaveText(value + " ₽");
  };
  const submitCapture = async (text: string) => {
    await btn("CAPITAL Capture").click();
    await page.getByLabel("Описание финансов").fill(text);
    await btn("Разобрать").click();
    await page.locator(".impact").first().waitFor();
    for (const check of await page.getByLabel(/Проверил сумму/).all())
      await check.check();
    await btn("Подтвердить и сохранить").click();
    await page.getByText("История импорта").first().waitFor();
  };
  const instrument = async () => {
    await btn("Распределение активов").click();
    await expect(page.locator(".holding")).toHaveCount(1);
    await page.locator(".holding > summary").click();
    await btn("Открыть карточку · сегодня").click();
  };
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await btn("Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await btn("Создать хранилище").click();
  await btn("Показать суммы").click();
  await btn("Включить Signature 2.2 и Capture").click();
  await submitCapture("На счёте Альфа-Банка 10 000 рублей");
  await tab("Обзор", "10.000");
  await tab("Портфель", "0");
  await btn("Распределение активов").click();
  await btn("Каталог").click();
  await page.getByLabel("Найти актив").fill("LKOH");
  await page.locator(".assetPick").click();
  await btn("Покупка").click();
  await page.getByLabel("Количество", { exact: true }).fill("3");
  await page.getByLabel("Цена за единицу").fill("1000");
  await btn("Добавить в портфель").click();
  await expect(page.locator(".invest .hero strong")).toHaveText("3 000 ₽");
  await tab("Обзор", "10.000");
  await tab("Финансы", "7.000");
  await tab("Портфель", "3.000");
  await instrument();
  await expect(page.locator(".desk")).toContainText("3 шт.");
  await page.getByLabel("Цена за единицу").fill("1100");
  await btn("Записать в журнал").click();
  await expect(page.locator(".invest .hero strong")).toHaveText("3 300 ₽");
  await tab("Обзор", "10.300");
  await submitCapture(
    "Продал 1 акцию Лукойла по 1200 рублей с комиссией 0,5%. Получил дивиденды 100 рублей.",
  );
  // Cash = 7,000 + 1,200 - 6 + 100. Remaining securities = 2 × 1,100.
  await tab("Финансы", "8.294");
  await tab("Обзор", "10.494");
  await tab("Портфель", "2.200");
  await instrument();
  await expect(page.locator(".desk")).toContainText("2 шт.");
});
