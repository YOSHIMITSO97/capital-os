import { faults } from "./beta-scale-recovery.mjs";
import { writeFile } from "node:fs/promises";
import { chromium, webkit } from "@playwright/test";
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
  const browser = process.env.BETA_WEBKIT
    ? await webkit.launch()
    : await chromium.launch({
        args: ["--enable-precise-memory-info", "--ignore-certificate-errors"],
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

async function run(n) {
  const cleanup = [],
    password = crypto.randomUUID();
  const { context, api, baseURL } = await start(
    { after: (f) => cleanup.unshift(f) },
    { OWNER_PASSWORD: password },
  );
  try {
    const login = await api.post("/__fixture/session", {
      headers: { Origin: baseURL },
      form: { password },
      maxRedirects: 0,
    });
    if (login.status() !== 303) throw Error("login");
    const page = await context.newPage();
    await page.goto(baseURL + "/manifest.webmanifest");
    const js = (
      await build({
        stdin: {
          contents:
            'export * from "./src/storage/cipher";export * from "./src/storage/local";export * from "./src/storage/sync";export * from "./src/core/journal";export * from "./src/signature/history";export {frame,widgets} from "./src/signature/preferences";export * from "./src/core/instruments"',
          resolveDir: process.cwd(),
        },
        bundle: true,
        format: "iife",
        write: false,
        globalName: "app",
        define: { "import.meta.url": JSON.stringify(baseURL + "/") },
      })
    ).outputFiles[0].text;
    const install = async (p) => {
      await p.evaluate(js + ";window.app=app;void 0");
      await p.evaluate(() => {
        window.guard = () => {};
        window.t = () => performance.now();
        window.mem = () =>
          performance.memory
            ? Math.round(performance.memory.usedJSHeapSize / 1048576)
            : null;
        // Exact UTF-8 count; compare a digest of every array and attachment, in
        // bounded blocks to avoid serializing the entire journal at once.
        window.check = async (j) => {
          const enc = new TextEncoder(),
            digests = [];
          let size = 0;
          const hash = async (s) => {
            const b = enc.encode(s);
            size += b.length;
            digests.push(await app.hash(b));
          };
          const head = {
            ...j,
            ops: [],
            history: [],
            capture: { ...j.capture, entries: [] },
          };
          const { photos, goals, ...prefs } = j.signature;
          head.signature = { ...prefs, photos, goals };
          await hash(JSON.stringify(head));
          for (const [list, step] of [
            [j.ops, 512],
            [j.history, 512],
            [j.capture.entries, 1],
          ]) {
            for (let i = 0; i < list.length; i += step) {
              await hash(JSON.stringify(list.slice(i, i + step)));
              size -= i ? 1 : 2;
            }
          }
          return {
            raw: size,
            hash: await app.hash(enc.encode(digests.join(" "))),
          };
        };
      });
    };
    await install(page);
    const fixture = await page.evaluate(async (n) => {
      const { id, blank, defaults, frame, widgets } = app;
      const device = id(),
        password = id(),
        code = app.recoveryCode(),
        j = blank();
      const k = await app.Keys.create(password, code);
      const start = "2008-01-01";
      for (const [name, type, kind, opening] of [
        ["Банк А", "Дебетовая карта", "account", 10000000],
        ["Банк Б", "Банковский счёт", "account", 10000000],
        ["Банк В", "Вклад", "account", 30000000],
        ["Ипотека", "Ипотека", "debt", 500000000],
        ["Банк В · кредитная", "Кредитная карта", "debt", 3000000],
        ["Банк Б · кредитная", "Кредитная карта", "debt", 0],
        ["Банк А · заём", "Кредит", "debt", 40000000],
        ["Банк Б · заём", "Кредит", "debt", 20000000],
      ]) {
        const debt = kind === "debt",
          card = type === "Кредитная карта";
        j.items.push({
          key: id(),
          date: start,
          name,
          kind,
          opening,
          type,
          term: debt ? 240 : 0,
          due: debt ? "2026-12-30" : "",
          payment: debt ? 200000 : 0,
          rate: debt ? 1300 : 0,
          archived: false,
          ...(card
            ? { cardTerms: { limit: 8500000, asOf: "2026-12-29" } }
            : {}),
        });
      }
      for (const group of ["stock", "bond", "cs2", "crypto"]) {
        const x = app.catalog.find((o) => o.group === group);
        j.items.push({
          key: id(),
          date: start,
          name: x.name,
          kind: "asset",
          opening: 100000,
          type: "Инвестиции",
          instrument: x.id,
          quantity: "10",
          term: 0,
          due: "",
          payment: 0,
          rate: 0,
          archived: false,
        });
      }
      const a = j.items[0].key,
        b = j.items[1].key,
        d = j.items[3].key;
      const jpeg = () => {
        const c = document.createElement("canvas");
        c.width = 240;
        c.height = 240;
        const ctx = c.getContext("2d"),
          im = ctx.createImageData(240, 240);
        for (let i = 0; i < im.data.length; i += 4) {
          const x = Math.random() * 255;
          im.data.set([x, x / 2, x / 3, 255], i);
        }
        ctx.putImageData(im, 0, 0);
        return c.toDataURL("image/jpeg", 0.54);
      };
      j.signature = {
        enabled: true,
        theme: "dark",
        backgrounds: { light: "arctic-blue", dark: "custom" },
        photos: { dark: { ...frame, src: jpeg() } },
        goals: {},
        order: [...widgets].reverse(),
        off: [],
      };
      for (const name of ["Резерв", "Обучение", "Жильё"]) {
        const key = id();
        j.goals.push({
          id: key,
          name,
          target: 30000000,
          saved: 0,
          due: "2027-01-01",
          linked: name === "Резерв" ? b : "",
        });
        j.signature.goals[key] = jpeg();
      }
      j.capture = { entries: [], preferred: a };
      const names = [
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
      const nonce = () => id().replaceAll("-", "") + id().replaceAll("-", "");
      for (let i = 0; i < n; i++) {
        const x = i % 10,
          value = i % 100 === 18,
          plan = i === 4 || i === 7;
        const op = {
          ...defaults,
          id: id(),
          date: new Date(
            Date.parse(start) + Math.floor((i * 6860) / n) * 86400000,
          )
            .toISOString()
            .slice(0, 10),
          kind: value
            ? "value"
            : x === 0
              ? "income"
              : x === 5
                ? "transfer"
                : x === 9
                  ? "payment"
                  : "expense",
          from: value ? j.items[8 + (Math.floor(i / 100) % 4)].key : a,
          to: x === 5 ? b : x === 9 ? d : "",
          category: value ? "Оценка" : names[x],
          note: "Операция № " + i,
          amount: value
            ? 200000 + i
            : x === 0
              ? 1200000
              : x === 9
                ? 40000
                : 2000 + (i % 28000),
          interest: x === 9 ? 12000 : 0,
          plan,
          regular: plan,
        };
        j.ops.push(op);
        if (i % 10 === 3) j.history.push({ ...op, amount: op.amount + 105 });
        const at = op.date + "T10:35:00.000Z";
        if (i % 500 === 0)
          j.capture.entries.unshift({
            id: id(),
            at,
            rows: [],
            opIds: [],
            created: [],
            before: [],
            guard: nonce(),
          });
        const e = j.capture.entries[0];
        e.rows.push({
          kind: value ? "asset" : plan ? "plan" : op.kind,
          title: op.category,
          amount: op.amount / 100,
          date: op.date,
          currency: "RUB",
          fields: { externalId: op.id },
          issues: [],
          snippet: "",
          id: id(),
          source: "Файл",
          ref: nonce(),
          from: op.from,
          to: op.to,
          target: "",
          accept: true,
          skip: false,
          received: at,
          original: "",
          evidence: {
            sourceType: "CSV",
            method: "TABLE",
            ordinal: i % 500,
            asOf: op.date,
            fields: {
              kind: "EXTRACTED",
              title: "EXTRACTED",
              date: "EXTRACTED",
              amount: "EXTRACTED",
              currency: "EXTRACTED",
            },
            verification: "CONFIRMED",
            confirmedAt: at,
          },
          externalKey: nonce(),
        });
        e.opIds.push(op.id);
      }
      const checksum = await check(j);
      const before = t(),
        wealth = app.project(j).wealth,
        project = t() - before;
      const begin = t(),
        box = await k.save(j, 1, device),
        encrypt = t() - begin;
      const disk = t(),
        slot = app.edited(undefined, box);
      await app.commit(undefined, slot, device, guard);
      const write = t() - disk;
      const up = t(),
        res = await app.synchronize(slot, k, guard);
      if (!res.next) throw Error("upload");
      const upload = t() - up;
      await app.commit(slot, res.next, device, guard);
      return {
        password,
        code,
        device,
        checksum,
        wealth,
        data: {
          n,
          raw: checksum.raw,
          header: app.envelopeSize(box),
          parts: box.refs.length,
          project,
          encrypt,
          write,
          upload,
          initialHeap: mem(),
        },
      };
    }, n);
    const { password: phrase, device, code, checksum, wealth, data } = fixture;
    await page.reload();
    await install(page);
    const restart = await page.evaluate(
      async ({ phrase, device, checksum, wealth }) => {
        const start = t(),
          slot = (await app.local()).current,
          load = t() - start;
        const k = await app.Keys.unlock(slot.box, phrase),
          j = await app.unseal(k, slot.box);
        const open = t() - start;
        if (
          (await check(j)).hash !== checksum.hash ||
          app.project(j).wealth !== wealth
        )
          throw Error("restart");
        const m = t(),
          first = [...j.ops]
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 50),
          history = t() - m;
        const searchStart = t(),
          matches = j.ops.filter((op) => op.note.includes("№ 98")),
          search = t() - searchStart;
        const chartStart = t(),
          points = app.historyOf(j, "2026-12-29"),
          chart = t() - chartStart;
        if (
          !first.length ||
          !matches.length ||
          points.at(-1)?.values[0] !== wealth
        )
          throw Error("history or search");
        const addStart = t();
        j.ops.push({
          ...j.ops[1],
          date: "2026-12-29",
          id: app.id(),
          amount: 12455,
        });
        if (app.project(j).wealth !== wealth - 12455) throw Error("add");
        const newBox = await k.save(j, 2, device),
          dirty = app.edited(slot, newBox);
        await app.commit(slot, dirty, device, guard);
        const add = t() - addStart,
          delta = newBox.refs.filter((r) => !slot.box.refs.includes(r)).length;
        const begin = t(),
          sync = await app.synchronize(dirty, k, guard),
          increment = t() - begin;
        if (!sync.next) throw Error("incremental sync");
        await app.commit(dirty, sync.next, device, guard);
        const down = t(),
          peer = await app.remote(guard),
          download = t() - down;
        const other = await app.Keys.unlock(peer, phrase),
          copy = await app.unseal(other, peer);
        if ((await check(copy)).hash !== (await check(j)).hash)
          throw Error("replica");
        const fileStart = t();
        window.file = await k.backup(slot.box);
        const backup = t() - fileStart;
        return {
          load,
          open,
          history,
          search,
          chart,
          add,
          delta,
          increment,
          download,
          backup,
          bytes: file.length,
          reopenHeap: mem(),
        };
      },
      { phrase, device, checksum, wealth },
    );
    // Move the sealed file alone to a clean context with no prior IDB state.
    const target = await context.browser().newContext({
      ignoreHTTPSErrors: true,
      storageState: await context.storageState(),
    });
    const other = await target.newPage();
    await other.goto(baseURL + "/manifest.webmanifest");
    await install(other);
    await other.evaluate(() => {
      window.chunks = [];
    });
    for (let offset = 0; offset < restart.bytes; offset += 1024 * 1024) {
      const s = await page.evaluate(
        (i) => window.file.slice(i, i + 1024 * 1024),
        offset,
      );
      await other.evaluate((s) => {
        window.chunks.push(s);
      }, s);
    }
    const restore = await other.evaluate(
      async ({ code, checksum, wealth }) => {
        if ((await app.local()).current) throw Error("expected empty storage");
        const file = new Blob(window.chunks),
          start = t();
        const { keys, box } = await app.readBackup(file, code, true);
        const j = await app.unseal(keys, box);
        await app.commit(
          undefined,
          app.edited(undefined, box),
          app.id(),
          guard,
        );
        const restore = t() - start;
        if (
          (await check(j)).hash !== checksum.hash ||
          app.project(j).wealth !== wealth
        )
          throw Error("restore");
        return { restore, restoreHeap: mem() };
      },
      { code, checksum, wealth },
    );
    await other.reload();
    await install(other);
    await other.evaluate(
      async ({ code, checksum }) => {
        const { box } = (await app.local()).current;
        const k = await app.Keys.unlock(box, code, true),
          j = await app.unseal(k, box);
        if ((await check(j)).hash !== checksum.hash)
          throw Error("restart after restore");
      },
      { code, checksum },
    );
    if (n === 1000)
      await faults(page, other, install, phrase, code, device, checksum);
    return Object.fromEntries(
      Object.entries({ ...data, ...restart, ...restore }).map(([k, v]) => [
        k,
        v === null ? null : Math.round(v * 10) / 10,
      ]),
    );
  } finally {
    for (const f of cleanup) await f();
  }
}
const sizes = process.argv.slice(2).map(Number);
const results = [];
for (const n of sizes.length
  ? sizes
  : [1000, 5000, 10000, 25000, 50000, 100000]) {
  const record = await run(n);
  results.push(record);
  console.log(JSON.stringify(record));
  if (process.env.BETA_SCALE_FILE)
    await writeFile(
      process.env.BETA_SCALE_FILE,
      JSON.stringify(results, null, 2) + "\n",
    );
}
