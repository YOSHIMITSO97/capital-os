import { test, expect, type Page } from "@playwright/test";

const phrase = "Synthetic lifecycle fixture 550";
const image = "src/signature/media/light-travel-city.webp";
const click = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true }).first().click();

async function create(page: Page) {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await click(page, "Создать");
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await click(page, "Создать хранилище");
  await click(page, "Показать суммы");
}

async function goal(page: Page) {
  await create(page);
  await click(page, "Включить Signature 2.2 и Capture");
  await click(page, "Планирование");
  await click(page, "Финансовые цели");
  await click(page, "Добавить цель");
  await page.locator("form [name=name]").fill("Тестовая поездка");
  await page.locator("form [name=target]").fill("50000");
  await page.locator("form [name=due]").fill("2035-09-10");
  await page.locator("form [name=saved]").fill("8000");
  await click(page, "Сохранить");
  await page.locator("form [name=saved]").waitFor({ state: "hidden" });
  await click(page, "Планирование");
}

// Tests browser event ordering only. Native iOS sheets, camera and OS
// screenshots require a separate check on the owner's physical device.
async function chooser(page: Page) {
  const opening = page.waitForEvent("filechooser");
  await page.locator('label[aria-label="Заменить фотографию"]').click();
  const picker = await opening;
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator("#privacy")).toHaveAttribute("data-system", "file");
  await expect(page.locator("#privacy p")).toBeHidden();
  await expect(page.locator("#root")).toHaveJSProperty("inert", true);
  await expect(page.locator(".goal05")).toBeHidden();
  return picker;
}

test("Signature · отмена и выбор фото до focus, перезапуск, локальная разблокировка", async ({
  page,
}) => {
  test.setTimeout(80000);
  await goal(page);
  const card = page.locator(".goal05");
  const before = await card.evaluate(
    (el) => getComputedStyle(el).backgroundImage,
  );
  const cancelled = await chooser(page);
  await cancelled
    .element()
    .evaluate((el) => el.dispatchEvent(new Event("cancel")));
  await expect(card).toBeVisible();
  expect(
    await card.evaluate((el) => getComputedStyle(el).backgroundImage),
  ).toEqual(before);

  const picker = await chooser(page);
  await picker.setFiles(image);
  await expect(card).toHaveCSS("background-image", /data:image\/jpeg/);
  await expect(page.locator("#privacy")).toBeHidden();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Разблокировка журнала" }),
  ).toBeVisible();
  await expect(
    page.getByText("После запуска приложения", { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel("Логин")).toHaveValue("owner");
  await expect(page.getByLabel("Логин")).toBeHidden();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await click(page, "Войти");
  await click(page, "Планирование");
  await expect(card).toHaveCSS("background-image", /data:image\/jpeg/);
});

test("Signature · уход в фон важнее диалога, поздний выбор не проходит через блокировку", async ({
  page,
}) => {
  test.setTimeout(80000);
  await goal(page);
  const picker = await chooser(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pagehide"));
  });
  await picker.setFiles(image);
  await expect(page.locator("#privacy p")).toBeVisible();
  await expect(page.locator("#root")).toHaveJSProperty("inert", true);
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 31000;
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("pageshow"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(
    page.getByText("Истекло время работы в фоне.", { exact: false }),
  ).toBeVisible();
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await click(page, "Войти");
  await click(page, "Планирование");
  await expect(page.locator(".goal05")).toBeVisible();
  await expect(page.locator(".goal05")).not.toHaveCSS(
    "background-image",
    /data:image\/jpeg/,
  );
});

for (const [seconds, idle, background, reason] of [
  [10, 45, 30, null],
  [30, 45, 30, "Истекло время работы в фоне."],
  [60, 45, 120, "Истекло время бездействия."],
  [120, 300, 300, null],
] as const) {
  test(`Кредит · возврат через ${seconds} с при настройках ${idle}/${background}`, async ({
    page,
  }) => {
    test.setTimeout(60000);
    await create(page);
    await click(page, "Финансы");
    await click(page, "Долги");
    await click(page, "Добавить обязательство");
    const creditor = page.getByLabel("Кредитор");
    await creditor.fill("Тестовая организация");
    await page.getByLabel("Начальный долг").fill("7000");
    const y = await page.evaluate(
      ({ idle, background, seconds }) => {
        localStorage.setItem("capital-seconds-idle", String(idle));
        localStorage.setItem("capital-seconds-background", String(background));
        window.dispatchEvent(new Event("idle-change"));
        const previous = scrollY;
        window.dispatchEvent(new Event("blur"));
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
        const now = Date.now.bind(Date);
        Date.now = () => now() + seconds * 1000;
        Reflect.deleteProperty(document, "hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
        return previous;
      },
      { idle, background, seconds },
    );
    await expect(page.locator("#privacy")).toBeHidden();
    if (reason) {
      await expect(page.getByText(reason, { exact: false })).toBeVisible();
      await expect(
        page.getByText("Войти в аккаунт", { exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(creditor).toHaveValue("Тестовая организация");
      await expect(page.getByLabel("Начальный долг")).toHaveValue("7.000");
      expect(await page.evaluate(() => scrollY)).toBe(y);
    }
  });
}

test("Capture · меню вставки и возврат без второго нажатия", async ({
  page,
}) => {
  test.setTimeout(60000);
  await create(page);
  await click(page, "Включить Signature 2.2 и Capture");
  await click(page, "CAPITAL Capture");
  const input = page.getByLabel("Описание финансов");
  await input.fill("Тестовая строка");
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText() {
          window.dispatchEvent(new Event("blur"));
          return new Promise<string>((resolve) => {
            window.addEventListener(
              "test-paste",
              () => resolve("И ещё строка"),
              { once: true },
            );
          });
        },
      },
    });
  });
  await click(page, "Вставить из буфера");
  await expect(page.locator("#privacy")).toHaveAttribute(
    "data-system",
    "paste",
  );
  await expect(page.locator("#privacy p")).toBeHidden();
  await expect(input).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("test-paste")));
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("Тестовая строка\nИ ещё строка");
});

