import { test, expect } from "@playwright/test";

test("058 · a sync deadline inside a pointer press cannot drop or duplicate a save", async ({
  page,
}) => {
  test.setTimeout(60000);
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
