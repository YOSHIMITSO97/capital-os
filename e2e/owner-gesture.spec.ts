import { test, expect, type Page } from "@playwright/test";

test("058 · a sync deadline inside a pointer press cannot drop or duplicate a save", async ({
  page,
}) => {
  test.setTimeout(60000);
  await controlTimer(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const click = (name: string) => button(name).click();
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const phrase = "Local synthetic press fixture";
  await click("Создать");
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await click("Создать хранилище");
  await click("Показать суммы");
  await click("Включить Signature 2.2 и Capture");
  await click("Финансы");
  await click("Счета");
  await click("Добавить счёт");
  await page.locator("form [name=name]").fill("Синтетический");
  const field = page.locator("form [name=opening]");
  await field.fill("1.000.000,50 ₽");
  await expect(field).toHaveValue("1.000.000,50");
  const press = async (name: string) => {
    const target = button(name);
    await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await target.click({ trial: true });
    const box = (await target.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.evaluate(() => (window as Window & { due?: () => void }).due!());
    await expect(target).toBeEnabled();
    await page.mouse.up();
  };
  await press("Сохранить");
  await expect(field).toHaveCount(0);
  await expect(page.getByText("Синтетический", { exact: true })).toHaveCount(1);
  await click("Добавить счёт");
  await field.fill("32560");
  const attempted = page.waitForRequest(
    (r) => r.url().includes("/api/vault") && r.method() === "PUT",
  );
  await press("Отмена");
  await expect(field).toHaveCount(0);
  await attempted;
  await click("Обзор");
  await expect(page.locator(".sum")).toHaveText("1.000.000,50 ₽");
  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await click("Войти");
  await page.locator(".sum").waitFor();
  if (await button("Показать суммы").isVisible()) await click("Показать суммы");
  await expect(page.locator(".sum")).toHaveText("1.000.000,50 ₽");
});

async function controlTimer(page: Page) {
  await page.addInitScript(() => {
    const timer = window.setTimeout.bind(window);
    const state = window as Window & { due?: () => void };
    window.setTimeout = ((
      fn: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (delay === 1800 && typeof fn === "function") {
        state.due = () => fn(...args);
        return timer(() => {}, 60000);
      }
      return timer(fn, delay, ...args);
    }) as typeof window.setTimeout;
  });
}

test("058 · active push keeps the buy selector responsive and rejects a concurrent submission", async ({
  page,
}) => {
  test.setTimeout(80000);
  await controlTimer(page);
  await page.addInitScript(() => {
    const request = window.fetch.bind(window);
    const state = window as Window & { finishPush?: () => void };
    window.fetch = async (url, opts) => {
      if (url === "/api/vault" && opts?.method === "GET") {
        await new Promise<void>((resolve) => {
          state.finishPush = resolve;
        });
        return new Response(null, { status: 503 });
      }
      return request(url, opts);
    };
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const click = (name: string) => button(name).click();
  const phrase = "Synthetic upload and trade 058";
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await click("Создать");
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await click("Создать хранилище");
  await click("Показать суммы");
  await click("Включить Signature 2.2 и Capture");
  await click("Финансы");
  await click("Счета");
  await click("Добавить счёт");
  await page.locator("form [name=name]").fill("Синтетический");
  await page.locator("form [name=opening]").fill("5000");
  await click("Сохранить");
  await expect(page.getByText("Синтетический", { exact: true })).toHaveCount(1);
  await page.locator("nav").getByRole("button", { name: "Портфель" }).click();
  await click("Распределение активов");
  await click("Каталог");
  await page.getByText("Свой инструмент", { exact: true }).click();
  await page.getByLabel("Класс актива").selectOption("bond");
  await page.getByLabel("Название инструмента").fill("Тестовая облигация");
  await page.getByLabel("Тикер, ISIN").fill("T-017");
  await click("Открыть инструмент");
  await page.evaluate(() => (window as Window & { due?: () => void }).due!());
  await page.waitForFunction(
    () => !!(window as Window & { finishPush?: () => void }).finishPush,
  );
  await expect(button("Покупка")).toBeEnabled();
  await click("Покупка");
  await expect(button("Покупка")).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Количество", { exact: true }).fill("1");
  await page.getByLabel("Цена за единицу").fill("1000");
  const fee = page.getByLabel("Комиссия, ₽");
  await fee.fill("3");
  await click("Добавить в портфель");
  await expect(page.getByText(/Идёт другая операция/)).toBeAttached();
  await page.evaluate(() =>
    (window as Window & { finishPush?: () => void }).finishPush!(),
  );
  await expect(
    page.getByRole("button", { name: /Ошибка синхронизации/ }).last(),
  ).toBeVisible();
  await expect(fee).toHaveValue("3");
  await click("Добавить в портфель");
  await expect(page.locator(".invest .hero strong")).toHaveText("1.000 ₽");
  await click("Обзор");
  await expect(page.locator(".sum")).toHaveText("4.997 ₽");
});
