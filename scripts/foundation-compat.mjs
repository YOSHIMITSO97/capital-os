// Run from a full checkout. Only synthetic in-memory journals and pinned local
// Git trees, no request to a server, no IndexedDB and no writes to the checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const temp = await mkdtemp(resolve("node_modules", ".foundation-check-"));
async function client(name, revision) {
  const sources = revision ? await mkdtemp(temp + "/source-") : process.cwd();
  if (revision) {
    const tree = execFileSync(
      "git",
      ["archive", revision, "src/core", "src/storage"],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    execFileSync("tar", ["-x", "-C", sources], { input: tree });
  }
  const outfile = temp + "/" + name + ".mjs";
  await build({
    stdin: {
      contents:
        ["cipher", "local", "sync"]
          .map((mod) => 'export * from "./src/storage/' + mod + '";')
          .join("\n") +
        'export * from "./src/core/journal";' +
        (revision ? "" : 'export * from "./src/storage/fileFormat";'),
      resolveDir: sources,
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
  });
  return import(pathToFileURL(outfile).href);
}
try {
  const main = await client("main", "29ba1b58036806280c10729278413d3e90a2e75d"),
    beta = await client("beta", "cbc1ca10c5f3acbee539f8f3d5e5c909add9daaa"),
    safe = await client("safe", "a1ffb7352fb74ca12cdb483d610b30ca38c06891"),
    current = await client("current");
  const code = current.recoveryCode(),
    device = current.id();
  const j = beta.blank();
  const item = {
    key: "a",
    kind: "account",
    name: "Тест",
    type: "Банковский счёт",
    opening: 50000,
    archived: false,
    rate: 0,
    term: 0,
    payment: 0,
    date: "2026-12-01",
    due: "",
  };
  j.items.push(item, {
    ...item,
    key: "d",
    kind: "debt",
    type: "Кредит",
    opening: 9000,
    contract: { initialInterest: 500 },
  });
  const file = (text) => new Blob([text]);
  const read = async (c, bytes) => {
    const { keys, box } = await c.readBackup(file(bytes), code, true);
    try {
      return await c.unseal(keys, box);
    } finally {
      keys.lock();
    }
  };
  const b = await beta.Keys.create(crypto.randomUUID(), code);
  const old = await b.save(j, 1, device),
    legacy = await b.backup(old);
  assert.equal(main.project(await read(main, legacy)).wealth, 41000);
  assert.equal(beta.project(await read(beta, legacy)).wealth, 40500);
  assert.deepEqual(await read(current, legacy), j);
  console.log(
    "Historical Beta file: 41000 in main, 40500 in Beta and current (kopecks)",
  );
  const k = await current.Keys.unlock(old, code, true);
  for (const candidate of [await k.backup(old), current.snapshotFile(old)]) {
    await assert.rejects(read(main, candidate));
    assert.deepEqual(await read(current, candidate), j);
  }
  const g = await main.Keys.create(crypto.randomUUID(), code);
  const baseline = { ...j, items: [item] };
  for (const oldProfile of [
    baseline,
    {
      ...baseline,
      ops: [
        {
          ...main.defaults,
          id: "s",
          date: "2026-12-01",
          kind: "income",
          from: "a",
          to: "",
          amount: 101,
        },
      ],
    },
  ]) {
    const fromMain = await g.backup(await g.save(oldProfile, 1, device));
    assert.deepEqual(await read(current, fromMain), oldProfile);
  }
  console.log(
    "Main flat and v1 → current, legacy re-export and emergency snapshot gates PASS",
  );
  for (const profile of [
    j,
    {
      ...j,
      ops: [
        {
          ...current.defaults,
          id: "pay",
          kind: "income",
          date: "2027-01-08",
          plan: true,
          amount: 14500000,
          from: "a",
          to: "",
          category: "Зарплата",
          payroll: { employer: "Тест", monthly: 16500000, settlementOffset: 1 },
        },
      ],
      capture: { entries: [], draft: [] },
      signature: { enabled: true, goals: { a: "test" } },
    },
  ]) {
    const next = await k.save(profile, 2, device);
    const previous = await beta.Keys.unlock(next, code, true);
    assert.deepEqual(await beta.unseal(previous, next), profile);
    const obsolete = await main.Keys.unlock(next, code, true);
    await assert.rejects(main.unseal(obsolete, next));
    const backup = await k.backup(next);
    for (const text of [backup, current.snapshotFile(next)]) {
      for (const client of [main, beta])
        await assert.rejects(read(client, text));
      const fallback = await read(safe, text);
      assert.deepEqual(fallback, profile);
      assert.equal(safe.project(fallback).wealth, 40500);
      assert.equal(
        safe.project(fallback, "2027-01").plannedIncome,
        profile.ops.length ? 14500000 : 0,
      );
      const journal = await read(current, text);
      assert.deepEqual(journal, profile);
      assert.equal(current.project(journal).wealth, 40500);
    }
    const before = await b.save(profile, 1, device);
    const original = await b.backup(before);
    assert.deepEqual(await read(current, original), profile);
    // Inspect an old compatible reader in isolation, then return to the
    // supported writer without issuing a single write from that old client.
    assert.deepEqual(await current.unseal(k, next), profile);
    previous.lock();
    obsolete.lock();
  }
  console.log(
    "Current files refused by both old readers. Box rejects main, Beta read-only round trip PASS",
  );
  console.log(
    "0.5.6 read-only recovery, deferred payroll and unknown fields preserved PASS",
  );
  g.lock();
  b.lock();
  k.lock();
} finally {
  await rm(temp, { recursive: true, force: true });
}
