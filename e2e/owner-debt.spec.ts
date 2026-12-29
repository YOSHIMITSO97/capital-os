import { test, expect } from "@playwright/test";

test("Signature · кредит, проценты, досрочное погашение и льготный период карты", async ({
  page,
}) => {
  test.setTimeout(100000);
  await page.setViewportSize({ width: 393, height: 852 });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const go = async (name: string) =>
    page.locator("nav").getByRole("button", { name, exact: true }).click();
  const money = (whole: number) =>
    new RegExp("^" + String(whole).replace(/(\d{3})$/, "[\\s.]?$1") + "\\s*₽$");
  const checkTab = async (tab: string, whole: number) => {
    await go(tab);
    await expect(page.locator(".sum")).toHaveText(money(whole));
  };
  const form = page.locator("article.narrow form");
  const field = (name: string) => form.locator('[name="' + name + '"]');
  const save = async () => {
    await form.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(form).toBeHidden();
  };
  const openDebts = async () => {
    await go("Финансы");
    await page
      .getByRole("button", { name: /^Обязательства/ })
      .first()
      .click();
  };
  const debt = (name: string) =>
    page
      .locator(".cards article")
      .filter({ has: page.getByText(name, { exact: true }) });
  const loan = "Тестовый кредит",
    card = "Тестовая карта";
  const phrase = "Synthetic debt phrase 123";
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await button("Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await button("Создать хранилище").click();
  await button("Показать суммы").click();
  await button("Включить Signature 2.2 и Capture").click();

  await go("Финансы");
  await button("Счета").click();
  await button("Добавить счёт").click();
  await field("name").fill("Тестовый счёт");
  await field("opening").fill("50000");
  await save();
  await openDebts();
  await button("Добавить обязательство").click();
  await field("name").fill(loan);
  await field("type").selectOption({ label: "Кредит" });
  await field("opening").fill("0");
  await field("rate").fill("12");
  await field("payment").fill("9200");
  await field("term").fill("16");
  await save();
  await button("Добавить обязательство").click();
  await field("name").fill(card);
  await field("type").selectOption({ label: "Кредитная карта" });
  await field("opening").fill("3000");
  await form.getByText("Условия кредитной карты").click();
  await field("cardLimit").fill("85000");
  await field("graceEnd").fill("2090-02-02");
  await field("graceAmount").fill("3000");
  await save();
  await expect(debt(card)).toContainText("02.02.2090");
  await expect(
    debt(card).locator(".metric").filter({ hasText: "Кредитный лимит" }),
  ).toContainText("85 000 ₽");
  await checkTab("Обзор", 47000);

  async function record(
    kind: "borrow" | "payment",
    target: string,
    principal: number,
    interest = 0,
    early = false,
  ) {
    await page
      .locator(".quick05")
      .getByRole("button", { name: "Операции", exact: true })
      .click();
    await button("Добавить операцию").click();
    await form.getByLabel("Вид операции").selectOption(kind);
    await field("amount").fill(String(principal));
    await field("to").selectOption({ label: target });
    if (interest) await field("interest").fill(String(interest));
    if (early) await field("early").check();
    await save();
  }
  await record("borrow", loan, 120000);
  await checkTab("Финансы", 170000);
  await checkTab("Обзор", 47000);
  await record("payment", loan, 8000, 1200);
  await checkTab("Обзор", 45800);
  await record("payment", loan, 20000, 0, true);
  await expect(
    page
      .locator('.record[data-flow="payment"]')
      .filter({ hasText: "досрочно" }),
  ).toHaveCount(1);
  await checkTab("Обзор", 45800);
  await record("payment", card, 3000);
  await checkTab("Финансы", 137800);
  await checkTab("Обзор", 45800);

  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await button("Войти").click();
  await button("CAPITAL Capture").waitFor();
  if (await button("Показать суммы").isVisible())
    await button("Показать суммы").click();
  await expect(page.locator(".sum")).toHaveText(money(45800));
  await openDebts();
  await expect(debt(loan).locator("details.fold > b")).toHaveText("92 000 ₽");
  await expect(debt(card).locator("details.fold > b")).toHaveText("0 ₽");
  await expect(debt(card)).toContainText("Погашен");
  await expect(debt(card)).toContainText("02.02.2090");
});
