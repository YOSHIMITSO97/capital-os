// Requires the existing local dist and node scripts/beta-package.mjs.
// BOTH_ENGINES=1 node --test scripts/beta-browser.test.mjs
// No fixture session, no copied cookies, no deployment, no persistent bindings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { unstable_dev } from "wrangler";
import { chromium, webkit } from "@playwright/test";
process.env.WRANGLER_SEND_METRICS = "false";
const random = () => randomBytes(32).toString("hex");
async function setup(t, ttl) {
  const code = random();
  const server = await unstable_dev("scripts/beta-loopback.js", {
    config: "scripts/wrangler.local.jsonc",
    local: true,
    localProtocol: "https",
    ip: "127.0.0.1",
    port: 0,
    persist: false,
    envFiles: [],
    logLevel: "error",
    experimental: {
      disableDevRegistry: true,
      disableExperimentalWarning: true,
      forceLocal: true,
      watch: false,
    },
    vars: {
      OWNER_PASSWORD: random(),
      BETA_INVITE_DIGEST: createHash("sha256").update(code).digest("hex"),
      BETA_INVITE_UNTIL: String(Date.now() + ttl),
    },
  });
  t.after(() => server.stop());
  const local = "https://127.0.0.1:" + server.port;
  assert.equal(new URL(local).hostname, "127.0.0.1");
  return { code, baseURL: local };
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const synced = (page) =>
  page
    .locator(".sync05 button")
    .filter({ hasText: /^Синхронизировано$/ })
    .waitFor({ timeout: 24000 });
const amount = async (page) => {
  const label = page.locator(".readout .sum");
  await label.filter({ hasText: "16.890 ₽" }).waitFor();
  assert.equal((await label.innerText()).trim(), "16.890 ₽");
};
const batchId = async (page) => {
  await page.getByText("История импорта", { exact: true }).waitFor();
  const batch = page
    .locator(".capture05 .sigCard")
    .filter({ hasText: /№ [0-9a-f]{8} ·/ });
  assert.equal(await batch.count(), 1);
  const details = await batch.locator("summary").allInnerTexts();
  assert.equal(details.length, 3);
  assert.deepEqual(details, [
    "Счёт · 12.840 ₽",
    "Премия · 4.900 ₽",
    "Кафе и рестораны · 850 ₽",
  ]);
  return (await batch.locator("small").first().innerText()).match(
    /№ ([0-9a-f]{8})/,
  )[1];
};
for (const engine of process.env.BOTH_ENGINES
  ? [chromium, webkit]
  : [chromium]) {
  test(
    "Personal Beta · invite, first vault, encrypted Capture sync and second clean context · " +
      engine.name(),
    { timeout: 110000 },
    async (t) => {
      const { code, baseURL } = await setup(t, 150000);
      const phrase = random();
      const browser = await engine.launch(
        engine === webkit
          ? { headless: true }
          : {
              args: ["--ignore-certificate-errors"],
              executablePath: process.env.CHROMIUM_PATH,
            },
      );
      t.after(() => browser.close());
      const errors = [];
      const fresh = async () => {
        const context = await browser.newContext({
          baseURL,
          ignoreHTTPSErrors: true,
          viewport: { width: 393, height: 852 },
        });
        await context.route("**/*", (route) => {
          if (new URL(route.request().url()).origin !== baseURL) {
            errors.push("non-loopback request");
            return route.abort();
          }
          return route.continue();
        });
        const p = await context.newPage();
        p.on("requestfailed", (r) => {
          if (new URL(r.url()).pathname === "/manifest.webmanifest")
            t.diagnostic(
              "Manifest prefetch " + (r.failure()?.errorText || "cancelled"),
            );
        });
        p.setDefaultTimeout(15000);
        p.on("pageerror", (err) => errors.push(err.name));
        p.on("dialog", (d) => d.accept());
        return p;
      };
      let stage = "one-use enrollment";
      const first = await fresh();
      const firstApi = first.context().request;
      const content =
        "На счёте 12840 рублей. Получил премию 4900 рублей. Обед 850 рублей.";
      try {
        assert.equal((await firstApi.get("/api/vault")).status(), 401);
        assert.equal((await first.goto("/")).status(), 401);
        await first.getByLabel("Одноразовый код приглашения").fill(code);
        const [activation] = await Promise.all([
          first.waitForResponse((r) => r.url() === baseURL + "/beta/activate"),
          button(first, "Открыть Personal Beta").click(),
        ]);
        assert.equal(activation.status(), 303);
        assert.equal((await firstApi.get("/auth/session")).status(), 204);
        assert.equal((await firstApi.get("/api/vault")).status(), 204);
        await first.waitForFunction(
          () => navigator.serviceWorker.controller?.state === "activated",
        );
        const manifest = await firstApi.get("/manifest.webmanifest");
        assert.equal(manifest.status(), 200);
        const meta = await manifest.json();
        assert.equal(meta.start_url, "/");
        assert.equal(meta.display, "standalone");
        assert.equal(
          await first
            .locator('link[rel="manifest"]')
            .getAttribute("crossorigin"),
          "use-credentials",
        );
        assert.equal(
          await first.evaluate(async () => {
            const res = await fetch("/manifest.webmanifest", {
              credentials: "include",
            });
            return res.ok && (await res.json()).display === "standalone";
          }),
          true,
        );
        stage = "create vault";
        await button(first, "Создать").click();
        await first.getByLabel("Мастер-фраза").fill(phrase);
        await first.getByLabel("Повторите фразу").fill(phrase);
        assert.ok(
          (await first.locator(".recovery code").innerText()).length > 40,
        );
        await first.getByLabel("Я сохранил").check();
        const [registration] = await Promise.all([
          first.waitForResponse(
            (r) => r.url() === baseURL + "/auth/register-account",
            { timeout: 26000 },
          ),
          button(first, "Создать хранилище").click(),
        ]);
        assert.equal(registration.status(), 204);
        stage = "Signature and introductory flow";
        await first.getByLabel("Показать суммы").click();
        // Only the real beta hostname auto-enables Signature. On the local test
        // host use the existing explicit opt-in just as a visiting owner would.
        if (await first.locator(".enable05").isVisible())
          await first.locator(".enable05").click();
        await synced(first);
        await first
          .getByText("Первоначальное заполнение", { exact: true })
          .waitFor();
        await button(first, "Вставить текст").click();
        stage = "review Capture";
        await first.getByLabel("Описание финансов").fill(content);
        await button(first, "Разобрать").click();
        await first
          .locator('.cap55stats[data-found="3"][data-selected="3"]')
          .waitFor();
        stage = "journal commit and sync";
        const [published] = await Promise.all([
          first.waitForResponse(
            (r) =>
              r.url() === baseURL + "/api/vault" &&
              r.request().method() === "PUT",
            { timeout: 28000 },
          ),
          button(first, "Подтвердить импорт").click(),
        ]);
        assert.equal(published.status(), 204);
        const ref = await batchId(first);
        await synced(first);
        await button(first, "Обзор").click();
        await amount(first);
        const copy = await firstApi.get("/api/vault");
        assert.equal(copy.status(), 200);
        const head = await copy.json();
        assert.ok(head.revision > 1 && head.refs?.length > 0);
        const privateMarkers = [phrase, code, content, "Премия", "Обед"];
        assert.ok(
          !privateMarkers.some((marker) =>
            JSON.stringify(head).includes(marker),
          ),
        );
        const exposed = await first.evaluate(() =>
          JSON.stringify(localStorage),
        );
        assert.ok(!privateMarkers.some((marker) => exposed.includes(marker)));
        for (const id of head.refs) {
          assert.match(id, /^[a-f0-9]{64}$/);
          const response = await firstApi.get("/api/vault/v1/" + id);
          assert.equal(response.status(), 200);
          const text = await response.text();
          assert.ok(!privateMarkers.some((marker) => text.includes(marker)));
        }
        t.diagnostic(
          "Enrollment 303 · account registered 204 · one batch with 3 rows · 16.890 ₽ · revision " +
            head.revision +
            " · " +
            head.refs.length +
            " segments",
        );
        await first.context().close();
        stage = "second isolated context";
        const other = await fresh();
        const api = other.context().request;
        assert.equal((await api.get("/api/vault")).status(), 401);
        assert.equal(
          (
            await api.post("/beta/activate", {
              form: { code },
              headers: { Origin: baseURL },
              maxRedirects: 0,
            })
          ).status(),
          403,
        );
        await other.goto("/");
        assert.equal(
          await other.getByLabel("Одноразовый код приглашения").count(),
          0,
        );
        stage = "account login";
        await other.getByLabel("Пароль", { exact: true }).fill(phrase);
        const [login] = await Promise.all([
          other.waitForResponse((r) => r.url() === baseURL + "/auth/account"),
          button(other, "Войти").click(),
        ]);
        assert.equal(login.status(), 204);
        await other.waitForFunction(() => !!navigator.serviceWorker.controller);
        stage = "remote profile";
        await other.getByLabel("Показать суммы").click();
        await amount(other);
        await synced(other);
        assert.equal(
          (await (await api.get("/api/vault")).json()).tag,
          head.tag,
        );
        await button(other, "CAPITAL Capture").click();
        await button(other, "История").click();
        assert.equal(await batchId(other), ref);
        stage = "replay";
        await button(other, "К вводу").click();
        await other.getByLabel("Описание финансов").fill(content);
        await button(other, "Разобрать").click();
        await other
          .locator('.cap55stats[data-found="3"][data-selected="0"]')
          .waitFor();
        assert.equal(
          await button(other, "Подтвердить импорт").isDisabled(),
          true,
        );
        assert.deepEqual(errors, []);
        t.diagnostic(
          "New context · vault 401 before login · invite replay 403 · account login 204 · verified same tag, batch and balance · duplicate import disabled",
        );
      } catch (error) {
        throw new Error(
          stage +
            " · " +
            error.message
              .replaceAll(code, "[private]")
              .replaceAll(phrase, "[private]")
              .replace(/[A-Za-z0-9+/=_-]{36,}/g, "[redacted]"),
        );
      }
    },
  );
}
