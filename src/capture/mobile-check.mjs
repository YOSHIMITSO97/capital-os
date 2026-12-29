// Run after a local build. Never point this check at an online profile.
import { readFile } from "node:fs/promises";
import { preview } from "vite";
import { chromium, webkit, expect } from "@playwright/test";

// Two rows of synthetic positions in an ordinary PDF text layer.
// Offsets are byte offsets because every character in this fixture is ASCII.
function positionsPdf() {
  const cells = [
    ["Ticker", "Quantity", "Price", "Currency"],
    ["LKOH", "10", "6200", "RUB"],
    ["SU26238RMFS4", "20", "850", "RUB"],
  ];
  const body = cells
    .flatMap((row, y) =>
      row.map(
        (txt, x) =>
          "BT /F1 11 Tf " +
          (40 + x * 135) +
          " " +
          (720 - y * 18) +
          " Td (" +
          txt +
          ") Tj ET",
      ),
    )
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + body.length + " >>\nstream\n" + body + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  let xref = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  objects.forEach((value, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + value + "\nendobj\n";
  });
  return Buffer.from(
    pdf +
      xref +
      "trailer\n<< /Size " +
      (objects.length + 1) +
      " /Root 1 0 R >>\nstartxref\n" +
      pdf.length +
      "\n%%EOF\n",
    "ascii",
  );
}

const csp = (await readFile("worker/index.js", "utf8")).match(
  /"Content-Security-Policy",\s*"(default-src 'self'[^"]+)"/,
)?.[1];
if (!csp) throw Error("Проверьте CSP Worker перед локальным тестом");
const lines = (
  await readFile(new URL("./beta054.profile.txt", import.meta.url), "utf8")
)
  .trim()
  .split(/\r?\n/);
const server = await preview({
  build: { outDir: process.env.CAPTURE_DIST || "dist" },
  preview: {
    port: 4254,
    host: "127.0.0.1",
    strictPort: true,
    headers: { "Content-Security-Policy": csp },
  },
});
try {
  for (const name of ["chromium", "webkit"]) {
    const browser =
      name === "chromium"
        ? await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
        : await webkit.launch();
    const page = await browser.newPage({
      viewport: { width: 393, height: 852 },
      hasTouch: true,
      isMobile: true,
      locale: "ru-RU",
    });
    page.setDefaultTimeout(25000);
    const b = (name) => page.getByRole("button", { name, exact: true }).first();
    const click = (name) => b(name).click();
    let outside = 0;
    page.on("request", (r) => {
      if (
        /^https?:/.test(r.url()) &&
        !r.url().startsWith("http://127.0.0.1:4254/")
      )
        outside++;
    });
    page.on("pageerror", (err) => console.log("error", err.message));
    try {
      const started = Date.now();
      await page.goto("http://127.0.0.1:4254/");
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await click("Создать");
      const pw = "Synthetic test phrase 0303267";
      await page.getByLabel("Мастер-фраза").fill(pw);
      await page.getByLabel("Повторите фразу").fill(pw);
      await page.getByLabel("Я сохранил").check();
      await click("Создать хранилище");
      await click("Показать суммы");
      await click("Включить Signature 2.2 и Capture");
      await click("Рассказать о финансах");
      const capture = page.locator(".capture05");
      await expect(capture).toContainText("Приложение не записывает звук.");
      await page
        .getByLabel("Описание финансов")
        .fill(lines.slice(0, 4).join("\n"));
      await expect(capture).toContainText("Найдено 4");
      await click("Разобрать");
      await expect(capture).toContainText("4 найдено · 4 выбрано");
      await click("Дополнить");
      await click("Фото");
      const photo = await page.evaluate(async () => {
        const c = document.createElement("canvas");
        c.width = 760;
        c.height = 200;
        const g = c.getContext("2d");
        g.fillStyle = "white";
        g.fillRect(0, 0, 760, 200);
        g.font = "28px sans-serif";
        g.fillStyle = "black";
        g.fillText("Кредитная карта Альфа-Банка", 32, 50);
        g.fillText("Лимит 85000 ₽. Задолженность 0 ₽", 32, 100);
        g.fillText("Льготный период 60 дней", 32, 150);
        return c.toDataURL();
      });
      const png = {
        name: "synthetic.png",
        mimeType: "image/png",
        buffer: Buffer.from(photo.split(",")[1], "base64"),
      };
      const pdf = {
        name: "synthetic.pdf",
        mimeType: "application/pdf",
        buffer: positionsPdf(),
      };
      const txt = {
        name: "synthetic.txt",
        mimeType: "text/plain",
        buffer: Buffer.from(
          lines.slice(5, 12).concat(lines.slice(14)).join("\n"),
        ),
      };
      await page
        .getByTestId("capture-files")
        .setInputFiles([png, { ...png, name: "repeat.png" }, pdf, txt]);
      await expect(capture).toContainText("Обработано 4 из 4");
      await expect(capture.locator("[data-state=duplicate]")).toHaveCount(1);
      await expect(capture).toContainText(
        "Автоматическое распознавание недоступно",
      );
      const field = page.getByLabel("Текст из источника Фото 1");
      await field.fill(lines[4]);
      await click("Использовать текст");
      await click("Проверить документы · 3");
      await expect(capture.locator('[data-stat="0"] strong')).toHaveText("16");
      const checks = Number(
        await capture.locator('[data-stat="2"] strong').innerText(),
      );
      for (let i = 0; i < checks; i++) {
        await capture.locator(".cap55row[data-review=true]").first().click();
        await page.getByLabel(/Проверил сумму/).check();
        await click("Готово");
      }
      await expect(capture.locator('[data-stat="1"] strong')).toHaveText("16");
      await capture.getByText("Влияние на журнал", { exact: true }).click();
      await expect(
        page.locator(".impact").filter({ hasText: "Чистый капитал" }),
      ).toContainText("660 000 ₽");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await click("Подтвердить импорт");
      await page.getByText("История импорта").first().waitFor();
      await expect(capture).toContainText("16 записей");
      await click("Далее");
      await expect(capture).toContainText("Формирование капитала");
      await page.reload();
      await page.getByLabel("Пароль", { exact: true }).fill(pw);
      await click("Войти");
      await b("CAPITAL Capture").waitFor();
      if (await b("Показать суммы").isVisible()) await click("Показать суммы");
      await expect(page.locator(".sum")).toHaveText("-660.000 ₽");
      expect(outside).toBe(0);
      console.log(
        name,
        "PASS",
        checks,
        "confirmations",
        (Date.now() - started) / 1000,
        "s",
        outside,
        "external requests",
      );
    } catch (e) {
      console.error(name, "FAIL", e.message);
      process.exitCode = 1;
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
