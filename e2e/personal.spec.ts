import { createServer } from "node:http";
import { once } from "node:events";
import { test, expect, type Page } from "@playwright/test";
const phrase = "Synthetic vault phrase 123";
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function enter(p: Page, origin = "/") {
  await p.goto(origin);
  await p.waitForFunction(() => !!navigator.serviceWorker.controller);
}
async function create(p: Page, legacy = false, origin = "/") {
  await enter(p, origin);
  await button(p, legacy ? "Перенести" : "Создать").click();
  await p.getByLabel("Мастер-фраза").fill(phrase);
  await p.getByLabel("Повторите фразу").fill(phrase);
  const code = await p.locator(".recovery code").innerText();
  await p.getByLabel("Я сохранил").check();
  await button(p, "Создать хранилище").click();
  await expect(p.getByText("Главная · Конфиденциальность")).toBeVisible();
  await p.getByLabel("Показать суммы").click();
  return code;
}
async function inspect(p: Page) {
  return p.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open("capital-personal");
      r.onsuccess = () => resolve(r.result);
    });
    const tx = db.transaction(Array.from(db.objectStoreNames));
    const all = await Promise.all(
      Array.from(db.objectStoreNames).map(
        (key) =>
          new Promise<unknown>((resolve) => {
            const r = tx.objectStore(key).getAll();
            r.onsuccess = () => resolve(r.result);
          }),
      ),
    );
    db.close();
    return JSON.stringify([all, localStorage, sessionStorage]);
  });
}
test("encrypted balances, no plaintext, privacy, local unlock, backup on clean profile", async ({
  page,
  browser,
  context,
  baseURL,
}) => {
  test.setTimeout(80000);
  await page.setViewportSize({ width: 320, height: 780 });
  const code = await create(page);
  await button(page, "Цели").click();
  await button(page, "Добавить квест").click();
  await page.getByLabel("Название квеста").fill("SyntheticQuest");
  await page.locator('.questBoard [name="target"]').fill("12");
  await page.locator('.questBoard [name="deadline"]').fill("2090-12-31");
  await button(page, "Сохранить квест").click();
  await button(page, "Изменить квест").click();
  await page.locator('.questBoard [name="actual"]').fill("6");
  await button(page, "Сохранить квест").click();
  await expect(page.locator(".questBoard")).toContainText("50%");
  await expect(page.locator(".questBoard")).toContainText("История · 2");
  await page.getByLabel("Скрыть суммы").click();
  await expect(page.locator(".questBoard")).toHaveCount(0);
  await page.getByLabel("Показать суммы").click();
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Счета").click();
  await button(page, "Добавить счёт").click();
  await page.getByLabel("Название").fill("SyntheticAlpha");
  await page.getByLabel("Начальный остаток").fill("1200,01");
  await button(page, "Сохранить").click();
  await expect(page.getByText("SyntheticAlpha")).toBeVisible();
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Операции").click();
  await button(page, "Добавить операцию").click();
  await page.getByLabel("Списание").fill("100,02");
  await button(page, "Сохранить").click();
  await expect(page.locator(".record b")).toHaveText("−100,02 ₽");
  await button(page, "Доходы").click();
  await expect(page.locator(".record")).toHaveCount(0);
  await button(page, "Расходы").click();
  await expect(page.locator(".record")).toHaveCount(1);
  await button(page, "Главная").click();
  await expect(page.locator("strong")).toHaveText("1.099,99 ₽");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  const storage = await inspect(page);
  for (const secret of [phrase, code, "SyntheticAlpha", "SyntheticQuest"])
    expect(storage.includes(secret)).toBeFalsy();
  await page.getByLabel("Скрыть суммы").click();
  await expect(page.locator("body")).not.toContainText("₽");
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Счета").click();
  await expect(page.locator("body")).not.toContainText("SyntheticAlpha");
  await page.getByLabel("Показать суммы").click();
  await button(page, "Ещё").click();
  await button(page, "Копии").click();
  const file = page.waitForEvent("download");
  await button(page, "Скачать копию").click();
  const path = await (await file).path();
  await page.getByLabel("Проверить сохранённый файл").setInputFiles(path);
  await expect(page.getByText("Целостность копии подтверждена")).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase + "x");
  await button(page, "Войти").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.locator("strong")).toHaveCount(0);
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await button(page, "Войти").click();
  await expect(page.locator("strong")).toHaveText("1.099,99 ₽");
  await button(page, "Цели").click();
  await expect(page.locator(".questBoard")).toContainText("SyntheticQuest");
  await button(page, "Главная").click();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator("strong")).toBeHidden();
  await context.setOffline(false);
  const next = await browser.newContext({ baseURL });
  const clean = await next.newPage();
  clean.on("dialog", (d) => d.accept());
  await enter(clean);
  await button(clean, "Из файла").click();
  await clean.locator("input[type=file]").setInputFiles(path);
  await clean.getByLabel("Использовать ключ восстановления").check();
  await clean.getByLabel("Ключ восстановления", { exact: true }).fill(code);
  await button(clean, "Проверить копию").click();
  await clean.getByLabel("Показать суммы").click();
  await expect(clean.locator("strong")).toHaveText("1.099,99 ₽");
  await button(clean, "Цели").click();
  await expect(clean.locator(".questBoard")).toContainText("SyntheticQuest");
  await expect(clean.locator(".questBoard")).toContainText("50%");
  await next.close();
});
test("PR4 atomic upgrade converts both generations and blocks downgrade", async ({
  page,
}) => {
  await page.goto("/icon-192.png");
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      const r = indexedDB.open("capital-personal", 2);
      r.onupgradeneeded = () => {
        for (const [name, key] of [
          ["books", "current"],
          ["recovery", "previous"],
        ])
          r.result.createObjectStore(name).put(
            {
              revision: 2,
              book: {
                version: 1,
                entries: [
                  {
                    date: "2026-01-01",
                    id: "a",
                    key: "a",
                    kind: "account",
                    name: "LegacySynthetic",
                    opening: 12344,
                  },
                  {
                    id: "b",
                    date: "2026-01-02",
                    kind: "income",
                    from: "a",
                    to: "",
                    amount: key === "current" ? 1 : 2,
                    interest: 0,
                  },
                ],
              },
            },
            key,
          );
      };
      r.onsuccess = () => {
        r.result.close();
        resolve();
      };
    });
  });
  await create(page, true);
  await expect(page.locator("strong")).toHaveText("123,45 ₽");
  expect((await inspect(page)).includes("LegacySynthetic")).toBeFalsy();
  await page.reload();
  await button(page, "Восстановить доступ").click();
  await page.getByText("Аварийные снимки").click();
  const download = page.waitForEvent("download");
  await page.locator("details button").first().click();
  const path = await (await download).path();
  const snapshot = JSON.parse(
    (await import("node:fs")).readFileSync(path, "utf8"),
  ).snapshot;
  expect(snapshot.chunks[0].data.length).toBeGreaterThan(24);
  expect(
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          const r = indexedDB.open("capital-personal", 2);
          r.onerror = () => resolve(r.error?.name);
          r.onsuccess = () => resolve("open");
        }),
    ),
  ).toBe("VersionError");
});

