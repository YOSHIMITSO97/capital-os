import { test, expect } from "@playwright/test";

test("Signature · фото цели, новое значение и 16 вариантов оформления", async ({
  page,
}) => {
  test.setTimeout(140000);
  await page.setViewportSize({ width: 393, height: 852 });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const phrase = "Synthetic capture test 123";
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await button("Создать").click();
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await button("Создать хранилище").click();
  await button("Показать суммы").click();
  await button("Включить Signature 2.2 и Capture").click();

  const p = page;
  const click = async (name: string) => button(name).click();
  const btn = button;
  const image = "src/signature/media/light-travel-city.webp";
  await click("Планирование");
  await click("Финансовые цели");
  await click("Добавить цель");
  const edit = async (target: string, saved: string) => {
    await p.locator("form [name=name]").fill("Тестовая поездка");
    await p.locator("form [name=target]").fill(target);
    await p.locator("form [name=due]").fill("2035-09-10");
    await p.locator("form [name=saved]").fill(saved);
    await click("Сохранить");
    await p.locator("form [name=saved]").waitFor({ state: "hidden" });
  };
  await edit("30000", "10000");
  await click("Планирование");
  await p.getByLabel("Фотография цели").setInputFiles(image);
  await p.waitForFunction(() =>
    document
      .querySelector<HTMLElement>(".goal05")
      ?.style.backgroundImage.includes("data:image/jpeg"),
  );
  await click("Финансовые цели");
  await p
    .locator("article")
    .filter({ hasText: "Тестовая поездка" })
    .getByRole("button", { name: "Изменить", exact: true })
    .last()
    .click();
  await edit("40000", "25000");
  await click("Планирование");
  await p.reload();
  await p.getByLabel("Пароль", { exact: true }).fill(phrase);
  await click("Войти");
  await p.locator(".sum").waitFor();
  if (await btn("Показать суммы").count()) await click("Показать суммы");
  await click("Планирование");
  await p.locator(".goal05").waitFor();

  await expect(p.locator(".goal05")).toContainText("25.000 ₽ из 40.000 ₽");
  await expect(p.locator(".goal05")).toContainText("62%");
  await expect(p.locator(".goal05")).toHaveCSS(
    "background-image",
    /data:image\/jpeg/,
  );
  await click("Скрыть суммы");
  await expect(p.locator(".goal05")).not.toContainText("Тестовая поездка");
  await expect(p.locator(".goal05")).not.toHaveCSS(
    "background-image",
    /data:image\/jpeg/,
  );
  await click("Показать суммы");
  await click("Оформление");
  let reference: unknown;
  for (const mode of ["light", "dark"]) {
    await p.locator(".sigForm select").first().selectOption(mode);
    await p.getByLabel("Своё изображение").setInputFiles(image);
    await expect(p.locator(".back05")).toHaveAttribute(
      "src",
      /^data:image\/jpeg/,
    );
    const swatches = p.locator(".swatch05");
    await expect(swatches).toHaveCount(8);
    for (const choice of await swatches.all()) {
      await choice.click();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      const frame = await p.evaluate(() => {
        scrollTo(0, 0);
        return [
          ".sum",
          ".homeDelta",
          ".empty22",
          ".deck05",
          ".deck05 > .duo",
          ".quick05",
          "nav",
        ].map((selector) => {
          const el = document.querySelector(selector)!;
          const { x, y, height } = el.getBoundingClientRect();
          return [
            Math.round(x),
            Math.round(y),
            selector === ".deck05" ? 0 : Math.round(height),
            selector === ".deck05" ? null : el.textContent,
          ];
        });
      });
      if (!reference) reference = frame;
      expect(frame).toEqual(reference);
    }
  }
});
