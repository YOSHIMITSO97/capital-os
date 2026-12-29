import { reviewFixture } from "./captureReview";
import { test, expect } from "@playwright/test";
test("Signature · единая шапка, пакет, настройка, локальная операция и возврат", async ({
  page,
  context,
}) => {
  test.setTimeout(155000);
  const btn = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const tab = (name: string) =>
    page.locator("nav").getByRole("button", { name, exact: true }).click();
  const phrase = "Owner synthetic test 7519";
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
  async function capture(text: string, earlier = false) {
    await btn("CAPITAL Capture").click();
    await page.getByLabel("Описание финансов").fill(text);
    await btn("Разобрать").click();

    if (earlier) {
      await page.locator(".cap55row").first().click();
      await page
        .locator(".capture05 input[type=date]")
        .first()
        .fill("2025-11-25");
      await btn("Готово").click();
    }
    await reviewFixture(page);
    await btn("Подтвердить импорт").click();
    await page.getByText("История импорта").first().waitFor();
    await tab("Обзор");
  }
  await capture("На счёте Альфа-Банка 120 000 рублей", true);
  await capture("Получил премию 30 тысяч рублей. Обед 850 рублей.");
  await expect(page.locator(".sum")).toHaveText("149.150 ₽");
  await capture(
    "Кредитная карта Альфа-Банка с лимитом 85 тысяч, задолженность отсутствует. В инвестициях 165 тысяч рублей.",
  );
  await expect(page.locator(".sum")).toHaveText("314.150 ₽");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 375, 390, 393, 402, 430, 440]) {
    await page.setViewportSize({ width, height: 852 });
    let base: number[] | undefined;
    for (const title of ["Обзор", "Финансы", "Портфель"]) {
      await tab(title);
      const { coords, overflow } = await page.evaluate(() => {
        const coords = [
          ".topline",
          ".inline button",
          ".capname",
          ".sum",
          ".homeDelta",
          ".chron21 .plot,.empty22",
          ".deck05",
          "nav",
        ].flatMap((selector) => {
          const { x, y, height } = document
            .querySelector(selector)!
            .getBoundingClientRect();
          return selector === ".deck05" ? [x, y] : [x, y, height];
        });
        return {
          coords,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(overflow).toBeLessThanOrEqual(1);
      if (!base) base = coords;
      expect(
        Math.max(...coords.map((v, i) => Math.abs(v - base![i]))),
        title + " " + width,
      ).toBeLessThanOrEqual(1);
    }
  }
  await tab("Обзор");
  const graph = page.locator(".chron21 .track21");
  await graph.click({ position: { x: 50, y: 25 } });
  await expect(graph).toHaveAttribute("data-selected", "true");
  await btn("К последнему значению").click();
  await btn("Развернуть график · Чистый капитал").click();
  await btn("Показать таблицу").click();
  await expect(page.locator("dialog table")).toBeVisible();
  await btn("Закрыть график").click();
  await btn("Оформление").click();
  await page.locator(".sigForm select").first().selectOption("dark");
  await page
    .getByLabel("Своё изображение")
    .setInputFiles("src/signature/media/light-travel-city.webp");
  await page.getByText("Сбросить параметры").waitFor();
  await btn("Портфель вверх").click();
  await btn("Применить оформление").click();
  await page.locator(".sigForm").waitFor({ state: "hidden" });
  await expect(page.locator(".s2")).toHaveAttribute("data-theme", "dark");
  const unlock = async () => {
    await page.getByLabel("Пароль", { exact: true }).fill(phrase);
    await btn("Войти").click();
    await page.locator(".sum").waitFor();
    if (await btn("Показать суммы").isVisible())
      await btn("Показать суммы").click();
  };
  await context.setOffline(true);
  await unlock();
  await capture("Транспорт 500 рублей");
  await expect(page.locator(".sum")).toHaveText("313.650 ₽");
  await page.reload();
  await unlock();
  await expect(page.locator(".sum")).toHaveText("313.650 ₽");
  await expect(page.locator(".s2")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator(".back05")).toHaveAttribute(
    "src",
    /^data:image\/jpeg;base64,/,
  );
  await expect(page.locator(".portfolio05")).toBeVisible();
  await context.setOffline(false);
  await unlock();
  await expect(page.locator(".sum")).toHaveText("313.650 ₽");
});
