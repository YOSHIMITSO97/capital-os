import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
async function personal(page: Page) {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/");
  await page.getByLabel("Сменить режим").click();
  await expect(page.getByText("Добавить в баланс")).toBeVisible();
}
async function add(page: Page, kind: string, name: string, value: string) {
  await page.getByRole("combobox", { name: "Тип" }).selectOption(kind);
  await page.getByLabel("Название").fill(name);
  await page.locator("[name=opening]").fill(value);
  await page.getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}
test("personal register, debt split, history, isolation and persistence", async ({
  page,
}) => {
  await personal(page);
  const total = page.locator("strong");
  await expect(total).toHaveText("0 ₽");
  await add(page, "account", "Карта", "500");
  await add(page, "account", "Резерв", "0");
  await add(page, "asset", "Техника", "100");
  await add(page, "debt", "Заём", "200");
  await page.getByRole("button", { name: "Изменить" }).nth(2).click();
  await page.getByLabel("Стоимость, ₽").fill("101,01");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(total).toHaveText("401,01 ₽");
  await page.getByText("Операции", { exact: true }).click();
  for (const [kind, value, expected] of [
    ["income", "20", "421,01 ₽"],
    ["expense", "30", "391,01 ₽"],
    ["transfer", "100", "391,01 ₽"],
    ["payment", "50", "386,01 ₽"],
  ]) {
    await page.getByRole("combobox", { name: "Операция" }).selectOption(kind);
    if (kind === "transfer" || kind === "payment")
      await page
        .locator("[name=to]")
        .selectOption({ label: kind === "transfer" ? "Резерв" : "Заём" });
    if (kind === "payment") await page.getByLabel("Проценты, ₽").fill("5");
    await page.locator("[name=amount]").fill(value);
    await page.getByText("Записать", { exact: true }).click();
    await expect(page.locator("[name=amount]")).toHaveValue("");
    await expect(total).toHaveText(expected);
  }
  await expect(page.locator(".negative")).toHaveText("-65 ₽");
  await page.getByText("История", { exact: true }).click();
  await expect(page.getByText("Карта → Резерв")).toBeVisible();
  await expect(page.getByText("Тело 50 ₽ · Проценты 5 ₽")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.reload();
  await expect(total).toHaveText("386,01 ₽");
  await page.getByLabel("Сменить режим").click();
  await expect(total).toHaveText("1 250 000 ₽");
  await page.getByLabel("Сменить режим").click();
  await expect(total).toHaveText("386,01 ₽");
});
test("invalid restore keeps current data, valid restore replaces without duplicates", async ({
  page,
}) => {
  await personal(page);
  await add(page, "account", "Наличные", "75,12");
  const password = "synthetic-example";
  await page.getByText("Копия", { exact: true }).click();
  await page.getByLabel("Новый пароль").fill(password);
  await page.getByLabel("Повторите пароль").fill(password);
  const downloaded = page.waitForEvent("download");
  await page.getByText("Скачать копию").click();
  const buffer = await readFile(await (await downloaded).path());
  await page.getByText("Баланс", { exact: true }).click();
  await add(page, "asset", "Тест", "10");
  await page.getByText("Копия", { exact: true }).click();
  page.on("dialog", (dialog) => dialog.accept());
  for (const pass of [password + "wrong", password, password]) {
    await page.getByLabel("Файл копии").setInputFiles({
      name: "test.capital",
      mimeType: "application/octet-stream",
      buffer,
    });
    await page.getByLabel("Пароль копии").fill(pass);
    await page.getByText("Восстановить", { exact: true }).click();
    if (pass !== password) {
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.locator("strong")).toHaveText("85,12 ₽");
    } else {
      await expect(page.getByLabel("Пароль копии")).toHaveValue("");
      await expect(page.locator("strong")).toHaveText("75,12 ₽");
    }
  }
  await page.reload();
  await expect(page.locator("strong")).toHaveText("75,12 ₽");
});

test("additive migration retains opening balances and rejects stale writes", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("capital-personal", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("books").put(
          {
            revision: 1,
            book: {
              version: 1,
              entries: [
                {
                  date: "2025-01-01",
                  id: "old",
                  key: "old",
                  kind: "account",
                  name: "Тестовый",
                  opening: 12345,
                },
              ],
            },
          },
          "current",
        );
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
  });
  await page.getByLabel("Сменить режим").click();
  await expect(page.locator("strong")).toHaveText("123,45 ₽");
  const second = await context.newPage();
  await second.goto("/");
  await second.getByRole("button", { name: "Финансы", exact: true }).click();
  await expect(second.locator("strong")).toHaveText("123,45 ₽");
  await add(page, "asset", "Предмет", "1");
  await second.getByLabel("Название").fill("Другое");
  await second.locator("[name=opening]").fill("5");
  await second.getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(second.getByRole("alert")).toContainText("другой вкладке");
  await second.reload();
  await expect(second.locator("strong")).toHaveText("124,45 ₽");
});
