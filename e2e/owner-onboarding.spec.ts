import { test, expect } from "@playwright/test";
test("Capture · первый счёт, ежедневные операции и описание профиля без двойного учёта", async ({
  page,
}) => {
  test.setTimeout(100000);
  const b = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const click = (name: string) => b(name).click();
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await click("Создать");
  const pw = "Synthetic test phrase 0303267";
  await page.getByLabel("Мастер-фраза").fill(pw);
  await page.getByLabel("Повторите фразу").fill(pw);
  await page.getByLabel("Я сохранил").check();
  await click("Создать хранилище");
  await click("Показать суммы");
  await click("Включить Signature 2.2 и Capture");
  await b("CAPITAL Capture").waitFor();

  const capture = async (text: string, expected: string, rows: number) => {
    const start = performance.now();
    await click("CAPITAL Capture");
    await page.getByLabel("Описание финансов").fill(text);
    await click("Разобрать");
    await expect(page.locator(".capture05")).toContainText(
      rows + " найдено · " + rows + " выбрано",
    );
    await expect(
      page.locator(".impact").filter({ hasText: "Чистый капитал" }),
    ).toContainText(expected.replaceAll(".", " "));
    if (rows === 6) {
      await expect(page.locator(".capture05")).toContainText(
        "План · первые даты",
      );
      await expect(page.locator(".capture05")).toContainText(
        "Сумма аванса неизвестна",
      );
    }
    const list = await page.getByLabel(/Проверил сумму/).all();
    for (const a of list) await a.check();
    await click("Подтвердить и сохранить");
    await page.getByText("История импорта").first().waitFor();
    console.log(
      rows,
      "rows;",
      list.length + 4,
      "automated steps in",
      Math.round(performance.now() - start),
      "ms",
    );
    await click("Обзор");
    await expect(page.locator(".sum")).toHaveText(expected + " ₽");
  };
  await capture("На счёте 12840 рублей", "12.840", 1);
  await capture("Обед 850 рублей", "11.990", 1);
  await capture("Продукты 810 рублей, транспорт 330 рублей", "10.850", 2);
  await capture(
    "Моя зарплата 134 тысячи рублей на руки. Аванс приходит 19 числа, зарплата 5 числа. Если дата приходится на выходной, платят раньше. Есть кредит Совкомбанка с остатком 480 тысяч и платежом 17 555 рублей. Кредитная карта Альфа-Банка с лимитом 79 тысяч, задолженность отсутствует. На продукты трачу примерно 42 тысячи в месяц. На жильё 18 500. В инвестициях около 175 тысяч рублей.",
    "-294.150",
    6,
  );

  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(pw);
  await click("Войти");
  await b("CAPITAL Capture").waitFor();
  if (await b("Показать суммы").isVisible()) await click("Показать суммы");
  await expect(page.locator(".sum")).toHaveText("-294.150 ₽");
});