test("Signature · смена фона, change до visibilitychange, двойная проверка не нужна", async ({
  page,
}) => {
  test.setTimeout(60000);
  await create(page);
  await click(page, "Включить Signature 2.2 и Capture");
  await click(page, "Оформление");
  const opening = page.waitForEvent("filechooser");
  await page
    .getByLabel("Своё изображение")
    .evaluate((el: HTMLInputElement) => el.click());
  const file = await opening;
  await page.evaluate(() => {
    window.dispatchEvent(new Event("blur"));
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await file.setFiles(image);
  await expect(page.locator("#root")).toHaveJSProperty("inert", true);
  await expect(page.locator('.back05[src^="data:image/jpeg"]')).toHaveCount(0);
  const checks: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/auth/session")) checks.push(req.method());
  });
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.locator(".back05")).toHaveAttribute(
    "src",
    /^data:image\/jpeg/,
  );
  expect(checks).toEqual(["GET"]);
});

test("Приёмка · диагностика включается явно, не собирает текст и очищается при блокировке", async ({
  page,
}) => {
  test.setTimeout(80000);
  await create(page);
  await click(page, "Включить Signature 2.2 и Capture");
  const open = async () => {
    await click(page, "Меню");
    await click(page, "Приёмка на iPhone");
    await page.getByText("Диагностика выбора фото и возврата").click();
  };
  await open();
  const list = page.getByLabel("События возврата");
  await expect(list).toHaveCount(0);
  await click(page, "Включить на 5 минут");
  const item = page
    .locator("details")
    .filter({ hasText: "1. Открытие приложения" })
    .last();
  await item.locator("summary").click();
  await item.getByLabel("Фактический результат").fill("SYNTHETIC SLOT 5471");
  const shot = item.getByLabel("Снимок без личных данных");
  const opening = page.waitForEvent("filechooser");
  await shot.evaluate((el: HTMLInputElement) => el.click());
  const file = await opening;
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await file.setFiles(image);
  await expect(list).toContainText("file • change");
  await expect(list).toContainText("privacy • restored");
  await expect(list).not.toContainText(/SYNTHETIC|travel-city|webp/);
  await click(page, "Выключить и очистить");
  await expect(list).toHaveCount(0);
  await page.getByText("Диагностика выбора фото и возврата").click();
  await click(page, "Включить на 5 минут");
  await click(page, "Обзор");
  await click(page, "Заблокировать");
  await page.getByLabel("Пароль", { exact: true }).fill(phrase);
  await click(page, "Войти");
  await open();
  await expect(list).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Включить на 5 минут" }),
  ).toBeVisible();
});