test("rekey and recover a previous generation without replacing a newer local ledger", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(60000);
  await create(page);
  await button(page, "Ещё").click();
  await button(page, "Безопасность").click();
  await page.getByText("Сменить также DEK", { exact: false }).click();
  await page.getByLabel("Текущая фраза").fill(phrase);
  await page.getByLabel("Новая фраза").fill(phrase + "2");
  await page.getByLabel("Повторите фразу").fill(phrase + "2");
  await page.getByLabel("Я сохранил").check();
  await button(page, "Изменить защиту и заблокировать").click();
  await button(page, "Восстановить доступ").click();
  await page.getByText("Аварийные снимки").click();
  const out = page.waitForEvent("download");
  await page.locator("details button").first().click();
  const path = await (await out).path();
  await button(page, "Из файла").click();
  await page.locator("input[type=file]").setInputFiles(path);
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await button(page, "Проверить копию").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await button(page, "Открыть").click();
  await page.getByLabel("Мастер-фраза").fill(phrase + "2");
  await button(page, "Разблокировать").click();
  await expect(page.locator("strong")).toBeVisible();
  const clean = await browser.newPage({ baseURL });
  clean.on("dialog", (d) => d.accept());
  await enter(clean);
  await button(clean, "Из файла").click();
  await clean.locator("input[type=file]").setInputFiles(path);
  await clean.getByLabel("Мастер-фраза").fill(phrase);
  await button(clean, "Проверить копию").click();
  await expect(clean.getByText("Главная · Конфиденциальность")).toBeVisible();
  await clean.close();
});

