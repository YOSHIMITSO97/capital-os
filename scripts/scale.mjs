import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { unstable_dev } from "wrangler";
async function start(t, vars) {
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
  const browser = await chromium.launch({
    args: ["--ignore-certificate-errors"],
    executablePath: process.env.CHROMIUM_PATH,
  });
  t.after(() => browser.close());
  const baseURL = "https://127.0.0.1:" + server.port;
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  return { context, api: context.request, baseURL };
}

const cleanup = [],
  password = crypto.randomUUID();
const { context, api, baseURL } = await start(
  { after: (f) => cleanup.unshift(f) },
  { OWNER_PASSWORD: password },
);
try {
  const login = await api.post("/auth/login", {
    headers: { Origin: baseURL },
    form: { password },
    maxRedirects: 0,
  });
  if (login.status() !== 303) throw Error("login");
  const page = await context.newPage();
  await page.goto(baseURL + "/index.html");
  const js = (
    await build({
      stdin: {
        contents:
          'export * from "./src/storage/cipher";export * from "./src/storage/local";export * from "./src/storage/sync";export * from "./src/core/journal"',
        resolveDir: process.cwd(),
      },
      bundle: true,
      format: "iife",
      write: false,
      globalName: "app",
    })
  ).outputFiles[0].text;
  await page.evaluate(js + ";window.app=app;void 0");
  await page.evaluate(async () => {
    const { id, blank, defaults } = app;
    const device = id(),
      password = id(),
      code = app.recoveryCode();
    const k = await app.Keys.create(password, code);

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
        opening: debt ? 500000000 : 10000000,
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
    for (let i = 0; i < 100001; i++) {
      const n = i % 10;
      const op = {
        ...defaults,
        id: id(),
        date: new Date(Date.parse(start) + Math.floor(i / 16) * 86400000)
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

    let previous;
    window.measure = async (n) => {
      const j = fixture(n),
        guard = () => {},
        t = () => performance.now();
      let at = t();
      const mark = () => {
        const now = t(),
          d = Math.round(now - at);
        at = now;
        return d;
      };
      const wealth = app.project(j).wealth,
        project = mark();
      const box = await k.save(j, (previous?.box.revision ?? 0) + 1, device),
        encrypt = mark();
      const slot = app.edited(previous, box);
      await app.commit(previous, slot, device, guard);
      const write = mark();
      const disk = (await app.local()).current,
        load = mark();
      const result = await app.synchronize(disk, k, guard),
        upload = mark();
      if (!result.next) throw Error("conflict");
      const other = await app.remote(guard),
        download = mark();
      const peer = await app.Keys.unlock(other, password);
      if (app.project(await app.unseal(peer, other)).wealth !== wealth)
        throw Error("peer");
      const open = mark();
      const file = await k.backup(box),
        backup = mark();
      const restored = await app.readBackup(new Blob([file]), code, true);
      const data = await app.unseal(restored.keys, restored.box);
      if (data.ops.length !== n || app.project(data).wealth !== wealth)
        throw Error("restore");
      const restore = mark();
      await app.commit(slot, result.next, device, guard);
      previous = result.next;
      const touched = box.refs.filter(
        (r) => !slot.base || !window.last?.includes(r),
      ).length;
      window.last = box.refs;
      return {
        n,
        bytes: file.length,
        parts: box.refs.length,
        touched,
        project,
        encrypt,
        write,
        load,
        upload,
        download,
        open,
        backup,
        restore,
      };
    };
  });
  for (const n of [1000, 10000, 50000, 100000, 100001])
    console.log(await page.evaluate((n) => window.measure(n), n));
} finally {
  for (const f of cleanup) await f();
}
