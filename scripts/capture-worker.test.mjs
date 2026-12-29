// Standalone integration check. Run from repository root after a local build.
// Run node --test scripts/capture-worker.test.mjs.
// Optional BOTH_ENGINES=1 includes WebKit. CHROMIUM_PATH selects local Chromium.
// The first owner is seeded only through the repository's existing loopback fixture.
// A second empty browser context signs in through the normal account route.
// No cloud environment files, deployment, persistent Worker state or real profiles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { unstable_dev } from "wrangler";
import { chromium, webkit } from "@playwright/test";

process.env.WRANGLER_SEND_METRICS = "false";
const random = () => randomBytes(32).toString("hex");
async function start(t, vars, engine = chromium) {
  const server = await unstable_dev("scripts/local-worker.js", {
    config: "scripts/wrangler.local.jsonc",
    local: true,
    localProtocol: "https",
    ip: "127.0.0.1",
    port: 0,
    persist: false,
    envFiles: [],
    vars,
    logLevel: "error",
    experimental: {
      disableDevRegistry: true,
      disableExperimentalWarning: true,
      forceLocal: true,
      watch: false,
    },
  });
  t.after(() => server.stop());
  const browser = await engine.launch(
    engine === webkit
      ? { executablePath: webkit.executablePath(), headless: true }
      : {
          args: ["--ignore-certificate-errors"],
          executablePath: process.env.CHROMIUM_PATH,
        },
  );
  t.after(() => browser.close());
  const baseURL = "https://127.0.0.1:" + server.port;
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  return { context, api: context.request, baseURL };
}

