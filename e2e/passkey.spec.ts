import { test, expect } from "@playwright/test";
test("master phrase unlocks offline even on a PRF-capable device", async ({
  page,
  context,
  baseURL,
}) => {
  const client = await context.newCDPSession(page);
  await client.send("WebAuthn.enable");
  await client.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const phrase = "Synthetic vault proof 101";
  const origin = new URL(baseURL!);
  origin.hostname = "localhost";
  await page.goto(origin.href);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await click("Создать");
  await page.getByLabel("Мастер-фраза").fill(phrase);
  await page.getByLabel("Повторите фразу").fill(phrase);
  await page.getByLabel("Я сохранил").check();
  await click("Создать хранилище");
  await click("Ещё");
  await click("Безопасность");
  await expect(page.getByLabel("Текущая фраза или ключ")).toBeVisible();
  await expect(page.getByText("Подключить ключ устройства")).toHaveCount(0);
  await expect(page.getByText("Вход одним паролем")).toHaveCount(0);
  await context.setOffline(true);
  await expect(page.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
  await expect(page.getByText("Открыть ключом устройства")).toHaveCount(0);
  await expect(page.getByLabel("Пароль приложения")).toHaveCount(0);
  await page.getByLabel("Пароль", {exact:true}).fill(phrase);
  await click("Войти");
  await expect(page.getByText("Главная · Конфиденциальность")).toBeVisible();
});
