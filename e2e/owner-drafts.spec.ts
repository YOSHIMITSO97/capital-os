import { test, expect, type Page } from "@playwright/test";

const password = "Synthetic-only drafts 055!";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).first();
async function localDrafts(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open("capital-personal");
      r.onsuccess = () => ok(r.result);
      r.onerror = fail;
    });
    try {
      const sealed = db.transaction("sealed").objectStore("sealed");
      const q = sealed.getAll(
        IDBKeyRange.bound("local-edit-v1/", "local-edit-v1/\uffff"),
      );
      const rows = await new Promise<any[]>((ok, fail) => {
        q.onsuccess = () => ok(q.result);
        q.onerror = fail;
      });
      return {
        revision: rows[0]?.nonce,
        count: rows.length,
        leak: JSON.stringify([rows, localStorage, sessionStorage]).includes(
          "Архипелаг",
        ),
        safe: rows.every((r) =>
          r.pages.every((p: any) => !!p.sealed && !p.master && !p.rescue),
        ),
      };
    } finally {
      db.close();
    }
  });
}
async function resume(page: Page) {
  await page.getByLabel("Пароль", { exact: true }).fill(password);
  await button(page, "Войти").click();
  await button(page, "CAPITAL Capture").waitFor();
  if (await button(page, "Показать суммы").isVisible())
    await button(page, "Показать суммы").click();
  await expect(page.locator("aside.draft55")).toBeVisible({ timeout: 4000 });
  await page
    .locator("aside.draft55")
    .getByRole("button", { name: "Продолжить", exact: true })
    .click();
}
test.beforeEach(async ({ page }) => {
  test.setTimeout(80000);
  const click = (name: string) => button(page, name).click();
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await click("Создать");
  await page.getByLabel("Мастер-фраза").fill(password);
  await page.getByLabel("Повторите фразу").fill(password);
  await page.getByLabel("Я сохранил").check();
  await click("Создать хранилище");
  await click("Показать суммы");
  await click("Включить Signature 2.2 и Capture");
  await button(page, "CAPITAL Capture").waitFor();
});
test("Незаписанный договор остаётся локальным и восстанавливается после перезапуска", async ({
  page,
}) => {
  const by = (n: string) =>
    page.locator('article.narrow form [name="' + n + '"]').first();
  const click = (name: string) => button(page, name).click();
  await click("Финансы");
  await page
    .getByRole("button", { name: /^Обязательства/ })
    .first()
    .click();
  await click("Добавить обязательство");
  await by("name").fill("Архипелаг");
  await by("opening").fill("32560");
  await by("rate").fill("13");
  await page
    .getByText("Условия договора и начисления", { exact: true })
    .click();
  const previous = (await localDrafts(page)).revision;
  await by("original").fill("34560");
  await expect
    .poll(async () => (await localDrafts(page)).revision)
    .not.toBe(previous);
  await expect
    .poll(() => localDrafts(page))
    .toMatchObject({ count: 1, leak: false, safe: true });
  await page.reload();
  await resume(page);
  await expect(by("name")).toHaveValue("Архипелаг");
  await expect(by("opening")).toHaveValue("32.560");
  await expect(by("original")).toBeVisible();
  await expect(by("original")).toHaveValue("34.560");
  await click("Отмена");
  await expect.poll(async () => (await localDrafts(page)).count).toBe(0);
  await expect(page.getByText("Архипелаг")).toHaveCount(0);
});
test("Черновик Capture до и после разбора переживает локальную блокировку", async ({
  page,
}) => {
  const click = (name: string) => button(page, name).click();
  await click("CAPITAL Capture");
  const msg =
    "Кредиты (остаток / ставка / платёж / число):\nБанк Архипелаг — 21400 / 15% / 1120 / 23";
  await page.getByLabel("Описание финансов").fill(msg);
  await expect
    .poll(() => localDrafts(page))
    .toMatchObject({ count: 1, leak: false, safe: true });
  await page.reload();
  await resume(page);
  await expect(page.getByLabel("Описание финансов")).toHaveValue(msg);
  const previous = (await localDrafts(page)).revision;
  await click("Разобрать");
  await expect(page.locator(".cap55row").first()).toContainText("Архипелаг");
  await expect
    .poll(async () => (await localDrafts(page)).revision)
    .not.toBe(previous);
  await expect
    .poll(() => localDrafts(page))
    .toMatchObject({ count: 1, leak: false, safe: true });
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    const now = Date.now.bind(Date);
    Date.now = () => now() + 31000;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(
    page.getByText("Истекло время работы в фоне.", { exact: false }),
  ).toBeVisible();
  await resume(page);
  await expect(page.locator(".cap55row").first()).toContainText("Архипелаг");
  await expect(page.locator(".cap55row")).toHaveCount(1);
});
