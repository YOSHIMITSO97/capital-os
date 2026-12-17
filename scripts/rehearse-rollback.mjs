import {
  readFileSync as read,
  writeFileSync as write,
  mkdtempSync,
} from "node:fs";
import { unstable_dev } from "wrangler";
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const password = randomUUID(),
  phrase = randomUUID(),
  state = mkdtempSync("/tmp/isolated-do-");
import { resolve } from "node:path";
import { mkdirSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const base = process.cwd() + "/",
  v2 = resolve(process.argv[2]) + "/";
assert.equal(
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: v2,
    encoding: "utf8",
  }).trim(),
  "979959a47286e2309d4c08832d63308b23ebf1a9",
);
const v3 = resolve(process.argv[3]) + "/";
assert.equal(
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: v3,
    encoding: "utf8",
  }).trim(),
  "35a49a7b45b07e78fbe221bc1bbdf752939c6397",
);
process.chdir(mkdtempSync("/tmp/finance-rehearsal-"));
mkdirSync("worker");
mkdirSync("scripts");
for (const file of [
  "scripts/local-worker.js",
  "worker/replica.js",
  "worker/origin.js",
  "worker/policy.js",
])
  copyFileSync(base + file, file);

const config = JSON.parse(read(base + "scripts/wrangler.local.jsonc", "utf8"));
delete config.version_metadata;
let server, port;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--ignore-certificate-errors"],
});
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
let origin;
const btn = (p, name) => p.getByRole("button", { name, exact: true });
async function switchTo(dir) {
  if (server) await server.stop();
  copyFileSync(
    (dir === v3 ? v3 : base) + "worker/replica.js",
    "worker/replica.js",
  );
  config.assets.directory = dir + "dist";
  write("scripts/config.jsonc", JSON.stringify(config));
  let code = read(dir + "worker/index.js", "utf8");
  if (dir === v2)
    code = code.replace(
      "  const url = new URL(request.url);",
      "  const url = new URL(request.url); if(url.pathname.startsWith('/api/'))return reply(404);",
    );
  write("worker/index.js", code);
  server = await unstable_dev("scripts/local-worker.js", {
    config: "scripts/config.jsonc",
    local: true,
    localProtocol: "https",
    ip: "127.0.0.1",
    port: port || 0,
    persist: true,
    persistTo: state,
    envFiles: [],
    vars: { OWNER_PASSWORD: password, WORKER_VERSION: { id: randomUUID() } },
    logLevel: "error",
    experimental: {
      forceLocal: true,
      disableDevRegistry: true,
      disableExperimentalWarning: true,
      watch: false,
    },
  });
  port ??= server.port;
  origin = "https://127.0.0.1:" + port;
  assert.equal((await ctx.request.get(origin + "/auth/session")).status(), 401);
  assert.equal(
    (
      await ctx.request.post(origin + "/auth/login", {
        form: { password },
        headers: { Origin: origin },
        maxRedirects: 0,
      })
    ).status(),
    303,
  );
  const p = await ctx.newPage();
  p.setDefaultTimeout(11000);
  await p.goto(origin);
  await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  await p.getByText("Оценить размер резерва").waitFor();
  return p;
}
async function localData(p) {
  return p.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const r = indexedDB.open("capital-personal");
      r.onsuccess = () => resolve(r.result);
    });
    const r = db.transaction("sealed").objectStore("sealed").get("current");
    const value = await new Promise(
      (resolve) => (r.onsuccess = () => resolve(r.result.box)),
    );
    db.close();
    return JSON.stringify(value);
  });
}
try {
  let p = await switchTo(v3);
  await p.getByText("Оценить размер резерва").click();
  await p.locator(".task[aria-pressed=true]:enabled").waitFor();

  await p.locator(".task[aria-pressed=true]:enabled").waitFor();
  await btn(p, "Личное хранилище").click();
  await btn(p, "Создать").click();
  await p.getByLabel("Мастер-фраза").fill(phrase);
  await p.getByLabel("Повторите фразу").fill(phrase);
  await p.getByLabel("Я сохранил").check();
  await btn(p, "Создать хранилище").click();
  await p.getByLabel("Показать суммы").click();
  await btn(p, "Счета").click();
  await btn(p, "Добавить счёт").click();
  await p.getByLabel("Название").fill("TestRollback");
  await p.getByLabel("Начальный остаток").fill("493,07");
  await btn(p, "Сохранить").click();
  await p.getByText("TestRollback").waitFor();
  await p
    .locator(".sync-chip")
    .filter({ hasText: "Синхронизировано" })
    .waitFor();
  async function expense() {
    await btn(p, "Операции").click();
    await btn(p, "Добавить операцию").click();
    await p.locator("[name=amount]").fill("1,01");
    await btn(p, "Сохранить").click();
    await btn(p, "Добавить операцию").waitFor();
    await p
      .locator(".sync-chip")
      .filter({ hasText: "Синхронизировано" })
      .waitFor();
  }
  await expense();
  const original = await localData(p);
  assert.ok(!JSON.parse(original).refs);
  await btn(p, "Ещё").click();
  await btn(p, "Копии").click();
  const dl = p.waitForEvent("download");
  await btn(p, "Скачать копию").click();
  const file = await (await dl).path();
  await p.close();
  p = await switchTo(base);
  await btn(p, "Личное хранилище").click();
  await p.getByLabel("Мастер-фраза").fill(phrase);
  await btn(p, "Разблокировать").click();
  await p.getByText("492,06 ₽", { exact: true }).first().waitFor();
  await btn(p, "Ещё").click();
  await btn(p, "Копии").click();
  await p.getByLabel("Проверить сохранённый файл").setInputFiles(file);
  await p.getByText("Целостность копии подтверждена").waitFor();
  await expense();
  const box = await localData(p);
  assert.equal(JSON.parse(box).refs.length, 1);
  console.log("PASS v0.3 journal and file, segmented first edit");
  assert.equal(
    box,
    await (await ctx.request.get(origin + "/api/vault")).text(),
  );
  await p.close();
  console.log("v0.3 demo kept, encrypted local and remote match");
  p = await switchTo(v2);
  await p.locator(".task[aria-pressed=true]:enabled").waitFor();
  assert.equal(await btn(p, "Личное хранилище").count(), 0);
  assert.equal((await ctx.request.get(origin + "/api/vault")).status(), 404);
  assert.equal(box, await localData(p));
  await p.close();
  console.log(
    "v0.2 emergency frontend, retained FINANCE and disabled API, local ciphertext unchanged",
  );
  p = await switchTo(base);
  await p.locator(".task[aria-pressed=true]:enabled").waitFor();
  assert.equal(box, await localData(p));
  assert.equal(
    box,
    await (await ctx.request.get(origin + "/api/vault")).text(),
  );
  await btn(p, "Личное хранилище").click();
  await p.getByLabel("Мастер-фраза").fill(phrase);
  await btn(p, "Разблокировать").click();
  await p.getByText("491,05 ₽", { exact: true }).first().waitFor();
  console.log(
    "PASS v0.3 new version, demo mark, both encrypted copies and balance 491.05 verified",
  );
} finally {
  await browser.close();
  await server?.stop();
}
