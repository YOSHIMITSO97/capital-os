import { test, expect, type Page } from "@playwright/test";
import { reviewFixture } from "./captureReview";
import path from "node:path";
import { mkdir } from "node:fs/promises";

const phrase = "Synthetic Signature journal 058";
const image = "src/signature/media/light-travel-city.webp";
const goalName = "Путешествие в горы";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const click = (p: Page, name: string) => button(p, name).click();
const tab = (p: Page, name: string) =>
  p.locator("nav").getByRole("button", { name, exact: true }).click();
const slider = async (p: Page, name: string, value: string) => {
  const input = p.getByRole("slider", { name, exact: true });
  await input.fill(value);
  await expect(input).toHaveValue(value);
};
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
async function seed(p: Page) {
  for (const [text, old] of [
    ["На счёте Альфа-Банка 120 000 рублей", true],
    ["Получил премию 30 тысяч рублей. Обед 850 рублей.", false],
  ] as const) {
    await click(p, "CAPITAL Capture");
    await p.getByLabel("Описание финансов").fill(text);
    await click(p, "Разобрать");
    if (old) {
      await p.locator(".cap55row").first().click();
      await p.locator(".capture05 input[type=date]").first().fill("2025-11-25");
      const dialog = p.getByRole("dialog");
      await dialog.getByRole("button", { name: "Готово", exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
    await reviewFixture(p);
    await saveAtIdle(p, "Подтвердить импорт");
    await p.getByText("История импорта").first().waitFor();
    await tab(p, "Обзор");
  }
  await expect(p.locator(".sum")).toHaveText("149.150 ₽");
  await tab(p, "Планирование");
  await click(p, "Финансовые цели");
  await click(p, "Добавить цель");
  await p.locator("form [name=name]").fill(goalName);
  const target = p.locator("form [name=target]");
  await target.click();
  await target.pressSequentially("120000,50");
  await expect(target).toHaveValue("120.000,50");
  await target.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
  await target.press("Backspace");
  await expect(target).toHaveValue("12.000,50");
  expect(
    await target.evaluate((el: HTMLInputElement) => el.selectionStart),
  ).toBe(2);
  await target.evaluate((el: HTMLInputElement) => el.setSelectionRange(7, 7));
  await target.press("Backspace");
  await expect(target).toHaveValue("12.000,50");
  await target.fill("1234");
  await target.evaluate((el: HTMLInputElement) => {
    el.setSelectionRange(3, 5);
    document.execCommand("insertText", false, "0");
  });
  await expect(target).toHaveValue("120");
  await target.fill("120 000,50");
  await expect(target).toHaveValue("120.000,50");
  await p.locator("form [name=due]").fill("2035-09-10");
  await p.locator("form [name=saved]").fill("37800,15");
  await saveAtIdle(p, "Сохранить");
  await p.locator("form [name=saved]").waitFor({ state: "hidden" });
  const summary = p.getByText("График накоплений", { exact: true }).first();
  const schedule = summary.locator("..").locator(".row.metric");
  await expect(schedule).toHaveCount(0);
  await summary.click();
  await expect(schedule.first()).toBeVisible();
  expect(
    await schedule.locator("b").evaluateAll((nodes) =>
      nodes.reduce((total, node) => {
        const [whole, cents = "00"] = node
          .textContent!.replaceAll(".", "")
          .split(" ")[0]
          .split(",");
        return total + Number(whole) * 100 + Number(cents);
      }, 0),
    ),
  ).toBe(8220035);
  await summary.click();
  await expect(schedule).toHaveCount(0);
  await tab(p, "Обзор");
}

for (const mode of ["light", "dark"] as const)
  test(
    "0.5.8 · " + mode + " · same data, privacy, cover and restore",
    async ({ page: p, browser, baseURL }) => {
      test.setTimeout(155000);
      p.setDefaultTimeout(15000);
      const shot = (name: string, top = true) =>
        evidence(p, mode + "-" + name, top);
      await setup(p);
      await seed(p);
      let snapshot: string[] | undefined;
      for (const [value, name] of [
        ["classic", "Classic"],
        ["refined", "Signature Refined"],
        ["immersive", "Signature Immersive"],
        ["depth", "Signature Depth"],
      ]) {
        await click(p, "Оформление");
        await p.locator(".sigForm select").first().selectOption(mode);
        await click(p, name);
        await expect(button(p, name)).toHaveAttribute("aria-pressed", "true");
        if (value === "depth") {
          await button(p, name).evaluate((el) =>
            el.scrollIntoView({ block: "center" }),
          );
          expect(
            await p
              .locator(".look58 i,.swatch05 i")
              .evaluateAll((els) => els.every((el) => el.clientWidth > 90)),
          ).toBe(true);
          await shot("styles", false);
          const top = p.locator(".top");
          for (const level of [0, 1, 2, 3]) {
            await slider(p, "Движение фона", String(level));
            await expect(top).toHaveAttribute(
              "data-motion",
              level ? "on" : "off",
            );
          }
          await p.getByLabel("Облегчённый режим").check();
          await expect(top).toHaveAttribute("data-motion", "off");
          await p
            .getByLabel("Облегчённый режим")
            .evaluate((el) => el.scrollIntoView({ block: "center" }));
          await shot("lite", false);
          await p.getByLabel("Облегчённый режим").uncheck();
          await slider(p, "Движение фона", "1");
          await p.emulateMedia({ reducedMotion: "reduce" });
          expect(
            await top.evaluate(
              (el) => getComputedStyle(el, "::before").animationName,
            ),
          ).toBe("none");
          await p.emulateMedia({ reducedMotion: "no-preference" });
        }
        await saveAtIdle(p, "Применить оформление");
        await p.locator(".sigForm").waitFor({ state: "hidden" });
        await expect(p.locator(".s2")).toHaveAttribute("data-look", value);
        await expect(p.locator(".s2")).toHaveAttribute("data-theme", mode);
        await expect(p.locator(".sum")).toHaveText("149.150 ₽");
        const blocks = await p
          .locator(
            ".quick05 button,.deck05 .tile05,.deck05 .h05,.open58,nav button",
          )
          .allTextContents();
        expect(blocks).toEqual(snapshot ?? blocks);
        snapshot = blocks;
        await expect(p.locator('meta[name="theme-color"]')).toHaveAttribute(
          "content",
          mode === "dark" ? "#090f23" : "#eef2f8",
        );
        await shot(value);
      }
      await click(p, "Развернуть график · Чистый капитал");
      await click(p, "Показать таблицу");
      await expect(p.locator("dialog table")).toBeVisible();
      await shot("chart");
      await click(p, "Закрыть график");
      for (const [route, key] of [
        ["Финансы", "accounts"],
        ["Портфель", "portfolio"],
        ["Планирование", "planning"],
        ["Меню", "menu"],
        ["Обзор", "home"],
      ]) {
        await tab(p, route);
        await shot(key);
      }
      for (const [route, key] of [
        ["Операции", "history"],
        ["Платёжный календарь", "calendar"],
        ["CAPITAL Capture", "capture"],
      ]) {
        await click(p, route);
        await shot(key);
        await tab(p, "Обзор");
      }
      const tile = p.locator(".open58").first();
      await tile.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const y = await p.evaluate(() => scrollY);
      expect(y).toBeGreaterThan(0);
      await tile.click();
      const scene = p.locator(".goal-detail58");
      await expect(scene).toContainText(goalName);
      await expect(scene).toContainText("37.800,15 ₽");
      await expect(scene).toContainText("120.000,50 ₽");
      await shot("goal");
      await tab(p, "Финансы");
      await tab(p, "Обзор");
      await expect.poll(() => p.evaluate(() => scrollY)).toBe(y);
      await tile.click();
      await click(p, "Назад к целям");
      await expect.poll(() => p.evaluate(() => scrollY)).toBe(y);
      await tile.click();
      await click(p, "Изменить цель");
      await expect(p.locator("form [name=name]")).toHaveValue(goalName);
      await expect(p.locator("form [name=target]")).toHaveValue("120.000,50");
      await shot("editor");
      await click(p, "Сохранить");
      await p.locator("form [name=saved]").waitFor({ state: "hidden" });
      await click(p, "Назад");
      await expect.poll(() => p.evaluate(() => scrollY)).toBe(y);
      await tab(p, "Планирование");
      await tile.click();
      await click(p, "Обложка");
      await p.getByLabel("Сюжет").selectOption("car");
      await shot("scene");
      await p.getByLabel("Загрузить фотографию").setInputFiles(image);
      await expect(p.locator(".hero58")).toHaveCSS(
        "background-image",
        /data:image\/jpeg/,
      );
      const values = {
        Масштаб: "1.7",
        "По горизонтали": "21",
        "По вертикали": "76",
        Затемнение: "39",
      };
      for (const [key, value] of Object.entries(values))
        await slider(p, key, value);
      await shot("crop");
      await p
        .getByRole("slider", { name: "По вертикали" })
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot("sliders", false);
      await click(p, "Сохранить обложку");
      await expect(button(p, "Обложка")).toBeVisible();
      await shot("photo");
      await click(p, "Обложка");
      await slider(p, "Масштаб", "2.5");
      await click(p, "Отменить настройку");
      await expect(p.locator(".hero58")).toHaveCSS("--scale", "1.7");
      await click(p, "Скрыть суммы");
      await expect(scene).toHaveCount(0);
      await expect(p.locator(".goal05")).not.toContainText(goalName);
      await expect(
        p.locator(
          ".goal05 progress,.goal05 input,.scene-object,.goal05[style]",
        ),
      ).toHaveCount(0);
      await shot("private-goals");
      await click(p, "Показать суммы");
      await tab(p, "Обзор");
      await click(p, "Оформление");
      await p.getByLabel("Своё изображение").setInputFiles(image);
      await p.locator(".back05").waitFor();
      for (const [key, value] of Object.entries(values))
        await slider(p, key, value);
      await click(p, "Применить оформление");
      await p.locator(".sigForm").waitFor({ state: "hidden" });
      await shot("wallpaper");
      await click(p, "Скрыть суммы");
      for (const name of ["Обзор", "Финансы", "Портфель", "Оформление"]) {
        if (name === "Оформление") await click(p, name);
        else await tab(p, name);
        await expect(
          p.locator(
            ".back05,.shade05,.track21,.ring05,.account05,.goal05 progress,.stamp,.thumb21",
          ),
        ).toHaveCount(0);
        await expect(p.locator(".s2")).not.toContainText(
          /149\.150|37\.800|Путешествие в горы|Альфа-Банк/i,
        );
        expect(await p.locator(".s2").innerHTML()).not.toContain(
          "data:image/jpeg",
        );
        if (name === "Обзор") await shot("private");
      }
      await click(p, "Показать суммы");
      await tab(p, "Планирование");
      await click(p, "Финансовые решения");
      const scenarios = p.getByTestId("decisions");
      const choice = scenarios.getByLabel("Сценарий");
      await choice.selectOption("1");
      const trial = scenarios.locator("input:visible").first();
      await trial.fill("2718");
      await click(p, "Скрыть суммы");
      await expect(scenarios.locator("input")).toHaveCount(0);
      expect(await scenarios.innerHTML()).not.toContain(goalName);
      await shot("private-decisions");
      await click(p, "Показать суммы");
      await expect(trial).toHaveValue("2.718");
      await shot("decisions");
      await tab(p, "Меню");
      await click(p, "Копии");
      const download = p.waitForEvent("download");
      await click(p, "Скачать копию");
      const copy = await (await download).path();
      const fresh = await browser.newPage({
        baseURL,
        viewport: { width: 393, height: 852 },
      });
      try {
        fresh.on("dialog", (d) => d.accept());
        await fresh.goto("/");
        await fresh.waitForFunction(() => !!navigator.serviceWorker.controller);
        await click(fresh, "Из файла");
        await fresh.locator("input[type=file]").setInputFiles(copy);
        await fresh.getByLabel("Мастер-фраза").fill(phrase);
        await click(fresh, "Проверить копию");
        await click(fresh, "Показать суммы");
        await expect(fresh.locator(".sum")).toHaveText("149.150 ₽");
        await expect(fresh.locator(".s2")).toHaveAttribute("data-theme", mode);
        await expect(fresh.locator(".back05")).toHaveCSS(
          "object-position",
          "21% 76%",
        );
        await expect(fresh.locator(".track21")).toBeVisible();
        await tab(fresh, "Планирование");
        await fresh.locator(".open58").first().click();
        const hero = fresh.locator(".hero58");
        await expect(hero).toHaveCSS("background-image", /data:image\/jpeg/);
        await expect(hero).toContainText("37.800,15 ₽");
        await click(fresh, "Обложка");
        for (const [name, value] of Object.entries(values))
          await expect(
            fresh.getByRole("slider", { name, exact: true }),
          ).toHaveValue(value);
        await evidence(fresh, mode + "-restored");
        await fresh.context().setOffline(true);
        await fresh.reload();
        await fresh.getByLabel("Пароль", { exact: true }).fill(phrase);
        await click(fresh, "Войти");
        await fresh.locator(".sum").waitFor();
        if (await button(fresh, "Показать суммы").isVisible())
          await click(fresh, "Показать суммы");
        await expect(fresh.locator(".sum")).toHaveText("149.150 ₽");
        await expect(fresh.locator(".back05")).toHaveCSS(
          "object-position",
          "21% 76%",
        );
        await tab(fresh, "Планирование");
        await fresh.locator(".open58").first().click();
        await expect(hero).toHaveCSS("background-image", /data:image\/jpeg/);
        await expect(hero).toHaveCSS("--scale", "1.7");
        await evidence(fresh, mode + "-offline");
      } finally {
        await fresh.close();
      }
    },
  );

test("0.5.8 · навигация Signature и возврат к исходной вкладке", async ({
  page: p,
}) => {
  test.setTimeout(110000);
  await setup(p);
  for (const [section, label, title = label] of [
    ["Обзор", "Операции"],
    ["Обзор", "CAPITAL Capture", "Capture"],
    ["Финансы", "Управление счетами", "Счета"],
    ["Финансы", "Обязательства", "Долги"],
    ["Финансы", "Активы"],
    ["Финансы", "Платёжный календарь", "Календарь"],
    ["Портфель", "Распределение активов", "Инструменты"],
    ["Планирование", "Финансовые цели", "Все цели"],
    ["Планирование", "Бюджет"],
    ["Планирование", "Календарь"],
    ["Планирование", "Прогноз"],
    ["Планирование", "Финансовые решения", "Решения"],
    ["Меню", "Аналитика"],
    ["Меню", "Оформление"],
    ["Меню", "Приёмка на iPhone"],
    ["Меню", "Обратная связь"],
    ["Меню", "Синхронизация"],
    ["Меню", "Копии"],
    ["Меню", "Безопасность"],
  ]) {
    await tab(p, section);
    await p
      .getByRole("button", { name: new RegExp("^" + label) })
      .first()
      .click();
    await expect(p.locator(".topline h1")).toHaveText(title);
    await expect(p.locator(".deck05")).toBeVisible();
    await click(p, "Назад");
    await expect(p.locator("nav [aria-current=page]")).toHaveText(section);
  }
  await p.setViewportSize({ width: 320, height: 680 });
  await tab(p, "Обзор");
  await expect(button(p, "Заблокировать")).toBeVisible();
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await click(p, "Оформление");
  await click(p, "Вернуть прежний интерфейс");
  await expect(button(p, "Включить Signature 2.2 и Capture")).toBeVisible();
  await click(p, "Ещё");
  await click(p, "Бизнес");
  await expect(p.getByText("Раздел в разработке")).toBeVisible();
});