test("failed encrypted commit rolls back data and auto-lock clears UI", async ({
  page,
}) => {
  await create(page);
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Счета").click();
  await button(page, "Добавить счёт").click();
  await page.getByLabel("Название").fill("NotCommitted");
  await page.getByLabel("Начальный остаток").fill("777,77");
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "sealed" && key === "current") {
        IDBObjectStore.prototype.put = original;
        throw new DOMException("Test", "QuotaExceededError");
      }
      return original.call(this, value, key);
    };
  });
  await button(page, "Сохранить").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Заблокировать", { exact: true }).click();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await button(page, "Войти").click();
  await expect(page.locator("strong")).toHaveText("0 ₽");
  await expect(page.locator("body")).not.toContainText("NotCommitted");
  await page.clock.install();
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Счета").click();
  await page.clock.fastForward(301000);
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
  await expect(page.locator(".record")).toHaveCount(0);
});
test("short background retains keys behind cover and elapsed absence locks", async ({
  page,
}) => {
  await create(page);
  await page.clock.install();
  const event = async (name: string) =>
    page.evaluate((name) => window.dispatchEvent(new Event(name)), name);
  await event("blur");
  await expect(page.locator("strong")).toBeHidden();
  await page.clock.fastForward(29000);
  await event("focus");
  await expect(page.locator("strong")).toBeVisible();
  await button(page, "Ещё").click();
  await button(page, "Безопасность").click();
  await button(page, "5 минут после сворачивания").click();
  const select = page.getByLabel("Бездействие");
  await expect(select).toHaveValue("300");
  await expect(page.getByLabel("После сворачивания", {exact:true})).toHaveValue("300");
  await event("blur");
  await page.clock.fastForward(90000);
  await event("focus");
  await expect(select).toBeVisible();
  for (const value of ["900", "300", "1800", "60"])
    await select.selectOption(value);
  await event("pagehide");
  await page.clock.fastForward(61000);
  await event("pageshow");
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
});
test("immediate policy drops local access on blur", async ({ page }) => {
  await create(page);
  await button(page, "Ещё").click();
  await button(page, "Безопасность").click();
  await page.getByLabel("После сворачивания").selectOption("0");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
});
for (const hint of [false, true])
  test(
    "shorter timeout and delayed denial with navigator.onLine=" + hint,
    async ({ page, baseURL }) => {
      // Gate the real HTTP response at the origin. WebKit may bypass page.route
      // when a PWA is controlled by its installed service worker.
      let denied = false,
        release!: () => void,
        requested!: () => void;
      const gate = new Promise<void>((r) => {
        release = r;
      });
      const seen = new Promise<void>((r) => {
        requested = r;
      });
      const server = createServer(async (req, res) => {
        if (req.url === "/auth/session" && denied) {
          requested();
          await gate;
          res.writeHead(401).end();
          return;
        }
        if (req.url === "/auth/session" || req.url === "/auth/activity") {
          res
            .writeHead(204, { "X-Capital-Until": String(Date.now() + 1800000) })
            .end();
          return;
        }
        if (req.url === "/api/vault") {
          res.writeHead(req.method === "GET" ? 204 : 503).end();
          return;
        }
        const r = await fetch(new URL(req.url!, baseURL));
        res
          .writeHead(r.status, {
            "Content-Type": r.headers.get("content-type") ?? "text/plain",
            "X-Capital-Until": String(Date.now() + 1800000),
          })
          .end(Buffer.from(await r.arrayBuffer()));
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      if (!addr || typeof addr === "string") throw Error();
      try {
        await create(page, false, "http://127.0.0.1:" + addr.port);
        await button(page, "Ещё").click();
        await button(page, "Безопасность").click();
        await page.clock.install();
        const select = page.getByLabel("Бездействие");
        await select.selectOption("30");
        await select.selectOption("60");
        await page.clock.fastForward(61000);
        await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
        await page.getByLabel("Пароль", { exact: true }).fill(phrase);
        await button(page, "Войти").click();
        await expect(page.locator("strong")).toBeVisible();

        denied = true;
        await page.evaluate((value) => {
          Object.defineProperty(navigator, "onLine", {
            configurable: true,
            value,
          });
          window.dispatchEvent(new Event("blur"));
          window.dispatchEvent(new Event("focus"));
        }, hint);
        await expect(page.locator("strong")).toBeHidden();
        await seen;
        await expect(page.locator("#privacy")).toBeVisible();
        await expect(page.getByText(/v0\.3\.1 candidate/).first()).toBeHidden();
        expect(
          await page
            .locator("#root")
            .evaluate((el) => el.hasAttribute("inert")),
        ).toBe(true);
        await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible({
          timeout: 8000,
        });
        await expect(page.locator("strong")).toHaveCount(0);
        release();
        await expect(
          page.getByText("Требуется вход", { exact: false }).first(),
        ).toBeVisible();
        await expect(page.locator("strong")).toHaveCount(0);
      } finally {
        release();
        server.close();
        server.closeAllConnections();
      }
    },
  );
test("warm return keeps period, search, draft and scroll behind a neutral cover", async ({
  page,
}) => {
  await create(page);
  const resume = async () => {
    const y = await page.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
      return scrollY;
    });
    await expect(page.locator("#privacy")).toBeHidden();
    await expect(page.locator(".connection")).toContainText("В сети");
    expect(await page.evaluate(() => scrollY)).toBe(y);
  };
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Операции").click();
  await page.getByLabel("Поиск").fill("Тест");
  await resume();
  await expect(page.getByLabel("Поиск")).toHaveValue("Тест");
  await button(page, "Главная").click();
  await page.locator(".extraHome > summary").click();
  await page.getByLabel("Предыдущий месяц").first().click();
  const month = page.getByLabel("Вернуться к текущему месяцу").first();
  const before = await month.innerText();
  await page
    .locator("summary")
    .filter({ hasText: "Совокупные активы" })
    .first()
    .click();
  await expect(
    page.getByText("Прочие активы", { exact: true }).first(),
  ).toBeVisible();
  await page.evaluate(() => scrollTo(0, 200));
  await resume();
  expect(await month.innerText()).toBe(before);
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Долги").click();
  await page
    .getByRole("button", { name: /^Добавить / })
    .first()
    .click();
  await page.getByLabel("Кредитор").fill("Тест");
  await page.getByLabel("Начальный долг").fill("1000");
  await page.getByLabel("Обязательный платёж").fill("200");
  await resume();
  await expect(page.getByLabel("Кредитор")).toHaveValue("Тест");
  await button(page, "Сохранить").click();
  await button(page, "Калькулятор досрочного погашения").click();
  await page.getByLabel("Разово").fill("400");
  await expect(page.locator("progress")).toHaveCount(5);
  await page.getByLabel("Скрыть суммы").click();
  await expect(page.locator("progress")).toHaveCount(0);
  await expect(page.getByText("Тест", { exact: true })).toHaveCount(0);
});

