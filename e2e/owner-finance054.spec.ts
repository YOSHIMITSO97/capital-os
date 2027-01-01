import { test, expect } from "@playwright/test";
import { dateLabel, monthAt, today } from "../src/core/time";
import { shiftDay } from "../src/core/schedule";
test("Personal Beta · две выплаты, ликвидность, начисления, симуляция и банковская карта", async ({
  page,
}) => {
  test.setTimeout(110_000);
  await page.setViewportSize({ width: 393, height: 852 });
  const b = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const by = (name: string) => page.locator('[name="' + name + '"]').first();
  const save = async () => {
    await b("Сохранить").click();
    await expect(page.locator("article.narrow form")).toBeHidden();
  };
  const widths = async () => {
    for (const width of [320, 375, 390, 393, 402, 430, 440]) {
      await page.setViewportSize({ width, height: 852 });
      const dx = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(dx, "Переполнение страницы при " + width).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 393, height: 852 });
  };
  const openDebts = async () => {
    await b("Финансы").click();
    await page
      .getByRole("button", { name: /^Обязательства/ })
      .first()
      .click();
    await b("Добавить обязательство").click();
  };
  const opening = monthAt(today().slice(0, 7), -1) + "-01";
  const first = monthAt(today().slice(0, 7), 1);
  const phrase = "Synthetic Finance test 054";
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await b("Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await b("Создать хранилище").click();
  await b("Показать суммы").click();
  await b("Включить Signature 2.2 и Capture").click();
  await b("CAPITAL Capture").waitFor();
  await b("Финансы").click();
  await b("Счета").click();
  await b("Добавить счёт").click();
  await by("name").fill("Синтетика");
  await by("opening").fill("110000");
  await by("date").fill(opening);
  await save();
  await b("Обзор").click();
  await b("Предстоящие платежи").click();
  await page.getByText("Зарплата и аванс", { exact: true }).click();
  await by("employer").fill("Пример");
  await by("month").fill(first);
  await by("salary").fill("165000");
  await by("settlement").fill("8");
  await by("advanceDay").fill("23");
  await by("advance").fill("65000");
  // FIN-001: the following-month settlement is an explicit choice.
  // Verify preview and cancellation before saving the original schedule.
  await by("settlementNextMonth").check();
  await by("shift").selectOption("none");
  await b("Проверить график").click();
  const deferred = dateLabel(monthAt(first, 1) + "-08");
  await expect(
    page.locator("form .sigRow").filter({ hasText: deferred }),
  ).toContainText("100.000 ₽");
  await by("settlementNextMonth").uncheck();
  await expect(b("Сохранить график")).toBeHidden();
  await by("shift").selectOption("earlier");
  await b("Проверить график").click();
  await widths();
  await b("Сохранить график").click();
  await page.getByText(/График сохранён/).waitFor();
  const date = shiftDay(first + "-08", "earlier");
  await page.getByLabel("Остаток на дату").fill(date);
  await expect(
    page
      .locator(".sigRow")
      .filter({ has: page.getByLabel("Следующий день", { exact: true }) })
      .locator("b"),
  ).toHaveText("210.000 ₽");
  await openDebts();
  await by("name").fill("Банк");
  await by("opening").fill("50000");
  await by("rate").fill("12");
  await by("payment").fill("5100");
  await by("due").fill(first + "-21");
  await by("term").fill("11");
  await page
    .getByText("Условия договора и начисления", { exact: true })
    .click();
  await by("initialInterest").fill("120");
  await by("original").fill("60000");
  await save();
  await page
    .getByText("Прогноз погашения и рефинансирование", { exact: true })
    .click();
  await page.getByText("Помесячный расчёт", { exact: true }).waitFor();
  await page.getByLabel(/Досрочно в основной/).fill("10000");
  await expect(page.getByText(/Изменение общей/)).toContainText("-1.024,65 ₽");
  await widths();
  await b("Обзор").click();
  await expect(page.locator(".sum")).toHaveText("59.880 ₽");
  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await b("Войти").click();
  await b("CAPITAL Capture").waitFor();
  if (await b("Показать суммы").isVisible()) await b("Показать суммы").click();
  await expect(page.locator(".sum")).toHaveText("59.880 ₽");
  await openDebts();
  await by("name").fill("Карта");
  await by("type").selectOption({ label: "Кредитная карта" });
  await by("opening").fill("3500");
  await page.getByText("Условия кредитной карты", { exact: true }).click();
  await by("cardLimit").fill("85000");
  await by("graceDays").fill("60");
  await by("graceAmount").fill("3100");
  await by("usedLimit").fill("3500");
  await by("cashRate").fill("39,4");
  await by("purchaseRate").fill("20,8");
  await by("ownFunds").fill("450");
  await widths();
  await save();
  await expect(
    page.getByText("Срок льготы не подтверждён.", { exact: false }),
  ).toBeVisible();
  await b("Обзор").click();
  await expect(page.locator(".sum")).toHaveText("56.380 ₽");
});
