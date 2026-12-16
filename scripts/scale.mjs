// Run separately from CI. In-memory instrumentation never writes the application
// bundle or changes its cap. No remote requests or persistent browser profile.
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";

const server = createServer((_, res) =>
  res.end("isolated synthetic benchmark"),
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const bundle = async (lab) =>
    (
      await build({
        stdin: {
          contents:
            'export * from "./src/storage/cipher";export * from "./src/storage/local";export * from "./src/core/journal"',
          resolveDir: process.cwd(),
        },
        bundle: true,
        format: "iife",
        write: false,
        globalName: lab ? "lab" : "app",
        plugins: lab
          ? [
              {
                name: "measure-oversize-only",
                setup(ctx) {
                  ctx.onLoad({ filter: /cipher\.ts$/ }, ({ path }) => {
                    const contents = readFileSync(path, "utf8").replace(
                      /envelopeSize\(box\)\s*>\s*maxBytes/,
                      "envelopeSize(box) > Number.MAX_SAFE_INTEGER",
                    );
                    return { contents, loader: "ts" };
                  });
                },
              },
            ]
          : [],
      })
    ).outputFiles[0].text;
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  for (const lab of [false, true])
    await page.addScriptTag({ content: await bundle(lab) });
  console.log("Chromium", browser.version());
  await page.evaluate(async () => {
    const { id, blank, defaults } = app;
    const device = id(),
      password = id(),
      code = app.recoveryCode();
    const k = await app.Keys.create(password, code);
    const l = await lab.Keys.create(password, code);
    const j = blank();
    const start = "2008-01-01";
    for (const [name, type] of [
      ["Карта", "Дебетовая карта"],
      ["Наличные", "Наличные"],
      ["Подушка", "Вклад"],
      ["Жильё", "Ипотека"],
      ["Лимит", "Кредитная карта"],
    ]) {
      const debt = j.items.length >= 3;
      j.items.push({
        key: id(),
        date: start,
        name,
        kind: debt ? "debt" : "account",
        opening: debt ? 240000000 : 10000000,
        type,
        term: debt ? 240 : 0,
        due: debt ? "2026-01-05" : "",
        payment: debt ? 2300000 : 0,
        rate: debt ? 1300 : 0,
        archived: false,
      });
    }
    const a = j.items[0].key,
      b = j.items[1].key,
      d = j.items[3].key;
    j.goals.push({
      id: id(),
      name: "Резерв",
      target: 30000000,
      saved: 0,
      due: "2027-01-01",
      linked: b,
    });
    j.limits.push({ month: "2025-03", category: "Продукты", amount: 1100000 });
    const categories = [
      "Зарплата",
      "Продукты",
      "Транспорт",
      "Аптека",
      "Связь",
      "Перевод",
      "Кафе",
      "Дом",
      "Досуг",
      "Ипотека",
    ];
    const notes = [
      "Аванс за месяц",
      "Покупки на неделю",
      "Метро и автобус",
      "Лекарства",
      "Мобильная связь",
      "Наличные на выходные",
      "Обед с коллегами",
      "Коммунальные платежи",
      "Билеты в кино",
      "Частичное погашение",
    ];
    for (let i = 0; i < 50000; i++) {
      const n = i % 10;
      const op = {
        ...defaults,
        id: id(),
        date: new Date(Date.parse(start) + Math.floor(i / 8) * 86400000)
          .toISOString()
          .slice(0, 10),
        kind:
          n === 0
            ? "income"
            : n === 5
              ? "transfer"
              : n === 9
                ? "payment"
                : "expense",
        from: a,
        to: n === 5 ? b : n === 9 ? d : "",
        category: categories[n],
        note: notes[n],
        amount: n === 0 ? 1200000 : n === 9 ? 40000 : 2000 + (i % 28000),
        interest: n === 9 ? 12000 : 0,
      };
      j.ops.push(op);
      if (i % 10 === 3) j.history.push({ ...op, amount: op.amount + 105 });
    }
    const fixture = (n) => ({
      ...j,
      ops: j.ops.slice(0, n),
      history: j.history.slice(0, Math.floor(n / 10)),
    });
    const cap = async (n) => {
      try {
        return await k.save(fixture(n), 1, device);
      } catch (e) {
        if (!(e instanceof app.EnvelopeLimit)) throw e;
      }
    };
    let low = 1,
      high = 50000;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (await cap(mid)) low = mid;
      else high = mid;
    }
    const last = await cap(low);
    await app.commit(undefined, app.edited(undefined, last), device, () => {});
    if (await cap(high)) throw Error();
    const persisted = (await app.local()).current.box;
    if (last.tag !== persisted.tag) throw Error();
    await k.checkBackup(JSON.parse(await k.backup(persisted)));
    window.limit = { low, high, size: app.envelopeSize(last) };
    window.measure = async (n) => {
      const journal = fixture(n);
      const bytes = new TextEncoder().encode(JSON.stringify(journal)).length;
      const supported = n <= low;
      const adapter = supported ? app : lab,
        keys = supported ? k : l;
      const clk = () => performance.now();
      const dur = (t) => Number((clk() - t).toFixed(1));
      const state = app.project(journal);
      const runs = [];
      for (let run = 0; run < 3; run++) {
        const prior = (await adapter.local()).current;
        let t = clk();
        const box = await keys.save(journal, prior.box.revision + 1, device);
        const encrypt = dur(t);
        const size = app.envelopeSize(box);
        const slot = adapter.edited(undefined, box);
        t = clk();
        await adapter.commit(prior, slot, device, () => {});
        const save = dur(t);
        t = clk();
        const restored = await adapter.local();
        const load = dur(t);
        t = clk();
        const decoded = await keys.open(restored.current.box);
        const decrypt = dur(t);
        if (
          decoded.ops.length !== n ||
          app.project(decoded).wealth !== state.wealth
        )
          throw Error();
        runs.push({
          encrypt,
          decrypt,
          save,
          load,
          prior: restored.prior.reduce((s, x) => s + app.envelopeSize(x), 0),
          size,
        });
      }
      return { n, bytes, supported, runs };
    };
  });
  console.log(JSON.stringify(await page.evaluate(() => window.limit)));
  for (const n of [100, 1000, 5000, 10000, 25000, 50000])
    console.log(
      JSON.stringify(await page.evaluate((n) => window.measure(n), n)),
    );
} finally {
  await browser.close();
  server.close();
}