// Run from the repository root with node --test scripts/capture-worker.test.mjs
// Requires npm run build, local Playwright and Wrangler. No production config.
for (const engine of process.env.BOTH_ENGINES
  ? [chromium, webkit]
  : [chromium]) {
  test(
    "Capture · encrypted profile through the loopback Worker · " +
      engine.name(),
    { timeout: 90000 },
    async (t) => {
      const password = random(),
        phrase = random();
      const { context, baseURL, api } = await start(
        t,
        { OWNER_PASSWORD: password },
        engine,
      );
      assert.equal(new URL(baseURL).hostname, "127.0.0.1");
      const fresh = await context
        .browser()
        .newContext({
          baseURL,
          ignoreHTTPSErrors: true,
          viewport: { width: 393, height: 852 },
        });
      const btn = (p, name) => p.getByRole("button", { name, exact: true });
      const monitor = async (ctx) => {
        const page = await ctx.newPage();
        page.setDefaultTimeout(12000);
        page.on("dialog", (d) => d.accept());
        page.on("pageerror", (error) =>
          t.diagnostic("Page threw " + error.name),
        );
        return page;
      };
      const a = await monitor(context),
        b = await monitor(fresh);
      let step = "initial session";
      const expected = "16.890 ₽";
      const content =
        "На счёте 12840 рублей. Получил премию 4900 рублей. Обед 850 рублей.";
      const history = async (p) => {
        await p.getByText("История импорта", { exact: true }).waitFor();
        const cards = p
          .locator(".capture05 .sigCard")
          .filter({ hasText: /№ [0-9a-f]{8} · 3 записей/ });
        assert.equal(await cards.count(), 1);
        const allEntries = p
          .locator(".capture05 .sigCard")
          .filter({ hasText: /№ [0-9a-f]{8} ·/ });
        assert.equal(await allEntries.count(), 1);
        const summaries = await cards.locator("summary").allInnerTexts();
        assert.equal(summaries.length, 3);
        assert.match(summaries.join(" "), /12840 ₽.*4900 ₽.*850 ₽/);
        return (await cards.locator("small").first().innerText()).match(
          /№ ([0-9a-f]{8})/,
        )[1];
      };
      const synced = async (p) =>
        p
          .locator(".sync05 button")
          .filter({ hasText: /^Синхронизировано$/ })
          .waitFor({ timeout: 18000 });
      const header = async (p) => {
        await p
          .locator(".readout .sum")
          .filter({ hasText: expected })
          .waitFor();
        assert.equal(
          (await p.locator(".readout .sum").innerText()).trim(),
          expected,
        );
      };
      try {
        assert.equal(
          (
            await api.post("/__fixture/session", {
              form: { password },
              headers: { Origin: baseURL },
              maxRedirects: 0,
            })
          ).status(),
          303,
        );
        await a.goto("/");
        await a.waitForFunction(() => !!navigator.serviceWorker.controller);
        step = "encrypted setup";
        const registration = a.waitForResponse(
          (r) =>
            r.url().endsWith("/auth/register-account") && r.status() === 204,
          { timeout: 25000 },
        );
        await btn(a, "Создать").click();
        await a.getByLabel("Мастер-фраза").fill(phrase);
        await a.getByLabel("Повторите фразу").fill(phrase);
        await a.getByLabel("Я сохранил").check();
        await btn(a, "Создать хранилище").click();
        await a.getByLabel("Показать суммы").click();
        await registration;
        step = "Signature opt-in";
        await a.locator(".enable05").click();
        await synced(a);
        step = "capture analysis";
        await btn(a, "CAPITAL Capture").click();
        await a.getByLabel("Описание финансов").fill(content);
        await btn(a, "Разобрать").click();
        await a.getByText("3 найдено · 3 выбрано", { exact: true }).waitFor();
        step = "commit";
        await btn(a, "Подтвердить и сохранить").click();
        const ref = await history(a);
        step = "encrypted sync";
        await synced(a);
        await btn(a, "Обзор").click();
        await header(a);
        const resp = await api.get("/api/vault");
        assert.equal(resp.status(), 200);
        const cipher = await resp.text();
        for (const marker of [phrase, "Премия", "Кафе и рестораны", content])
          assert.ok(!cipher.includes(marker));
        const remote = JSON.parse(cipher);
        assert.ok(remote.revision > 0);
        assert.ok(remote.refs?.length > 0);
        t.diagnostic(
          "First browser · 3 rows, 1 batch, header " +
            expected +
            " · shared encrypted revision " +
            remote.revision +
            " · " +
            remote.refs.length +
            " segment(s)",
        );
        step = "fresh browser auth";
        assert.equal((await fresh.request.get("/api/vault")).status(), 401);
        await b.goto("/");
        await b.getByLabel("Пароль", { exact: true }).fill(phrase);
        const login = b.waitForResponse((r) =>
          r.url().endsWith("/auth/account"),
        );
        await btn(b, "Войти").click();
        assert.equal((await login).status(), 204);
        await b.waitForFunction(() => !!navigator.serviceWorker.controller);
        step = "second browser restored header";
        await b.getByLabel("Показать суммы").click();
        await header(b);
        await synced(b);
        const copy = await fresh.request.get("/api/vault");
        assert.equal(copy.status(), 200);
        assert.equal((await copy.json()).tag, remote.tag);
        step = "same single batch";
        await btn(b, "CAPITAL Capture").click();
        await btn(b, "История").click();
        assert.equal(await history(b), ref);
        step = "duplicate preview in a second browser";
        await btn(b, "К вводу").click();
        await b.getByLabel("Описание финансов").fill(content);
        await btn(b, "Разобрать").click();
        await b.getByText("3 найдено · 0 выбрано", { exact: true }).waitFor();
        assert.equal(
          await btn(b, "Подтвердить и сохранить").isDisabled(),
          true,
        );
        await btn(b, "История").click();
        assert.equal(await history(b), ref);
        t.diagnostic(
          "Replay · 3 found, 0 selected, commit disabled, 1 batch remains",
        );
        t.diagnostic(
          "Second context · /api/vault 401 before login, /auth/account 204, same envelope tag, header " +
            expected +
            ", same 1 batch and 3 rows",
        );
      } catch (err) {
        const state = async (p) =>
          p
            .locator("body")
            .innerText({ timeout: 1200 })
            .then((s) =>
              s.replace(/[0-9A-Za-z_-]{20,}/g, "[redacted]").slice(0, 350),
            )
            .catch(() => "unavailable");
        if (
          step !== "encrypted setup" &&
          step !== "initial session" &&
          step !== "fresh browser auth"
        ) {
          t.diagnostic("A · " + (await state(a)));
          t.diagnostic("B · " + (await state(b)));
        }
        throw new Error(
          step +
            " · " +
            err.message
              .replaceAll(phrase, "[private]")
              .replaceAll(password, "[private]"),
        );
      }
    },
  );
}
