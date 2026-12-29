import { reviewFixture } from "./captureReview";
import { test, expect } from "@playwright/test";

test("Capture · CSV проводит пакет один раз и отменяет его после перезапуска", async ({
  page,
}) => {
  test.setTimeout(80000);
  await page.setViewportSize({ width: 393, height: 852 });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const phrase = "Synthetic capture test 123";
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await button("Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await button("Создать хранилище").click();
  await button("Показать суммы").click();
  await button("Включить Signature 2.2 и Capture").click();
  await button("CAPITAL Capture").click();
  const capture = page.locator(".capture05");
  await capture.getByText("Скриншоты, выписки и таблицы").click();
  const bank = {
    name: "SyntheticStatement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "Дата;Описание;Остаток на счёте;Списание;Зачисление;Валюта",
        "01.03.2025;Тестовый счёт;10000;;;RUB",
        "03.03.2025;Премия;;;2000,25;RUB",
        "04.03.2025;Продукты;;350,25;;RUB",
      ].join("\r\n"),
      "utf8",
    ),
  };
  await page
    .getByTestId("capture-files")
    .setInputFiles([bank, { ...bank, name: "SameContent.csv" }]);
  await expect(capture.locator("[data-state=duplicate]")).toHaveCount(1);
  await button("Проверить документы · 1").click();
  await expect(capture).toContainText("3 найдено · 3 выбрано");
  await reviewFixture(page);
  await expect(
    capture.locator(".impact").filter({ hasText: "Чистый капитал" }),
  ).toContainText("0 ₽ → 11 650 ₽");
  await button("Подтвердить импорт").click();
  await expect(capture.getByText("История импорта")).toBeVisible();
  await expect(capture).toContainText("3 записей");
  await button("Обзор").click();

  const unlock = async () => {
    await page.reload();
    await page.getByLabel("Пароль", { exact: true }).fill(phrase);
    await button("Войти").click();
    await button("CAPITAL Capture").waitFor();
    if (await button("Показать суммы").isVisible())
      await button("Показать суммы").click();
  };
  await unlock();
  await expect(page.locator(".sum")).toHaveText(/11[\s.]?650\s*₽/);
  await button("CAPITAL Capture").click();
  await capture.getByRole("button", { name: "История", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await button("Отменить последний импорт").click();
  await expect(capture).toContainText("Импорт отменён");
  await expect(button("Отменить последний импорт")).toHaveCount(0);
  await button("Обзор").click();
  await unlock();
  await expect(page.getByText("С чего начать")).toBeVisible();
  await button("CAPITAL Capture").click();
  await capture.getByRole("button", { name: "История", exact: true }).click();
  await expect(capture).toContainText("· отменён");
  await expect(button("Отменить последний импорт")).toHaveCount(0);
});
