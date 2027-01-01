import { test, expect, type Page } from "@playwright/test";
const phrase = "Synthetic only sheet test 55";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const sample = `Кредиты (остаток / ставка / платёж / число):
Восток кредитка — 57810 / 24% / 2350 / 23
Банк Север — 173200 / 12,5% / 8400 / 12
Банк Север — 30900 / 14,25% / 1920 / 12
Маяк — 77300 / 11,7% / 4200 / 16 (уточнить)
Павел — 17700 / 0% / 600 / 11`;
async function unlock(page: Page) {
  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await button(page, "Войти").click();
  await button(page, "CAPITAL Capture").waitFor();
  if (await button(page, "Показать суммы").isVisible())
    await button(page, "Показать суммы").click();
}
test.beforeEach(async ({ page }) => {
  test.setTimeout(100000);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await button(page, "Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await button(page, "Создать хранилище").click();
  await button(page, "Показать суммы").click();
  await button(page, "Включить Signature 2.2 и Capture").click();
  await button(page, "Вставить текст").click();
});
test("Capture · повторный разбор, частичное подтверждение и защита от дублей", async ({
  page,
}) => {
  const click = (name: string) => button(page, name).click();
  const field = page.getByLabel("Описание финансов");
  const stats = (i: number) => page.locator('[data-stat="' + i + '"] strong');
  const submit = button(page, "Подтвердить импорт");
  await field.fill(sample);
  await click("Разобрать");
  await expect(field).toBeHidden();
  await expect(stats(0)).toHaveText("5");
  await click("Исходный текст");
  await expect(field).toHaveValue(sample);
  await click("Повторить анализ");
  await expect(field).toBeHidden();
  await expect(stats(0)).toHaveText("5");
  await expect(stats(1)).toHaveText("4");
  await expect(stats(2)).toHaveText("1");
  await expect(page.locator(".cap55totals")).toContainText("356.910 ₽");
  await expect(page.locator(".cap55totals")).toContainText("17.470 ₽");
  await expect(
    page.locator(".cap55row").filter({ hasText: "Банк Север" }),
  ).toHaveCount(2);
  for (const width of [320, 375, 390, 393, 402, 430, 440]) {
    await page.setViewportSize({ width, height: 760 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      )
      .toBeLessThanOrEqual(1);
    await expect(submit).toBeInViewport({ ratio: 0.98 });
    await expect
      .poll(() =>
        submit.evaluate(
          (el) =>
            el.getBoundingClientRect().bottom -
            document.querySelector("nav")!.getBoundingClientRect().top,
        ),
      )
      .toBeLessThanOrEqual(1);
  }
  await submit.click();
  await expect(
    page.getByText("История импорта", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".capture05")).toContainText("4 записей");
  await click("Обзор");
  await expect(page.locator(".sum")).toHaveText("-279.610 ₽");
  await unlock(page);
  await click("CAPITAL Capture");
  await expect(stats(0)).toHaveText("1");
  await expect(submit).toBeDisabled();
  await page.locator(".cap55row").click();
  const editor = page.getByRole("dialog", { name: "Редактирование записи" });
  await expect(editor).toContainText("Маяк");
  await expect(editor.getByLabel("День платежа", { exact: true })).toHaveValue(
    "16",
  );
  await editor.getByLabel(/Проверил сумму/).check();
  await click("Готово");
  await submit.click();
  await expect(
    page.getByText("История импорта", { exact: true }),
  ).toBeVisible();
  await click("Обзор");
  await expect(page.locator(".sum")).toHaveText("-356.910 ₽");
  await click("CAPITAL Capture");
  await field.fill(sample);
  await click("Разобрать");
  await expect(stats(3)).toHaveText("5");
  await expect(submit).toBeDisabled();
});
test("Capture · очередь документов после перезапуска, без оригиналов и лишних столбцов", async ({
  page,
}) => {
  const click = (name: string) => button(page, name).click();
  await page
    .locator("summary")
    .filter({ hasText: "Скриншоты, выписки" })
    .click();
  await page.getByTestId("capture-files").setInputFiles({
    name: "pilot.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Дата;Описание;Остаток на счёте;Валюта;Неизвестный столбец\n02.03.2025;Отдельный счёт;1650;RUB;ТестовыйСекретНеСохранять",
      "utf8",
    ),
  });
  await expect(page.locator(".capDocs")).toContainText("готово 1");
  await page.waitForTimeout(500);
  await unlock(page);
  await page
    .getByRole("complementary", { name: "Незавершённый ввод" })
    .getByRole("button", { name: "Продолжить", exact: true })
    .click();
  await expect(page.locator(".capDocs")).toContainText("Из черновика");
  await expect(button(page, "Повторить")).toBeDisabled();
  await expect(page.locator(".capDocs")).not.toContainText(
    "ТестовыйСекретНеСохранять",
  );
  await click("Проверить документы · 1");
  await expect(page.locator(".cap55row")).toContainText("1.650 ₽");
  await click("Подтвердить импорт");
  await expect(
    page.getByText("История импорта", { exact: true }),
  ).toBeVisible();
  await click("Обзор");
  await expect(page.locator(".sum")).toHaveText("1.650 ₽");
});
test("Capture · подсказка не сдвигает кнопку разбора под пальцем", async ({
  page,
}) => {
  const box = page.getByLabel("Описание финансов");
  const action = button(page, "Разобрать");
  await action.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  // Capture the enabled button before the 500 ms suggestion task can run,
  // even when a test host is slow. Use the actual browser input handler.
  const position = await box.evaluate((field: HTMLTextAreaElement, value) => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    set.call(field, value);
    field.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: value,
      }),
    );
    const button = field
      .closest(".capture05")!
      .querySelector(".capMode button.primary")!;
    return button.getBoundingClientRect().top + scrollY;
  }, sample);
  await expect(page.locator('.capture05 small[role="status"]')).toContainText(
    "Найдено 5",
  );
  const after = await action.evaluate(
    (el) => el.getBoundingClientRect().top + scrollY,
  );
  expect(Math.abs(after - position)).toBeLessThanOrEqual(1);
  await action.click();
  await expect(page.locator('[data-stat="0"] strong')).toHaveText("5");
});
