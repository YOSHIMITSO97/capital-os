import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { today } from "../src/core/time";

async function evidence(page: Page, element: Locator, title: string) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  if (!process.env.CAPITAL_EVIDENCE_DIR) return;
  const dir = path.resolve(process.env.CAPITAL_EVIDENCE_DIR);
  if (dir === process.cwd() || dir.startsWith(process.cwd() + path.sep))
    throw Error("Keep review files outside the public source tree");
  await mkdir(dir, { recursive: true });
  await element.evaluate(async (el) => {
    await document.fonts.ready;
    el.scrollIntoView({ block: "start", behavior: "instant" });
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
  await page.screenshot({
    path: path.join(dir, title + ".png"),
    animations: "disabled",
    caret: "hide",
  });
}

const modes = ["goal", "duration", "early", "priority", "compound"];
for (const theme of ["light", "dark"] as const) {
  test(
    "0.5.8 · " +
      theme +
      " · бюджеты и пять калькуляторов с безопасным сравнением",
    async ({ page }) => {
      test.setTimeout(120000);
      page.setDefaultTimeout(15000);
      await page.setViewportSize({ width: 393, height: 852 });
      const click = (name: string) =>
        page.getByRole("button", { name, exact: true }).first().click();
      const planning = () =>
        page
          .locator("nav")
          .getByRole("button", { name: "Планирование", exact: true })
          .click();
      const phrase = "Synthetic budget scenarios 058";
      await page.goto("/");
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await click("Создать");
      await page.getByLabel("Мастер-фраза").fill(phrase);
      await page.getByLabel("Повторите фразу").fill(phrase);
      await page.getByLabel("Я сохранил").check();
      await click("Создать хранилище");
      await click("Показать суммы");
      await click("Доход");
      await page.locator("form [name=name]").fill("Семейный счёт");
      await page.getByLabel("Начальный остаток").fill("10000");
      await click("Сохранить");
      await page.getByLabel("Поступление").first().fill("115000");
      await click("Сохранить");
      await expect(page.locator("form")).toHaveCount(0);
      await click("Главная");
      await click("Расход");
      await page.getByLabel("Списание").first().fill("32000");
      await click("Сохранить");
      await expect(page.locator("form")).toHaveCount(0);
      await click("Главная");
      await click("Включить Signature 2.2 и Capture");
      await click("Оформление");
      await page.locator(".sigForm select").first().selectOption(theme);
      const settled = page.waitForResponse(
        (r) => r.url().includes("/api/vault") && r.request().method() === "PUT",
      );
      await click("Применить оформление");
      await settled;
      await expect(
        page.getByRole("button", { name: /^Ошибка синхронизации/ }).last(),
      ).toBeVisible();
      await expect(page.locator(".s2")).toHaveAttribute("data-theme", theme);
      await expect(page.locator(".sum")).toHaveText("93.000 ₽");

      await planning();
      await click("Бюджет");
      const panel = page.locator(".budgetPanel");
      await panel.getByText("Настроить бюджет", { exact: true }).click();
      await panel.getByLabel("Режим лимита").selectOption("year");
      const limit = panel.getByLabel(/На год/);
      await limit.fill("600000");
      await expect(limit).toHaveValue("600.000");
      await expect(panel.getByRole("checkbox")).not.toBeChecked();
      await panel.getByRole("checkbox").check();
      await panel
        .getByRole("button", { name: "Применить к 12 месяцам" })
        .click();
      await expect(
        panel.getByText("Остаток лимита", { exact: true }).first(),
      ).toBeVisible();
      if (await limit.isVisible())
        await panel.getByText("Настроить бюджет", { exact: true }).click();
      const period = (name: string) =>
        panel.getByRole("button", { name, exact: true }).click();
      await period("Год");
      await expect(panel.locator(".budgetMonths button")).toHaveCount(12);
      await expect(panel).toContainText("568.000 ₽");
      await evidence(page, panel, theme + "-budget-year");
      await panel
        .locator(".budgetMonths button")
        .nth(Number(today().slice(5, 7)) - 1)
        .click();
      await expect(
        panel.getByRole("button", { name: "Месяц", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      for (const [name, file] of [
        ["Месяц", "month"],
        ["Неделя", "week"],
        ["День", "day"],
      ]) {
        await period(name);
        await expect(panel.locator(".budgetFacts").first()).toContainText(
          "115.000 ₽",
        );
        await expect(panel.locator(".budgetFacts").first()).toContainText(
          "32.000 ₽",
        );
        await expect(panel.locator(".budgetFacts").first()).toContainText(
          "83.000 ₽",
        );
        await expect(panel).not.toContainText(/NaN|Infinity/);
        await evidence(page, panel, theme + "-budget-" + file);
      }

      await click("Назад");
      await page
        .getByRole("button", { name: /^Финансовые решения/ })
        .first()
        .click();
      const calc = page.locator(".modelPanel");
      await calc.getByText("Финансовые калькуляторы", { exact: true }).click();
      for (const [i, name] of modes.entries()) {
        await calc
          .getByRole("combobox", { name: "Расчёт", exact: true })
          .selectOption(String(i));
        if (i === 2 || i === 3) {
          await calc.getByLabel("Досрочно сегодня").fill("20000");
          await expect(calc.getByLabel("Досрочно сегодня")).toHaveValue(
            "20.000",
          );
          await expect(calc.locator(".modelVariants button")).toHaveCount(
            i === 2 ? 3 : 5,
          );
          await calc
            .getByRole("button", {
              name: i === 2 ? /Уменьшить платёж/ : /Комбинированная/,
            })
            .click();
          await expect(calc).toContainText("Экономия процентов");
        } else {
          await calc.getByLabel("Взять за основу").selectOption("cash");
          await expect(calc.getByLabel("Начальная сумма")).toHaveValue(
            "93.000,00",
          );
          await expect(calc).toContainText("При 10%");
        }
        await expect(calc.locator(".modelPlot svg")).toBeVisible();
        await calc.locator(".modelPlot input").fill("1");
        await expect(calc.locator(".modelPlot label")).toContainText(
          "Месяц · 1",
        );
        await expect(calc).not.toContainText(/NaN|Infinity/);
        await evidence(
          page,
          calc.locator("h3").first(),
          theme + "-calc-" + name,
        );
      }
      await page
        .locator("nav")
        .getByRole("button", { name: "Обзор", exact: true })
        .click();
      await expect(page.locator(".sum")).toHaveText("93.000 ₽");
      await planning();
      await click("Бюджет");
      await period("Год");
      await expect(panel).toContainText("568.000 ₽");
    },
  );
}
