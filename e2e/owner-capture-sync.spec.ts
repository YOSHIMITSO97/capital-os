import { test, expect } from "@playwright/test";

test("EF-19 · background sync cannot consume a confirmed Capture write", async ({
  page,
}) => {
  test.setTimeout(60_000);
  // Release the real debounce callback just after React receives the click.
  // Leave the actual journal, encryption, transaction and UI paths intact.
  await page.addInitScript(() => {
    const start = window.setTimeout.bind(window);
    let release: (() => void) | undefined;
    window.setTimeout = ((
      fn: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (delay === 1800 && typeof fn === "function") {
        release = () => fn(...args);
        return start(() => {}, 60000);
      }
      return start(fn, delay, ...args);
    }) as typeof window.setTimeout;
    window.addEventListener("click", (e) => {
      if (
        !(e.target instanceof Element) ||
        !e.target.closest('[aria-label="Подтвердить импорт"]')
      )
        return;
      if (!release) return;
      document.body.dataset.syncDuringCapture = "attempted";
      const run = release;
      release = undefined;
      run();
    });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const phrase = "Synthetic capture sync test";
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await button("Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await button("Создать хранилище").click();
  await button("Показать суммы").click();
  await button("Включить Signature 2.2 и Capture").click();
  await button("Вставить текст").click();
  await page
    .getByLabel("Описание финансов")
    .fill("На счёте Альфа-Банка 120 000 рублей");
  await button("Разобрать").click();
  const submit = button("Подтвердить импорт");
  await expect(submit).toBeEnabled();
  // One task, so the browser cannot flush pending promises between dispatch
  // at the React root and the timer callback on window.
  await submit.evaluate((el: HTMLButtonElement) => el.click());
  await expect(page.locator("body")).toHaveAttribute(
    "data-sync-during-capture",
    "attempted",
  );
  await expect(
    page.getByText("История импорта", { exact: true }),
  ).toBeVisible();
  await button("Обзор").click();
  await expect(page.locator(".sum")).toHaveText("120.000 ₽");
  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await button("Войти").click();
  await page.locator(".sum").waitFor();
  if (await button("Показать суммы").isVisible())
    await button("Показать суммы").click();
  await expect(page.locator(".sum")).toHaveText("120.000 ₽");
});
