// Run separately after npm run build. A fresh, loopback-only browser context
// exercises PDF.js and the browser XML reader as well as tabular/plain text.
// For paired screenshots, run once per CAPTURE_THEME=light|dark with
// CAPITAL_EVIDENCE_DIR pointing at an existing folder outside the source tree.
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";
import { documents } from "./capture-corpus.mjs";

test(
  "C46, C54, C57, C58 · пакет из 30 документов, повтор и отмена в локальной сборке",
  { timeout: 180000 },
  async (t) => {
    const server = await preview({
      preview: { host: "127.0.0.1", port: 4224, strictPort: true, open: false },
    });
    let browser;
    t.after(async () => {
      await browser?.close();
      await server.close();
    });
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
    });
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
    });
    page.setDefaultTimeout(12000);
    const url = "http://127.0.0.1:4224";
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).first();
    const phrase = randomUUID();
    const capture = page.locator(".capture05");
    const theme = process.env.CAPTURE_THEME || "light";
    if (!["light", "dark"].includes(theme))
      throw Error("CAPTURE_THEME must be light or dark");
    const shot = async (name, anchor) => {
      if (!process.env.CAPITAL_EVIDENCE_DIR) return;
      const dir = realpathSync(process.env.CAPITAL_EVIDENCE_DIR);
      if (dir === process.cwd() || dir.startsWith(process.cwd() + sep))
        throw Error("Keep review files outside the public source tree");
      if (anchor)
        await anchor.evaluate((el) => el.scrollIntoView({ block: "center" }));
      else await page.evaluate(() => scrollTo(0, 0));
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      });
      await page.screenshot({
        path: join(dir, theme + "-" + name + ".png"),
        animations: "disabled",
        caret: "hide",
      });
    };
    await page
      .context()
      .route(/^https?:\/\//, (route) =>
        new URL(route.request().url()).origin === url
          ? route.continue()
          : route.abort(),
      );
    const unlock = async () => {
      await button("Обзор").click();
      await page.reload();
      await page.getByLabel("Пароль", { exact: true }).fill(phrase);
      await button("Войти").click();
      await button("CAPITAL Capture").waitFor();
      if (await button("Показать суммы").isVisible())
        await button("Показать суммы").click();
    };
    await page.goto(url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await button("Создать").click();
    await page.getByLabel("Мастер-фраза").fill(phrase);
    await page.getByLabel("Повторите фразу").fill(phrase);
    await page.getByLabel("Я сохранил").check();
    await button("Создать хранилище").click();
    await button("Показать суммы").click();
    const enable = page.locator(".enable05");
    await enable.or(button("CAPITAL Capture")).first().waitFor();
    if (await enable.isVisible()) await enable.click();
    if (theme === "dark") {
      await button("Оформление").click();
      await page.locator(".sigForm select").first().selectOption(theme);
      await button("Применить оформление").click();
      await page.locator(".sigForm").waitFor({ state: "hidden" });
    }
    await expect(page.locator(".s2")).toHaveAttribute("data-theme", theme);
    const items = documents();
    const files = items.map((d) => ({
      name: d.name.split("/")[1],
      mimeType: "application/octet-stream",
      buffer: Buffer.from(d.bytes),
    }));
    const previewFiles = async (batch) => {
      await button("CAPITAL Capture").click();
      const input = page.getByTestId("capture-files");
      if (!(await button("Снимки и файлы").isVisible()))
        await capture.getByText("Скриншоты, выписки и таблицы").click();
      await expect(button("Снимки и файлы")).toBeVisible();
      await expect(button("Камера")).toBeVisible();
      // Generic form styling must not expose the two native file pickers.
      await expect(
        capture.locator(".capDocs input[type=file]:visible"),
      ).toHaveCount(0);
      await input.setInputFiles(batch);
      await expect(capture.locator("[data-state=ok]")).toHaveCount(30, {
        timeout: 20000,
      });
      if (batch === files)
        await shot("corpus-queue", capture.locator(".capDocs progress"));
      await button("Проверить документы · 30").click();
      await expect(capture.locator(".cap55stats")).toHaveAttribute(
        "data-found",
        "30",
      );
    };
    await previewFiles(files);
    await expect(capture.locator(".cap55stats")).toHaveAttribute(
      "data-selected",
      "30",
    );
    const review = capture.locator('.cap55stats [data-stat="2"] strong');
    await expect(review).toHaveText(/^\d+$/);
    const count = Number(await review.innerText());
    for (let i = 0; i < count; i++) {
      await capture.locator(".cap55row[data-review=true]").first().click();
      await page.getByLabel(/Проверил сумму/).check();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Готово", exact: true })
        .click();
    }
    await expect(review).toHaveText("0");
    for (const [kind, total] of Object.entries({
      account: 1,
      income: 8,
      expense: 21,
    })) {
      await expect(
        capture.locator(`[data-group=${kind}] .cap55heading small`),
      ).toHaveText(String(total));
    }
    await shot("corpus");
    await page.getByText("Влияние на журнал", { exact: true }).click();
    await expect(
      capture.locator(".impact").filter({ hasText: "Чистый капитал" }),
    ).toContainText("0 ₽ → 59.178,81 ₽");
    await shot(
      "corpus-impact",
      capture.locator(".impact").filter({ hasText: "Чистый капитал" }),
    );
    await button("Подтвердить импорт").click();
    const card = capture
      .locator(".sigCard")
      .filter({ hasText: /№ [0-9a-f]{8} · 30 записей/ });
    await expect(card).toHaveCount(1);
    const sources = {
      csv: "CSV",
      tsv: "CSV",
      txt: "Текст",
      xlsx: "XLSX",
      pdf: "PDF",
    };
    for (let offset = 0; offset < items.length; offset += 12) {
      if (offset) await card.getByRole("button", { name: "Далее" }).click();
      const part = items.slice(offset, offset + 12);
      await expect(card.locator("details")).toHaveCount(part.length);
      for (const [i, d] of part.entries()) {
        const entry = card.locator("details").nth(i);
        await expect(entry).toContainText(d.date);
        const extension = d.name.split(".").pop();
        await expect(entry).toContainText(sources[extension]);
        const summary = await entry.locator("summary").innerText();
        if (extension !== "txt") expect(summary, d.name).toContain(d.title);
        const amount = (Math.abs(d.cents) / 100).toLocaleString("de-DE", {
          minimumFractionDigits: d.cents % 100 === 0 ? 0 : 2,
          maximumFractionDigits: 2,
        });
        expect(summary.split("·").at(-1).trim(), d.name).toBe(amount + " ₽");
      }
    }
    await unlock();
    await expect(page.locator(".sum")).toHaveText("59.178,81 ₽");
    await previewFiles([...files].reverse());
    await expect(capture.locator(".cap55stats")).toHaveAttribute(
      "data-selected",
      "0",
    );
    await expect(button("Подтвердить импорт")).toBeDisabled();
    await expect(capture).toContainText("повторов 30");
    page.once("dialog", (dialog) => dialog.accept());
    await button("Отменить импорт").click();
    await capture.getByRole("button", { name: "История", exact: true }).click();
    await expect(card).toHaveCount(1);
    page.once("dialog", (dialog) => dialog.accept());
    await button("Отменить последний импорт").click();
    await expect(capture).toContainText("Импорт отменён");
    await unlock();
    await expect(page.getByText("С чего начать")).toBeVisible();
    await button("CAPITAL Capture").click();
    await capture.getByRole("button", { name: "История", exact: true }).click();
    await expect(card).toContainText("· отменён");
    await expect(button("Отменить последний импорт")).toHaveCount(0);
    t.diagnostic(
      "30 документов · 59 178,81 ₽ после перезапуска · 30 повторов · отмена сохранена",
    );
  },
);
