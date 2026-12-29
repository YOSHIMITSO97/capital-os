import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
test("Personal Beta · начальный выбор, локальная приёмка и выгрузка без заметок", async ({
  page,
}) => {
  test.setTimeout(110000);
  await page.setViewportSize({ width: 375, height: 812 });
  const btn = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const phrase = "Synthetic beta checklist only 190";
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await btn("Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await btn("Создать хранилище").click();
  await btn("Показать суммы").click();
  await btn("Включить Signature 2.2 и Capture").click();
  await btn("Рассказать о финансах").click();
  await expect(page.getByLabel("Описание финансов")).toBeVisible();
  await btn("Меню").click();
  await btn("Приёмка на iPhone").click();
  const item = page
    .locator("details")
    .filter({ hasText: "1. Открытие приложения" })
    .last();
  await item.locator("summary").click();
  await item.getByLabel("Статус").selectOption("PARTIAL");
  await item.getByLabel("Фактический результат").fill("Локальный комментарий");
  await item.getByLabel("Описание проблемы").fill("PRIVATE-CHECK-1432");
  await item
    .getByLabel("Снимок без личных данных")
    .setInputFiles("src/signature/media/light-travel-city.webp");
  await item.getByRole("button", { name: "Записать результат" }).click();
  await expect(item.locator("img")).toBeVisible();
  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await btn("Войти").click();
  await page.locator(".sum").waitFor();
  if (await btn("Показать суммы").count()) await btn("Показать суммы").click();
  await btn("Меню").click();
  await btn("Приёмка на iPhone").click();
  await expect(page.getByText(/Выполнено 1 из 18/)).toBeVisible();
  await item.locator("summary").click();
  await expect(item.locator("img")).toBeVisible();
  const pending = page.waitForEvent("download");
  await btn("Экспорт статусов").click();
  const body = await readFile(await (await pending).path(), "utf8");
  expect(JSON.parse(body).checks).toHaveLength(18);
  expect(body).toContain("PARTIAL");
  expect(body).not.toMatch(/PRIVATE-CHECK|комментарий|data:image/);
});
