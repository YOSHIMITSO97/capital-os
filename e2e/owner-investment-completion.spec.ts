import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { reviewFixture } from "./captureReview";

async function evidence(page: Page, name: string, anchor: Locator) {
  await expect(anchor).toBeVisible();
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
  await anchor.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
  });
  await page.screenshot({
    path: path.join(dir, name + ".png"),
    animations: "disabled",
    caret: "hide",
  });
}

const fixture = `Наличные 120000 ₽
Рассрочка 0%:
03.03 — 1200,29 ₽,
апрель–июнь по 400 ₽ третьего числа.
Интернет 234 ₽ четвёртого числа.
Мобильная связь 190 ₽ двадцать второго числа.
Кредитная карта:
лимит 25000 ₽, льготный период 42 дня.
Задолженность погашена.`;

for (const theme of ["light", "dark"])
  test(
    "0.5.8 · " +
      theme +
      " · структурированный импорт, ручной выпуск, купон и FIFO",
    async ({ page }) => {
      test.setTimeout(110000);
      page.setDefaultTimeout(15000);
      const click = (name: string) =>
        page.getByRole("button", { name, exact: true }).first().click();
      // Check the visible result immediately, with the original assertion
      // deadline. Before initiating the NEXT independent trade, also require
      // the preceding attempt to reach the real preview server and settle.
      // owner-gesture.spec covers a second submission inside an active push.
      const saveAndCheck = async (
        label: string,
        verify: () => Promise<void>,
      ) => {
        await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url().includes("/api/vault") && r.request().method() === "PUT",
          ),
          (async () => {
            await click(label);
            await verify();
          })(),
        ]);
        await expect(
          page.getByRole("button", { name: /^Ошибка синхронизации/ }).last(),
        ).toBeVisible();
      };
      const tab = (name: string) =>
        page.locator("nav").getByRole("button", { name, exact: true }).click();
      const shot = (name: string, anchor: Locator) =>
        evidence(page, theme + "-" + name, anchor);
      const phrase = "Synthetic manual bond profile 058";
      await page.setViewportSize({ width: 393, height: 852 });
      await page.goto("/");
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await click("Создать");
      await page.getByLabel("Мастер-фраза").fill(phrase);
      await page.getByLabel("Повторите фразу").fill(phrase);
      await page.getByLabel("Я сохранил").check();
      await click("Создать хранилище");
      await click("Показать суммы");
      await click("Включить Signature 2.2 и Capture");
      await click("Оформление");
      await page.locator(".sigForm select").first().selectOption(theme);
      await saveAndCheck("Применить оформление", () =>
        expect(page.locator(".s2")).toHaveAttribute("data-theme", theme),
      );
      await click("CAPITAL Capture");
      await page.getByLabel("Описание финансов").fill(fixture);
      await click("Разобрать");
      await expect(
        page.locator('.cap55stats [data-stat="0"] strong'),
      ).toHaveText("5");
      const plan = page
        .locator(".cap55row[data-review=true]")
        .filter({ hasText: "Рассрочка" });
      await expect(plan).toContainText("2.400,29");
      await shot("capture-structured", plan);
      await plan.click();
      const dialog = page.getByRole("dialog", {
        name: "Редактирование записи",
      });
      const year = String(new Date().getUTCFullYear() + 2);
      await dialog.getByLabel("Сверьте год").selectOption(year);
      await dialog.getByLabel(/весь непогашенный долг/).check();
      const edit = dialog.getByText("Изменить платежи", { exact: true });
      await edit.click();
      const first = dialog.getByLabel("Сумма платежа 1", { exact: true });
      await first.fill("1250,29");
      await expect(first).toHaveValue("1.250,29");
      await expect(dialog).toContainText("2.450,29");
      await expect(dialog).toContainText("03.06." + year);
      await shot("capture-installments", dialog.getByLabel("Сверьте год"));
      await dialog.getByLabel(/Проверил сумму/).check();
      await dialog.getByRole("button", { name: "Готово", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await reviewFixture(page);
      await saveAndCheck("Подтвердить импорт", () =>
        page.getByText("История импорта").first().waitFor(),
      );
      await tab("Обзор");
      await expect(page.locator(".sum")).toHaveText("117.549,71 ₽");
      await tab("Портфель");
      await click("Распределение активов");
      await click("Каталог");
      await page.getByText("Свой инструмент", { exact: true }).click();
      await page.getByLabel("Класс актива").selectOption("bond");
      await page.getByLabel("Название инструмента").fill("Тестовая облигация");
      await page.getByLabel("Тикер, ISIN").fill("TEST-17");
      await click("Открыть инструмент");
      await click("Покупка");
      await expect(
        page.getByRole("button", { name: "Покупка", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await page.getByLabel("Количество", { exact: true }).fill("2");
      const price = page.getByLabel("Цена за единицу");
      await price.fill("1000");
      await expect(price).toHaveValue("1.000");
      await page.getByLabel("НКД на облигацию").fill("1,50");
      await page.getByLabel("Комиссия, ₽").fill("3");
      await page.getByText("Источник и валюта цены", { exact: true }).click();
      await page.getByLabel("Источник", { exact: true }).fill("Выписка");
      await shot("investment-bond", page.getByLabel("НКД на облигацию"));
      const hero = page.locator(".invest .hero");
      await saveAndCheck("Добавить в портфель", () =>
        expect(hero.locator("strong")).toHaveText("2.003 ₽"),
      );
      const holding = page.locator(".holding");
      const open = async () => {
        await page.locator(".holding > summary").click();
        await click("Открыть карточку · сегодня");
      };
      await open();
      await click("Купон");
      await expect(
        page.getByRole("button", { name: "Купон", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await page.getByLabel("Зачислено после удержаний").fill("87");
      await page.getByLabel("Удержанный налог").fill("13");
      await saveAndCheck("Записать в журнал", () =>
        expect(hero).toContainText("+84 ₽"),
      );
      await open();
      await click("Продажа");
      await expect(
        page.getByRole("button", { name: "Продажа", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await page.getByLabel("Количество", { exact: true }).fill("1");
      await price.fill("1100");
      await page.getByLabel("Комиссия, ₽").fill("2");
      await page.getByLabel("Удержанный налог").fill("10");
      await saveAndCheck("Записать в журнал", () =>
        expect(hero.locator("strong")).toHaveText("1.001,50 ₽"),
      );
      await page.locator(".holding > summary").click();
      const lots = holding.getByText("Лоты и себестоимость", { exact: true });
      await lots.click();
      await expect(holding).toContainText("Средневзвешенная");
      await expect(holding).toContainText("Реализовано по сделкам · +85 ₽");
      await expect(holding).toContainText("Осталось 1 шт. на 1.003 ₽");
      await shot(
        "investment-fifo",
        holding.getByText("Средневзвешенная", { exact: true }),
      );
      await tab("Обзор");
      await expect(page.locator(".sum")).toHaveText("117.720,21 ₽");
    },
  );
