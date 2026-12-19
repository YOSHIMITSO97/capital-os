import { test, expect } from "@playwright/test";
test("platform PRF can unlock locally offline and registration can be removed", async ({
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
  await page.getByLabel("Мастер-фраза для регистрации").fill(phrase);
  await click("Подключить ключ устройства");
  await expect(page.getByText("Отключить ключ устройства")).toBeVisible();
  await context.setOffline(true);
  await click("Открыть ключом устройства");
  await expect(page.getByText("Главная · Конфиденциальность")).toBeVisible();
  await click("Ещё");
  await click("Безопасность");
  await click("Отключить ключ устройства");
  await expect(page.getByText("Хранилище заблокировано")).toBeVisible();
  await expect(page.getByText("Открыть ключом устройства")).toHaveCount(0);
});
