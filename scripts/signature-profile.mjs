// UI-004, BUG-04 · compare identical synthetic workloads before and after integration.
// Run from the production build's root. The same runner works with both trees.
// CHROMIUM_PATH=/usr/bin/chromium node scripts/signature-profile.mjs /tmp/profile.json
// A git archive also needs VERCEL_GIT_COMMIT_SHA to load its Vite config.
// PROFILE_MEDIA=1 runs the separate touch and raster probes only.
// No financial rows, screenshots, traces, secrets or text inputs in the result.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { preview } from "vite";

const output = process.argv[2];
if (!output) throw Error("Provide a new JSON output path");
const runs = Number(process.env.PROFILE_RUNS || 3);
assert(Number.isInteger(runs) && runs >= 1 && runs <= 10);
const port = 4217;
const baseURL = "http://127.0.0.1:" + port;
const viewport = { width: 393, height: 852 };
const version = (await readFile("VERSION", "utf8")).trim();
const index = await readFile("dist/index.html", "utf8");
const boot = index.match(/src="\/(assets\/[^"]+\.js)"/)?.[1];
assert(boot && !boot.includes(".."), "Missing built module");
const bundle = await readFile("dist/" + boot);
assert(bundle.includes(version), "Rebuild dist for the expected version");

const helper = (
  await build({
    stdin: {
      contents: `export { id, Keys, recoveryCode } from "./src/storage/cipher";
      export { commit, edited } from "./src/storage/local";
      export { blank, defaults, project } from "./src/core/journal";`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: "iife",
    globalName: "fixture",
  })
).outputFiles[0].text;

// Use the actual storage APIs in a fresh browser context. Never import an
// existing profile, reuse a browser directory or unlock a remote account.
async function install(page) {
  await page.goto("/manifest.webmanifest");
  await page.evaluate(helper + "; window.fixture = fixture; void 0");
  const data = await page.evaluate(async () => {
    const { id, Keys, recoveryCode, blank, defaults, project, commit, edited } =
      window.fixture;
    const phrase = id();
    const device = id();
    const k = await Keys.create(phrase, recoveryCode());
    const date = (delta) =>
      new Date(Date.now() + delta * 86400000).toLocaleDateString("sv-SE", {
        timeZone: "Europe/Moscow",
      });
    const j = blank();
    j.signature = { enabled: true, theme: "light" };
    const from = id();
    j.items.push({
      key: from,
      kind: "account",
      type: "Банковский счёт",
      date: date(-1000),
      name: "Тестовый счёт",
      opening: 200000000,
      term: 0,
      due: "",
      rate: 0,
      payment: 0,
      archived: false,
    });
    for (let i = 0; i < 1000; i++) {
      j.ops.push({
        ...defaults,
        id: id(),
        date: date(i - 999),
        kind: i % 30 === 0 ? "income" : "expense",
        from,
        to: "",
        category: i % 30 === 0 ? "Зарплата" : "Продукты",
        note: "Тестовая операция " + i,
        amount: i % 30 === 0 ? 2000000 : 2000 + i,
      });
    }
    for (let i = 1; i <= 20; i++)
      j.ops.push({
        ...defaults,
        id: id(),
        date: date(i * 2),
        kind: "expense",
        from,
        to: "",
        category: "Связь",
        note: "Платёж " + i,
        plan: true,
        amount: 30000 + i,
      });
    for (let i = 0; i < 20; i++)
      j.goals.push({
        id: id(),
        name: "Тестовая поездка " + (i + 1),
        target: 3000000,
        saved: 1500000 + i,
        due: date(300 + i),
        linked: "",
      });
    project(j);
    const box = await k.save(j, 1, device);
    await commit(undefined, edited(undefined, box), device, () => {});
    k.lock();
    return { phrase, asOf: date(0) };
  });
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.getByLabel("Пароль", { exact: true }).fill(data.phrase);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.locator(".s2 .sum").first().waitFor();
  const reveal = page.getByRole("button", {
    name: "Показать суммы",
    exact: true,
  });
  if (await reveal.isVisible()) await reveal.click();
  await page.locator(".chron21 .track21").first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return data.asOf;
}

function monitor() {
  const paint = () => new Promise((resolve) => requestAnimationFrame(resolve));
  let start, frames, observer, tasks, animation, costly, done;
  const collect = (entries) =>
    tasks.push(...entries.map((e) => Math.round(e.duration)));
  const animationFrames = (entries) => {
    for (const frame of entries) {
      // Chrome's attribution reports JS time including forced style/layout.
      costly.push({
        duration: Math.round(frame.duration),
        scripts: Math.round(frame.scripts.reduce((a, x) => a + x.duration, 0)),
        forcedStyle: Math.round(
          frame.scripts.reduce((a, x) => a + x.forcedStyleAndLayoutDuration, 0),
        ),
        render: frame.renderStart
          ? Math.round(frame.startTime + frame.duration - frame.renderStart)
          : 0,
      });
    }
  };
  window.startProfile = async () => {
    tasks = [];
    costly = [];
    done = false;
    observer = new PerformanceObserver((e) => collect(e.getEntries()));
    observer.observe({ type: "longtask" });
    if (
      PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")
    ) {
      animation = new PerformanceObserver((e) =>
        animationFrames(e.getEntries()),
      );
      animation.observe({ type: "long-animation-frame" });
    }
    const first = await paint();
    start = performance.now();
    frames = (async () => {
      const values = [];
      let previous = first;
      for (let i = 0; i < 120 || !done; i++) {
        const stamp = await paint();
        values.push(+(stamp - previous).toFixed(2));
        previous = stamp;
      }
      return values;
    })();
  };
  window.endProfile = async () => {
    done = true;
    const actionMs = Math.round(performance.now() - start);
    const values = await frames;
    await paint();
    collect(observer.takeRecords());
    observer.disconnect();
    if (animation) {
      animationFrames(animation.takeRecords());
      animation.disconnect();
    }
    const sorted = values.slice().sort((x, y) => x - y);
    return {
      actionMs,
      windowMs: Math.round(performance.now() - start),
      p95: sorted[Math.ceil(0.95 * sorted.length) - 1],
      maxMs: sorted.at(-1),
      over25: values.filter((t) => t > 25).length,
      longTasksMs: tasks,
      longFrames: costly,
      frames: values,
    };
  };
}

// Decode images in a separate pass to avoid priming rendering benchmarks.
// A single raw RGBA buffer per unique raster URL is an estimate, excluding
// vectors, compositor textures, cache management and downsampling by the GPU.
async function rasterBytes() {
  const urls = new Set([...document.images].map((image) => image.src));
  for (const element of document.querySelectorAll(".s2, .s2 *")) {
    for (const pseudo of [null, "::before", "::after"]) {
      const css = getComputedStyle(element, pseudo).backgroundImage;
      for (const match of css.matchAll(/url\("([^"]+)"\)/g)) urls.add(match[1]);
    }
  }
  let bytes = 0,
    count = 0;
  for (const src of urls) {
    if (!/^data:image\/(webp|jpeg|png);/.test(src)) continue;
    const image = new Image();
    image.src = src;
    await image.decode();
    bytes += image.naturalWidth * image.naturalHeight * 4;
    count++;
  }
  return { bytes, count };
}

async function probeMedia(page) {
  const tapMs = [];
  for (let i = 0; i < 10; i++) {
    const name = i % 2 ? "Обзор" : "Планирование";
    await page.evaluate((target) => {
      window.tapDuration = null;
      window.addEventListener(
        "pointerdown",
        (e) => {
          if (e.pointerType !== "touch") return;
          const check = () => {
            const current = document.querySelector("nav [aria-current=page]");
            if (current?.textContent.includes(target)) {
              window.tapDuration = +(performance.now() - e.timeStamp).toFixed(
                1,
              );
            } else requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        },
        { capture: true, once: true },
      );
    }, name);
    await page.locator("nav").getByRole("button", { name, exact: true }).tap();
    await page.waitForFunction(() => window.tapDuration !== null);
    tapMs.push(await page.evaluate(() => window.tapDuration));
  }
  const home = await page.evaluate(rasterBytes);
  await page
    .locator("nav")
    .getByRole("button", { name: "Планирование", exact: true })
    .tap();
  await page.locator(".goals05 .goal05").nth(19).waitFor({ state: "attached" });
  const planning = await page.evaluate(rasterBytes);
  assert(planning.bytes > 0);
  return { tapMs, home, planning };
}

async function sample(browser) {
  const context = await browser.newContext({
    baseURL,
    viewport,
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "light",
    reducedMotion: "no-preference",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.setDefaultTimeout(7500);
  const cdp = await context.newCDPSession(page);
  const observations = {};
  const button = (name, root = page) =>
    root.getByRole("button", { name, exact: true }).first();
  const click = (name) => button(name).click();
  const tab = (name) => button(name, page.locator("nav")).click();
  const measure = async (key, task) => {
    await page.evaluate(() => window.startProfile());
    await task();
    observations[key] = await page.evaluate(() => window.endProfile());
    const x = observations[key];
    console.log(key, x.actionMs, x.p95, x.over25, x.longTasksMs.length);
  };
  const heap = async () => {
    // Explicit collection only outside the frame windows. JS heap, not RSS.
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters");
    return { jsBytes: usedSize, nodes, jsEventListeners };
  };
  try {
    const asOf = await install(page);
    if (process.env.PROFILE_MEDIA === "1") {
      const media = await probeMedia(page);
      assert.deepEqual(errors, []);
      return { asOf, media };
    }
    await page.evaluate(monitor);
    await measure("tabs", async () => {
      for (let i = 0; i < 2; i++)
        for (const name of [
          "Финансы",
          "Портфель",
          "Планирование",
          "Меню",
          "Обзор",
        ])
          await tab(name);
      await page
        .locator("nav [aria-current=page]")
        .filter({ hasText: "Обзор" })
        .waitFor();
    });
    await click("Операции");
    await page.locator('[aria-label="Страницы операций"]').waitFor();
    await measure("scroll", async () => {
      const observed = await page.evaluate(async () => {
        const el = document.scrollingElement,
          range = el.scrollHeight - el.clientHeight;
        let high = 0;
        for (let i = 0; i < 100; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          el.scrollTop = range * (1 - Math.abs(1 - i / 49.5));
          high = Math.max(high, el.scrollTop);
        }
        return high;
      });
      assert(observed > 3000, "Long operation list must actually scroll");
    });
    await tab("Планирование");
    const cycle = async () => {
      await click("Финансовые цели");
      await button("Добавить цель").waitFor();
      await click("Назад");
      await button("Финансовые цели").waitFor();
    };
    await measure("goalsList", async () => {
      for (let i = 0; i < 5; i++) await cycle();
    });
    const memory = [await heap()];
    await measure("repeat", async () => {
      for (let i = 0; i < 10; i++) await cycle();
    });
    memory.push(await heap());
    for (let i = 0; i < 10; i++) await cycle();
    memory.push(await heap());
    await tab("Обзор");
    const graph = page.locator(".chron21 .track21").first();
    await measure("chart", async () => {
      for (let i = 0; i < 10; i++) {
        await graph.click({ position: { x: 28 + 22 * i, y: 25 } });
        assert.equal(await graph.getAttribute("data-selected"), "true");
      }
      await click("К последнему значению");
      await click("Развернуть график · Чистый капитал");
      await click("Показать таблицу");
      await page.locator("dialog table").waitFor();
      await click("Закрыть график");
    });
    await measure("calendar", async () => {
      await click("Платёжный календарь");
      for (let i = 0; i < 10; i++) await click("Следующий день");
      for (let i = 0; i < 5; i++) await click("Предыдущий день");
      await click("Назад");
    });
    await click("Оформление");
    const theme = page
      .locator(".sigForm select")
      .filter({ has: page.locator('option[value="dark"]') })
      .first();
    await measure("theme", async () => {
      for (let i = 0; i < 10; i++) {
        const next = i % 2 ? "light" : "dark";
        await theme.selectOption(next);
        await page.locator('.s2[data-theme="' + next + '"]').waitFor();
      }
    });
    const files = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 2048;
      canvas.height = 1536;
      const ctx = canvas.getContext("2d");
      return ["#3491cf", "#56abcd", "#355199"].map((color) => {
        const gradient = ctx.createLinearGradient(0, 0, 2048, 1536);
        gradient.addColorStop(0, color);
        gradient.addColorStop(1, "#112346");
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 2048, 1536);
        return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
      });
    });
    await measure("photo", async () => {
      for (let i = 0; i < files.length; i++) {
        const previous = await page
          .locator(".back05")
          .evaluateAll((images) => images[0]?.src || "");
        await page.getByLabel("Своё изображение").setInputFiles({
          name: "synthetic-" + i + ".jpg",
          mimeType: "image/jpeg",
          buffer: Buffer.from(files[i], "base64"),
        });
        await page.waitForFunction((old) => {
          const el = document.querySelector(".back05");
          return el && el.src !== old && el.complete && el.naturalWidth > 0;
        }, previous);
      }
    });
    await click("Назад");
    await click("CAPITAL Capture");
    const entry = page.getByLabel("Описание финансов");
    await entry.waitFor();
    const rows = Array.from(
      { length: 50 },
      (_, i) => "Обед " + (100 + i) + " рублей.",
    );
    await measure("bulk", async () => {
      await entry.fill(rows.join("\n"));
      await click("Разобрать");
      await page.locator(".cap55row").first().waitFor();
      await page
        .locator(".capture05")
        .getByText(/50 найдено · 50 выбрано/)
        .first()
        .waitFor({ state: "attached" });
    });
    // This screen has no 0.5.7 equivalent. Keep it after all shared
    // measurements so it cannot change the baseline for another task.
    let detailMemory;
    if (version !== "v0.5.7") {
      await tab("Планирование");
      const tile = page.locator(".goals05 .open58").first();
      await tile.waitFor();
      detailMemory = [await heap()];
      await measure("goalDetail", async () => {
        for (let i = 0; i < 10; i++) {
          await tile.click();
          await click("Назад к целям");
          await tile.waitFor();
        }
      });
      detailMemory.push(await heap());
    }
    assert.deepEqual(errors, []);
    return { asOf, observations, memory, detailMemory };
  } finally {
    await context.close();
  }
}

const server = await preview({
  preview: { host: "127.0.0.1", port, strictPort: true },
  logLevel: "error",
});
try {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--enable-precise-memory-info", "--disable-background-networking"],
  });
  try {
    const report = {
      version,
      boot,
      sha256: createHash("sha256").update(bundle).digest("hex"),
      viewport,
      dpr: 2,
      chromium: browser.version(),
      node: process.version,
      platform: process.platform,
      started: new Date(),
      samples: [],
    };
    for (let n = 0; n < runs; n++) {
      console.log(version, n + 1);
      const data = await sample(browser);
      if (n) assert.equal(data.asOf, report.samples[0].asOf);
      report.samples.push(data);
    }
    await writeFile(output, JSON.stringify(report, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
