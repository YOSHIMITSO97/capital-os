import { expect, test } from "@playwright/test";
import { today, monthAt, dateLabel } from "../src/core/time";
import { plusDays } from "../src/core/schedule";

test("0.5.8 · зарплата, недельный план, частичная оплата и открытие факта из календаря", async ({
  page,
}) => {
  test.setTimeout(110_000);
  const day = today(),
    next = monthAt(day.slice(0, 7), 1);
  const phrase = "Synthetic payroll and event test";
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const field = (name: string) =>
    page.locator('form [name="' + name + '"]').first();
  const overview = () =>
    page
      .locator("nav")
      .getByRole("button", { name: "Обзор", exact: true })
      .click();
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await click("Создать");
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await click("Создать хранилище");
  await click("Показать суммы");
  await click("Включить Signature 2.2 и Capture");
  await click("Доход");
  await field("name").fill("Тестовый счёт");
  await field("opening").fill("10000");
  await field("date").fill(plusDays(day, -30));
  await click("Сохранить");
  await click("Заработная плата");
  await field("employer").fill("Пример");
  await field("month").fill(next);
  await field("salary").fill("165000");
  await field("advance").fill("40000");
  await field("advanceDay").fill("23");
  await field("settlement").fill("8");
  await field("settlementNextMonth").check();
  await field("shift").selectOption("none");
  await expect(page.locator("form output")).toContainText("125.000 ₽");
  await field("advance").fill("35000");
  await expect(page.locator("form output")).toContainText("130.000 ₽");
  await click("Проверить график");
  await expect(
    page
      .locator("form .sigRow")
      .filter({ hasText: dateLabel(monthAt(next, 1) + "-08") }),
  ).toContainText("130.000 ₽");
  await click("Сохранить график");
  await expect(
    page.locator("article").filter({ hasText: "Аванс" }),
  ).toContainText("35.000 ₽");
  await expect(
    page.locator("article").filter({ hasText: "Зарплата" }),
  ).toContainText("130.000 ₽");
  await overview();
  await click("Расход");
  await click("Регулярный расход");
  await expect(field("regular")).toBeChecked();
  await expect(field("plan")).toBeChecked();
  await field("amount").fill("1000");
  await field("category").fill("Абонемент");
  await field("interval").selectOption("d7");
  await click("Сохранить");
  await expect(page.locator("article.narrow form")).toBeHidden();
  await overview();
  await expect(page.locator(".sum")).toHaveText("10.000 ₽");
  await click("Платёжный календарь");
  const calendar = page.getByRole("region", { name: "События календаря" });
  for (const name of ["Год", "Месяц", "Неделя", "День"]) {
    const button = calendar.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  await calendar.getByRole("button", { name: /Абонемент/ }).click();
  await calendar.locator('[name="cash"]').fill("350");
  await click("Подтвердить факт");
  await expect(calendar).toContainText("Частично");
  await expect(calendar.locator('[name="cash"]')).toHaveValue("650,00");
  await calendar.locator('[name="move"]').fill(plusDays(day, 1));
  await click("Перенести остаток");
  await expect(calendar.getByLabel("Выбранная дата")).toHaveValue(
    plusDays(day, 1),
  );
  await calendar.getByRole("button", { name: /Абонемент/ }).click();
  await expect(calendar).toContainText("Первоначально · " + dateLabel(day));
  await calendar.locator("summary").filter({ hasText: "Факт ·" }).click();
  await click("Открыть факт");
  await expect(field("amount")).toHaveValue("350,00");
  await expect(field("plan")).not.toBeChecked();
  await overview();
  await expect(page.locator(".sum")).toHaveText("9.650 ₽");
  await click("Оформление");
  await click("Вернуть прежний интерфейс");
  await click("Финансы");
  await click("Операции");
  const weekly = page
    .locator("article")
    .filter({ hasText: "Абонемент" })
    .filter({ hasText: "еженедельно" });
  await weekly.getByRole("button", { name: "Изменить", exact: true }).click();
  await expect(field("interval")).toHaveValue("d7");
  await page.locator("form summary").filter({ hasText: "Комментарий" }).click();
  await field("note").fill("Проверено");
  await click("Сохранить");
  await expect(weekly).toContainText("Проверено");
  await expect(weekly).toContainText("еженедельно");
});
