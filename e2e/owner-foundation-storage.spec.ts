import { test, expect } from "@playwright/test";
import { buildSync } from "esbuild";

// Use the shipping storage modules inside an isolated, temporary browser context.
// No production server, credentials, service worker or test-only route in the app.
type StorageFixture = typeof import("../src/storage/cipher") &
  typeof import("../src/storage/local") &
  typeof import("../src/storage/sync") &
  typeof import("../src/core/journal");

declare global {
  interface Window {
    fixture: StorageFixture;
  }
}

const script = buildSync({
  stdin: {
    contents: [
      "storage/cipher",
      "storage/local",
      "storage/sync",
      "core/journal",
    ]
      .map((name) => `export * from "./src/${name}"`)
      .join(";"),
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "iife",
  write: false,
  globalName: "fixture",
}).outputFiles[0].text;
test.beforeEach(async ({ page }) => {
  const url = "http://127.0.0.1:7406/";
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Storage test</title>",
    }),
  );
  await page.goto(url);
  await page.addScriptTag({ content: script });
});

test("a verified restoration repairs a damaged shared IndexedDB segment", async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const {
      Keys,
      id,
      recoveryCode,
      blank,
      defaults,
      edited,
      commit,
      local,
      unseal,
      synced,
    } = window.fixture;
    const journal = blank(),
      day = "2024-01-15";
    journal.items.push({
      key: "a",
      kind: "account",
      type: "Вклад",
      name: "Счёт",
      opening: 10000,
      archived: false,
      date: day,
      term: 0,
      due: "",
      payment: 0,
      rate: 0,
    });
    journal.ops.push({
      ...defaults,
      id: "1",
      date: day,
      kind: "expense",
      amount: 101,
      from: "a",
      to: "",
    });
    const device = id(),
      keys = await Keys.create(id(), recoveryCode());
    const first = synced(await keys.save(journal, 1, device));
    await commit(undefined, first, device, () => {});
    journal.items[0].name = "Новый счёт";
    const second = await keys.save(journal, 2, device);
    const ref = second.refs!.find((ref) => first.box.refs!.includes(ref));
    if (!ref) throw Error("expected a shared segment");
    await unseal(keys, second);

    // Keep the correct key but simulate a truncated stored value on this device.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("capital-personal");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("chunks", "readwrite");
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.objectStore("chunks").put({ data: "" }, ref);
      });
    } finally {
      db.close();
    }
    const before = (await local()).current!;
    const rejected = await unseal(keys, before.box).then(
      () => false,
      () => true,
    );
    if (!rejected) throw Error("expected damaged segment to be rejected");
    await commit(before, edited(undefined, second), device, () => {});
    const { current, prior } = await local();
    const restored = await unseal(keys, current!.box);
    const original = await unseal(keys, prior[0]);
    keys.lock();
    return [
      restored.items[0].name,
      original.items[0].name,
      restored.ops[0].amount,
      original.ops[0].amount,
    ];
  });
  expect(result).toEqual(["Новый счёт", "Счёт", 101, 101]);
});

test("offline generation, aborted write, invalid segment and stale writer survive restart", async ({
  page,
  context,
}) => {
  await context.setOffline(true);
  const state = await page.evaluate(async () => {
    const {
      Keys,
      id,
      recoveryCode,
      blank,
      defaults,
      edited,
      commit,
      local,
      unseal,
      synchronize,
    } = window.fixture;
    const journal = blank(),
      day = "2024-01-15";
    journal.items.push({
      key: "a",
      kind: "account",
      type: "Вклад",
      name: "Счёт",
      opening: 10000,
      archived: false,
      date: day,
      term: 0,
      due: "",
      payment: 0,
      rate: 0,
    });
    journal.ops.push({
      ...defaults,
      id: "1",
      date: day,
      kind: "expense",
      amount: 101,
      from: "a",
      to: "",
    });
    const device = id(),
      code = recoveryCode(),
      keys = await Keys.create(id(), code);
    const guard = () => {};
    let slot: import("../src/storage/local").Slot | undefined;
    for (let revision = 1; revision <= 7; revision++) {
      journal.ops[0].amount = 100 + revision;
      const next = edited(slot, await keys.save(journal, revision, device));
      await commit(slot, next, device, guard);
      slot = next;
    }
    const before = await local();
    const previous = before.current!;
    const fails = async (job: Promise<unknown>) =>
      job.then(
        () => false,
        () => true,
      );
    if (!(await fails(synchronize(previous, keys, guard))))
      throw Error("offline sync unexpectedly succeeded");
    journal.ops[0].amount = 108;
    const candidate = edited(previous, await keys.save(journal, 8, device));
    const broken = structuredClone(candidate);
    broken.box.chunks!.at(-1)!.data = "";
    if (!(await fails(commit(previous, broken, device, guard))))
      throw Error("corrupt source accepted");

    // Interrupt after current, prior and segment writes but before transaction completion.
    const put = IDBObjectStore.prototype.put;
    let wroteCurrent = false;
    try {
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === "sealed" && key === "current") wroteCurrent = true;
        return put.call(this, value, key);
      };
      if (
        !(await fails(
          commit(previous, candidate, device, () => {
            if (wroteCurrent) throw Error("synthetic interrupt");
          }),
        ))
      )
        throw Error("unexpected commit");
    } finally {
      IDBObjectStore.prototype.put = put;
    }
    if (
      !wroteCurrent ||
      JSON.stringify(await local()) !== JSON.stringify(before)
    )
      throw Error("partial write");
    await commit(previous, candidate, device, guard);
    if (!(await fails(commit(previous, candidate, device, guard))))
      throw Error("stale writer accepted");
    const updated = await local();
    const changed = await unseal(keys, updated.current!.box);
    keys.lock();
    return { code, amount: changed.ops[0].amount };
  });
  expect(state.amount).toBe(108);
  await context.setOffline(false);
  await page.reload();
  await page.addScriptTag({ content: script });
  const result = await page.evaluate(async (code) => {
    const { local, unseal, Keys } = window.fixture;
    const { current, prior } = await local();
    const keys = await Keys.unlock(current!.box, code, true);
    const amounts = [];
    for (const box of [current!.box, ...prior])
      amounts.push((await unseal(keys, box)).ops[0].amount);
    keys.lock();
    return { dirty: current!.dirty, amounts };
  }, state.code);
  expect(result).toEqual({ dirty: 8, amounts: [108, 107, 106, 105, 104, 103] });
});