test("dashboard shortcuts open the correct forms and privacy removes history", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await create(page);
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await button(page, "Счета").click();
  await button(page, "Добавить счёт").click();
  await page.getByLabel("Название").fill("Synthetic");
  await page.getByLabel("Начальный остаток").fill("100");
  await button(page, "Сохранить").click();
  await expect(page.getByText("Synthetic", { exact: true })).toBeVisible();
  for (const [kind, label] of [
    ["Доход", "Поступление"],
    ["Расход", "Списание"],
  ]) {
    await button(page, "Главная").click();
    await button(page, kind).click();
    await expect(
      page.getByLabel(label, { exact: false }).first(),
    ).toBeVisible();
  }
  await button(page, "Главная").click();
  await page.locator(".windows button").last().click();
  await expect(page.locator(".windows button").last()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByLabel("Скрыть суммы").click();
  await expect(page.locator(".capitalTrend")).toHaveCount(0);
});
test("first expense continues after account creation and nested navigation stays personal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await create(page);
  await button(page, "Расход").click();
  await expect(page.getByText(/Сначала добавьте счёт/)).toBeVisible();
  await page.getByLabel("Название").fill("Тест");
  await page.getByLabel("Начальный остаток").fill("100");
  await button(page, "Сохранить").click();
  await page.getByLabel("Списание").fill("20");
  await button(page, "Сохранить").click();
  await expect(page.locator("form")).toHaveCount(0);
  await button(page, "Главная").click();
  await expect(page.locator(".plot strong")).toHaveText("80 ₽");
  await button(page, "Ещё").click();
  await button(page, "Аналитика").click();
  await button(page, "Назад · Ещё").click();
  await expect(button(page, "Безопасность")).toBeVisible();
  await button(page, "Назад · Главная").click();
  await expect(page.locator(".plot strong")).toHaveText("80 ₽");
});
test("financial summaries reconcile with first expense and respect privacy", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await create(page);
  const click = async (name: string) => button(page, name).click();
  await click("Расход");
  await page.getByLabel("Название").fill("Test wallet");
  await page.getByLabel("Начальный остаток").fill("100");
  await click("Сохранить");
  await page.getByLabel("Списание").fill("20,05");
  await click("Сохранить");
  await expect(page.locator("form")).toHaveCount(0);
  await click("Главная");
  await expect(page.locator(".monthOverview .metric b")).toHaveText(/[-−]20,05\s*₽/);
  const total = page.locator(".finance-summary b");
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await click("Счета");
  await expect(total).toHaveText("79,95 ₽");
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await click("Долги");
  await expect(total).toHaveText("0 ₽");
  await click("Ещё");
  await click("Цели");
  await expect(total).toHaveText("0 из 0");
  await click("Ещё");
  await click("Аналитика");
  await expect(total).toContainText("20,05 ₽");
  await expect(page.locator(".expense-insights .record b")).toHaveText("20,05 ₽");
  await expect(
    page.locator(".compare-row").filter({ hasText: "Расходы" }).locator("b"),
  ).toHaveText("20,05 ₽");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await click("Предыдущий месяц");
  await expect(page.getByText("Нет данных за этот месяц")).toBeVisible();
  await click("Следующий месяц");
  await click("Скрыть суммы");
  await expect(page.locator("body")).not.toContainText("₽");
});
test("forecast compares monthly changes without writing journal and clears on hide", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await create(page);
  const click = async (name: string) => button(page, name).click();
  const before = await inspect(page);
  await click("Ещё");
  await click("Прогноз");
  await click("3 мес.");
  await page.getByLabel("Дополнительный доход, ₽").fill("100,05");
  await page.getByLabel("Дополнительные расходы, ₽").fill("120");
  await expect(page.locator(".finance-summary b")).toHaveText("-59,85 ₽");
  await expect(page.getByText("Платёжный календарь")).toBeVisible();
  await expect(page.getByText(/Нехватка до поступлений/)).toContainText(
    "120 ₽",
  );
  await page
    .locator("summary")
    .filter({ hasText: "· минимум" })
    .first()
    .click();
  await expect(
    page.getByText("До поступлений", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(/Первый дефицит/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.getByLabel("Сумма решения, ₽").fill("1000");
  await page.getByLabel("Накопления, % годовых").fill("12");
  await page.getByLabel("Инвестиции, % годовых").fill("-10");
  const sim = page.locator("article").filter({ hasText: "Симулятор решений" });
  await expect(page.getByRole("heading",{name:"Устойчивость бюджета"})).toBeVisible();
  await page.getByLabel("Минимум на счёте, ₽").fill("250");
  await expect(sim).toContainText("Ещё до решения");
  await sim.locator("summary").filter({ hasText: "Покупка" }).click();
  await expect(sim).toContainText("-1.059,85 ₽");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await click("Сбросить сценарий");
  await expect(page.locator(".finance-summary b")).toHaveText("0 ₽");
  await page.getByLabel("Дополнительный доход, ₽").fill("42");
  await click("Скрыть суммы");
  await expect(page.locator("body")).not.toContainText("₽");
  await click("Показать суммы");
  await expect(page.getByLabel("Дополнительный доход, ₽")).toHaveValue("");
  await expect(page.getByLabel("Сумма решения, ₽")).toHaveValue("");
  expect(await inspect(page)).toBe(before);
});
test("debt calculator shows extra allocation, future cash gap and hides private results", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await create(page);
  const click = async (name: string) => button(page, name).click();
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await click("Долги");
  await click("Добавить обязательство");
  await page.getByLabel("Кредитор").fill("Тестовый банк");
  await page.getByLabel("Начальный долг").fill("100");
  await page.getByLabel("Годовая ставка").fill("12");
  await page.getByLabel("Обязательный платёж").fill("60");
  await click("Сохранить");
  await expect(page.locator("form")).toHaveCount(0);
  await click("Калькулятор досрочного погашения");
  await page.getByLabel("Разово в первый платёж").fill("90");
  const row = page
    .locator("summary")
    .filter({ hasText: "Лавина · сократить срок" });
  await row.click();
  const panel = row.locator("..");
  await expect(panel.getByText("41 ₽", { exact: true }).first()).toBeVisible();
  await expect(panel.getByText(/Первый дефицит/)).toBeVisible();
  await expect(
    panel.getByText("0,41 ₽", { exact: true }).first(),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await click("Скрыть суммы");
  await expect(page.locator("body")).not.toContainText("Тестовый банк");
});
test("saving scenario checks deadline and clears without writing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await create(page);
  const click = async (name: string) => button(page, name).click();
  await click("Ещё");
  await click("Цели");
  await click("Добавить цель");
  const form = page.locator("form");
  for (const [name, value] of [
    ["name", "Резерв"],
    ["target", "1000"],
    ["saved", "100"],
    [
      "due",
      new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(
        new Date(),
      ),
    ],
  ]) {
    await form.locator('[name="' + name + '"]').fill(value);
  }
  await click("Сохранить");
  await click("Главная");
  await click("Изменить");
  await expect(page.getByLabel("Название")).toHaveValue("Резерв");
  await expect(page.locator('[name="limit"]')).toHaveCount(0);
  await page.getByLabel("Название").fill("Подушка");
  await click("Сохранить");
  await expect(page.getByText("Подушка", { exact: true })).toBeVisible();
  await click("Цели");
  const open = page.getByText("Проверить свой взнос", { exact: true });
  await open.click();
  const before = await inspect(page);
  const field = page.getByLabel("Мой взнос в месяц");
  await field.fill("0");
  await expect(page.getByText("Без взносов цель не достигается")).toBeVisible();
  await field.fill("899,99");
  await expect(page.getByText("Не хватит к сроку · 0,01 ₽")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await field.fill("900");
  await expect(page.getByText("Успеваете к сроку")).toBeVisible();
  await click("Скрыть суммы");
  await expect(field).toHaveCount(0);
  await click("Показать суммы");
  await open.click();
  await expect(field).toHaveValue("");
  expect(await inspect(page)).toBe(before);
});
test("allocation protects reserve on mobile without writing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await create(page);
  const click = async (name: string) => button(page, name).click();
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await click("Счета");
  await click("Добавить счёт");
  await page.getByLabel("Название").fill("Кошелёк");
  await page.getByLabel("Начальный остаток").fill("1500");
  await page.getByLabel("Дата открытия").fill("2025-11-02");
  await click("Сохранить");
  await page.getByText("Кошелёк", { exact: true }).waitFor();
  await click("Ещё");
  await click("Цели");
  for (const [name, due] of [
    ["А", "2090-02-01"],
    ["Б", "2090-03-01"],
  ]) {
    await click("Добавить цель");
    for (const [k, v] of [
      ["name", name],
      ["target", "1000"],
      ["due", due],
      ["saved", "0"],
    ])
      await page.locator('form [name="' + k + '"]').fill(v);
    await click("Сохранить");
    await page.getByText(name, { exact: true }).first().waitFor();
  }
  const before = await inspect(page);
  await page.getByText("Распределение между целями").click();
  const f = page.getByLabel("Неприкосновенный резерв");
  await f.fill("300");
  await expect(
    page.getByText("Дополнительно · 200 ₽", { exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await click("Мой порядок");
  await click("Выше");
  await expect(page.getByText("1. Б", { exact: true })).toBeVisible();
  await page.getByText("Сравнить остатки по целям").click();
  await expect(page.getByText("Мой порядок · 800 ₽")).toBeVisible();
  await page.getByLabel("Без доходов все 12 месяцев").check();
  await page.getByText("Резерв при потере дохода").click();
  await expect(page.getByText(/Расходы не запланированы/)).toBeVisible();
  await expect(page.getByText(/Полных месяцев без дохода по плану/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await click("Скрыть суммы");
  await expect(f).toHaveCount(0);
  await click("Показать суммы");
  await expect(f).toHaveValue("");
  expect(await inspect(page)).toEqual(before);
});

test("budget reconciles a partial expense without a second debit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await create(page);
  const click = async (name: string) => button(page, name).click();
  await click("Расход");
  await page.getByLabel("Название").fill("Test wallet");
  await page.getByLabel("Начальный остаток").fill("100");
  await click("Сохранить");
  await page.getByLabel("Списание").fill("20");
  await click("Сохранить");
  await expect(page.locator("form")).toHaveCount(0);
  await click("Главная");
  await click("Расход");
  await page.getByLabel("Списание").fill("30");
  await page.locator('input[name="plan"]').check();
  await click("Сохранить");
  await expect(page.locator("form")).toHaveCount(0);
  await click("Финансы");
  await click("Бюджет");
  const remaining = page
    .getByText("Прогноз остатка")
    .locator("..")
    .locator("b");
  await expect(remaining).toHaveText("50 ₽");
  const link = page.getByLabel(/Факт · Test wallet/);
  await link.selectOption({ index: 1 });
  await expect(remaining).toHaveText("70 ₽");
  await link.selectOption({ index: 0 });
  await expect(remaining).toHaveText("50 ₽");
});
test("stress shows shortfall, resets and hides money", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await create(page);
  await button(page, "Ещё").click();
  await button(page, "Прогноз").click();
  await page.getByText("Финансовый стресс-тест", { exact: true }).click();
  await page.getByLabel("Разовая трата сегодня").fill("21,05");
  await expect(page.getByText("Дополнительно нужно · 21,05 ₽")).toBeVisible();
  await button(page, "Убрать стресс").click();
  await expect(page.getByText("Дополнительно нужно · 0 ₽")).toBeVisible();
  await page.getByLabel("Скрыть суммы").click();
  await expect(page.locator("body")).not.toContainText("₽");
});

test("one navigation and both forecast paths after unlock", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await create(page);
  await expect(page.locator("nav")).toHaveCount(1);
  await expect(page.locator("nav button")).toHaveText([
    "Главная",
    "Финансы",
    "Цели",
    "Рынки",
    "Ещё",
  ]);
  await expect(page.getByText("Демо", { exact: true })).toHaveCount(0);
  await expect(button(page, "Личное хранилище")).toHaveCount(0);
  await page.getByText("Прогноз капитала →").click();
  await expect(page.getByText("Финансовый стресс-тест")).toBeVisible();
  await button(page, "Назад · Главная").click();
  await button(page, "Ещё").click();
  await button(page, "Прогноз").click();
  await expect(page.getByText("Финансовый стресс-тест")).toBeVisible();
  await button(page, "Заблокировать").click();
  await expect(page.locator("nav")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
});

test("private dashboard, theme persistence and forecast shortcut", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 710 });
  await page.emulateMedia({ colorScheme: "dark" });
  await enter(page);
  const toggle = page.getByRole("switch", { name: "Тёмная тема" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.locator(".privateHome")).toHaveCount(0);
  await expect(page.locator(".plot strong, .plot [role=slider]")).toHaveCount(
    0,
  );
  await toggle.click();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await create(page);
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  const click = async (name: string) => button(page, name).click();
  await page.getByRole("button", { name: "Финансы", exact: true }).click();
  await click("Счета");
  await click("Добавить счёт");
  await page.getByLabel("Название").fill("Кошелёк");
  await page.getByLabel("Начальный остаток").fill("1500");
  await page.getByLabel("Дата открытия").fill("2025-11-02");
  await click("Сохранить");
  await page.getByText("Кошелёк", { exact: true }).waitFor();
  await click("Главная");
  const chart = page.getByRole("slider", { name: "История капитала" });
  await chart.click();
  await expect(chart).toHaveCSS("outline-style", "none");
  await chart.press("Home");
  await expect(chart).toHaveAttribute("aria-valuenow", "0");
  await button(page, "Заблокировать").click();
  await expect(page.locator(".signIn input[type=password]")).toHaveCount(1);
  await expect(page.locator(".privateHome, .shortcuts, .accessOptions")).toHaveCount(0);
  await expect(page.locator(".plot strong, .plot [role=slider]")).toHaveCount(
    0,
  );
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await button(page, "Войти").click();
  await expect(chart).toBeVisible();
});

test("home debt summary leads to calendar and respects privacy", async ({page}) => {
  await page.setViewportSize({width:320,height:780});
  await create(page);
  const click = async (name:string) => button(page, name).click();
  await click("Финансы");
  await click("Долги");
  await click("Добавить обязательство");
  await page.getByLabel("Кредитор").fill("Банк Север");
  await page.getByLabel("Годовая ставка").fill("12");
  await page.getByLabel("Начальный долг").fill("100");
  await page.getByLabel("Обязательный платёж").fill("60");
  await page.getByLabel("Следующий платёж").fill(new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Moscow"}).format(new Date()));
  await click("Сохранить");
  const card = page.locator(".debtMonth");
  await expect(card).toContainText("60 ₽");
  await click("Главная");
  await expect(card).toContainText("Банк Север");
  await expect(card).toContainText("нехватка");
  await page.locator(".cashCalendar summary").click();
  await expect(page.locator(".cashCalendar")).toContainText("Не хватает в течение дня");
  await click("К платежам по долгам →");
  await page.getByText("Debt Free · План выхода из долгов").click();
  await page.getByLabel("Дополнительно каждый месяц, ₽", {exact:true}).fill("10");
  await expect(page.getByText("Прогноз погашения", {exact:true})).toBeVisible();
  await expect(card).toContainText("Зачтено");
  await click("Сверить с бюджетом →");
  await expect(page.getByText("Сверка планов")).toBeVisible();
  await click("Главная");
  await click("Скрыть суммы");
  await expect(card).toHaveCount(0);
});

test("quest quick updates earn XP once and filters respect privacy", async ({page}) => {
  await page.setViewportSize({width:320,height:780});
  await create(page);
  await button(page,"Цели").click();
  await button(page,"Добавить квест").click();
  const panel = page.locator(".questBoard");
  await panel.locator('[name="kpi"]').fill("SyntheticSteps");
  await panel.locator('[name="target"]').fill("10");
  await panel.locator('[name="deadline"]').fill("2090-10-10");
  await button(page,"Сохранить квест").click();
  await expect(panel.locator(".questPace")).toContainText("Нет старта");
  await button(page,"Главная").click();
  await expect(page.locator(".questFocus")).toContainText("SyntheticSteps");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.getByLabel("Скрыть суммы").click();
  await expect(page.locator(".questFocus")).toHaveCount(0);
  await page.getByLabel("Показать суммы").click();
  await button(page,"К квестам →").click();
  for (const n of [10,4,10]) {
    await button(page,"Обновить факт").click();
    await panel.locator('[name="value"]').fill(String(n));
    await button(page,"Записать результат").click();
    await expect(panel.locator(".record progress")).toHaveJSProperty("value",n/10);
    await expect(panel.locator(".questScore span")).toHaveText("100 XP");
  }
  await panel.getByRole("button",{name:"Активные",exact:true}).click();
  await expect(panel.locator(".record")).toHaveCount(0);
  await panel.getByRole("button",{name:"Готово",exact:true}).click();
  await expect(panel.locator(".record")).toHaveCount(1);
  await page.getByLabel("Скрыть суммы").click();
  await expect(panel).toHaveCount(0);
});

test("portfolio on a narrow phone supports revaluation and privacy",async({page})=>{
  await page.setViewportSize({width:320,height:740});
  await create(page);
  const click=(name:string)=>button(page,name).click();
  await click("Рынки");
  await click("Мои активы");
  await click("Добавить актив");
  await page.getByLabel("Название").fill("Тестовый фонд");
  await page.locator('form [name="opening"]').fill("100");
  await click("Сохранить");
  await expect(page.getByText("Тестовый фонд",{exact:true}).first()).toBeVisible();
  await click("Рынки");
  await click("Переоценить");
  await expect(page.getByLabel("Вид операции")).toHaveValue("value");
  await page.locator('form [name="amount"]').fill("125");
  await click("Сохранить");
  await expect(page.locator('form [name="amount"]')).toHaveCount(0);
  await click("Рынки");
  await expect(page.locator(".invest .hero")).toContainText("+25");
  await expect(page.locator(".holding .delta").first()).toHaveAttribute("data-sign","gain");
  await expect(page.locator(".holding")).toContainText("Тестовый фонд");
  await page.locator(".holding > summary").click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.getByLabel("Скрыть суммы").click();
  await expect(page.locator(".invest")).toHaveCount(0);
});

test("sample edits never reach the personal vault",async({page})=>{
  await page.setViewportSize({width:320,height:780});
  await create(page);
  const click=(name:string)=>button(page,name).click();
  const before=await inspect(page);
  await click("Открыть пример");
  await expect(page.locator(".dayBudget")).toContainText("До зарплаты");
  await expect(page.locator(".dayBudget .dailyPair")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  const start=await page.locator(".plot strong").innerText();
  await click("Расход");
  await page.getByLabel("Списание").fill("123");
  await click("Сохранить");
  await expect(page.locator("form")).toHaveCount(0);
  await click("Главная");
  await expect(page.locator(".plot strong")).not.toHaveText(start);
  await click("Перевод");
  await expect(page.getByLabel("Вид операции")).toHaveValue("transfer");
  await click("Ещё");
  await expect(button(page,"Копии")).toHaveCount(0);
  await click("Выйти из примера");
  await expect(page.locator(".dayBudget")).toHaveCount(0);
  expect(await inspect(page)).toEqual(before);
  await click("Открыть пример");
  await expect(page.locator(".plot strong")).toHaveText(start);
});

test("home layout survives navigation and isolates trial goals",async({page})=>{
  await page.setViewportSize({width:320,height:780});
  await create(page);
  const click=(n:string)=>button(page,n).click();
  await click("Открыть пример");
  const rows=page.locator(".goalLine");
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText("Обучение");
  await click("Закрепить Отпуск");
  await expect(rows.first()).toContainText("Закреплена");
  await expect(rows.first()).toContainText("Отпуск");
  await click("Настроить главную");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.getByLabel("До зарплаты",{exact:true}).uncheck();
  await click("Выше · Быстрые действия");
  await click("Готово");
  await expect(page.locator(".homeBlock").first()).toHaveAttribute("data-block","actions");
  await expect(page.locator(".dayBudget")).toHaveCount(0);
  await expect(page.locator(".payList")).toBeVisible();
  await click("Цели");await click("Главная");
  await expect(rows.first()).toContainText("Отпуск");
  await click("Выйти из примера");
  await expect(page.locator(".homeBlock").first()).toHaveAttribute("data-block","capital");
  await click("Настроить главную");
  await page.getByRole("checkbox",{name:"Капитал и график",exact:true}).uncheck();
  await click("Готово");await click("Ещё");await click("Главная");
  await expect(page.locator(".capitalTrend")).toHaveCount(0);
  await click("Настроить главную");await click("Вернуть стандартный вид");await click("Готово");
  await expect(page.locator(".capitalTrend")).toBeVisible();
});

test("catalog adds a fractional holding and preserves it across navigation",async({page})=>{
  await page.setViewportSize({width:320,height:780});
  await create(page);
  const click=(n:string)=>button(page,n).click();
  await click("Рынки"); await click("Каталог");
  await click("CS2");await page.getByLabel("Найти актив").fill("AK-47 Redline");
  await expect(page.locator(".assetPick")).toHaveCount(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await click("Крипто"); await page.getByLabel("Найти актив").fill("BTC");
  await page.locator(".assetPick").click();
  await page.getByLabel("Количество",{exact:true}).fill("0,25");
  await page.getByLabel("Цена за единицу").fill("1000");
  await click("Добавить в портфель");
  await expect(page.locator(".invest .hero strong")).toContainText("250");
  await click("Главная");await expect(page.locator(".plot strong")).toContainText("250");
  await expect(page.locator(".marketTile")).toContainText("250");
  await click("Открыть портфель");await page.locator(".holding > summary").click();
  await click("Открыть карточку · сегодня");
  await expect(page.locator(".desk")).toContainText("0,25 шт.");
  await page.getByLabel("Цена за единицу").fill("1200");
  await click("Записать в журнал");
  await expect(page.locator(".invest .hero strong")).toContainText("300");
  await expect(page.locator(".holding")).toHaveCount(1);
});

test("switching at sign-in keeps only a blank sign-in illustration",async({page})=>{
  await create(page);
  await page.reload();
  const password=page.getByLabel("Пароль",{exact:true});
  await password.fill("not-a-real-password");
  await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
  await expect(page.locator("#privacy p")).toBeHidden();
  await expect(page.locator(".loginRest")).toBeVisible();
  await expect(page.locator(".loginRest")).not.toContainText("not-a-real-password");
  await expect(page.locator('input[name="password"]')).toBeHidden();
  await expect(page.locator("#root")).toHaveJSProperty("inert",true);
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(password).toBeVisible();
  await expect(page.locator(".loginRest")).toBeHidden();
  await password.fill(phrase);
  await button(page,"Войти").click();
  await expect(page.locator(".signIn")).toHaveCount(0);
  await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
  await expect(page.locator("#privacy p")).toBeVisible();
});

test("compact blocks remember choices and explanations stay tucked away",async({page})=>{
  await page.setViewportSize({width:320,height:780});
  await create(page);
  const click=(n:string)=>button(page,n).click();
  await click("Открыть пример");
  await click("Свернуть До зарплаты");
  await expect(page.locator(".dayBudget")).toBeHidden();
  await expect(page.locator(".payList")).toBeVisible();
  await click("Рынки");
  await expect(page.getByText("С остатком",{exact:true})).toHaveCount(0);
  await expect(page.locator(".holding .delta").first()).toBeVisible();
  await click("Главная");
  await click("Развернуть До зарплаты");
  const help=page.locator(".dayBudget .hint");
  await expect(help.locator("div")).toBeHidden();
  await help.locator("summary").click();
  await expect(help.locator("div")).toBeVisible();
  await click("Свернуть Мои цели");
  await expect(page.locator(".goalShelf")).toBeHidden();
  await click("Развернуть Мои цели");
  await expect(page.locator(".goalLine")).toHaveCount(5);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
});
