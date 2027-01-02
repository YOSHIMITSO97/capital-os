import { test, expect, type Page } from "@playwright/test";

import path from "node:path";
import { mkdir } from "node:fs/promises";

const phrase = "Synthetic Signature journal 058";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const click = (p: Page, name: string) => button(p, name).click();
const tab = (p: Page, name: string) =>
  p.locator("nav").getByRole("button", { name, exact: true }).click();
async function setup(p: Page) {
  await p.setViewportSize({ width: 393, height: 852 });
  await p.goto("/");
  await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  await click(p, "Создать");
  await p.getByLabel("Мастер-фраза").fill(phrase);
  await p.getByLabel("Повторите фразу").fill(phrase);
  await p.getByLabel("Я сохранил").check();
  await click(p, "Создать хранилище");
  await click(p, "Показать суммы");
  await click(p, "Включить Signature 2.2 и Capture");
  await expect(p.locator(".phone.s2")).toHaveAttribute("data-look", "depth");
}
async function evidence(p: Page, name: string, top = true) {
  if (!process.env.CAPITAL_EVIDENCE_DIR) return;
  const dir = path.resolve(process.env.CAPITAL_EVIDENCE_DIR);
  if (dir === process.cwd() || dir.startsWith(process.cwd() + path.sep))
    throw Error("Keep review files outside the public source tree");
  await mkdir(dir, { recursive: true });
  await p.evaluate(async (top) => {
    if (top) scrollTo(0, 0);
    await document.fonts.ready;
    await Promise.all(
      [...document.images]
        .filter((el) => el.getBoundingClientRect().top < innerHeight)
        .map((el) => el.decode().catch(() => {})),
    );
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
  }, top);
  await p.screenshot({
    path: path.join(dir, name + ".png"),
    animations: "disabled",
    caret: "hide",
  });
}
// Read settled UI between consecutive saves. The real local writer and
// debounce run normally. EF-19 separately exercises concurrent confirmation.
async function saveAtIdle(p: Page, name: string) {
  const attempted = p.waitForResponse(
    (res) =>
      res.url().includes("/api/vault") && res.request().method() === "PUT",
  );
  await click(p, name);
  await attempted;
  await expect(
    p.getByRole("button", { name: /^Ошибка синхронизации/ }).last(),
  ).toBeVisible();
}
for (const mode of ["light", "dark"] as const)
  test("058 · " + mode + " · quick forms and calendar", async ({ page: p }) => {
    test.setTimeout(80000);
    await setup(p);
    await click(p, "Оформление");
    await p.locator(".sigForm select").first().selectOption(mode);
    await saveAtIdle(p, "Применить оформление");
    await expect(p.locator(".s2")).toHaveAttribute("data-theme", mode);
    const field = (name: string) =>
      p.locator('form [name="' + name + '"]').first();
    const shot = async (name: string, selector: string) => {
      await p
        .locator(selector)
        .first()
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      expect(
        await p.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(393);
      await evidence(p, mode + "-" + name, false);
    };
    await tab(p, "Финансы");
    await click(p, "Счета");
    await click(p, "Добавить счёт");
    await field("name").fill("Текущий");
    await field("opening").fill("90000,50");
    await saveAtIdle(p, "Сохранить");
    await tab(p, "Обзор");
    await click(p, "Доход");
    await click(p, "Заработная плата");
    for (const [key, value] of Object.entries({
      employer: "Альфа",
      salary: "165000",
      advanceDay: "20",
      advance: "40000",
      settlement: "5",
    })) {
      await field(key).fill(value);
    }
    await field("settlementNextMonth").check();
    await expect(p.locator("output")).toContainText("125.000 ₽");
    await field("advance").fill("35000");
    await expect(p.locator("output")).toContainText("130.000 ₽");
    await shot("payroll", "input[name=advance]");
    await click(p, "К вводу дохода");
    await tab(p, "Обзор");
    await click(p, "Расход");
    await click(p, "Регулярный расход");
    await field("amount").fill("12345,67");
      await field("category").fill("Образование");
    await field("interval").selectOption("d14");
    await expect(field("regular")).toBeChecked();
    await expect(field("plan")).toBeChecked();
    await shot("recurring", "[name=interval]");
    await saveAtIdle(p, "Сохранить");
    await tab(p, "Обзор");
    await expect(p.locator(".sum")).toHaveText("90.000,50 ₽");
    await click(p, "Платёжный календарь");
    const events = p.locator('[aria-label="События календаря"]');
    for (const [name, key] of [
      ["День", "day"],
      ["Неделя", "week"],
      ["Месяц", "month"],
      ["Год", "year"],
    ]) {
      const choice = events.getByRole("button", { name, exact: true });
      await choice.click();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await expect(events).toContainText("12.345,67 ₽");
      await shot("events-" + key, '[aria-label="События календаря"]');
    }
    await events.getByRole("button", { name: "День", exact: true }).click();
    await events.locator("[aria-expanded=false]").first().click();
    await shot(
      "event-edit",
      '[aria-label="События календаря"] [aria-expanded=true]',
    );
    await click(p, "Скрыть суммы");
    await expect(events).toHaveCount(0);
    await expect(p.locator(".s2")).not.toContainText("12.345,67");
  });
