import { expect, it } from "vitest";
import { makeRows, commitRows, undo } from "../capture/model";
import type { Candidate } from "../capture/parseCapture";
import { blank, project, type Journal } from "../core/journal";
import { Keys, id, recoveryCode, envelopeSize, EnvelopeLimit } from "./cipher";
import { unseal, synchronize, synced } from "./sync";
import { readBackup, edited } from "./local";
import { unpack, type PageManifest } from "./pages";

const day = "2024-01-17";
const phrase = "synthetic page migration fixture";
function batch(n: number, offset = 0) {
  return {
    source: "CSV",
    text: "synthetic-" + offset + "-" + n,
    candidates: Array.from({ length: n }, (_, i): Candidate => ({
      kind: "income",
      amount: 10.01,
      date: day,
      title: "Премия " + (i + offset + 1),
      currency: "RUB",
      fields: { category: "Премия", externalId: "test-" + (i + offset) },
      issues: [],
      snippet: "",
    })),
  };
}
async function account() {
  const item: Candidate = {
    kind: "account",
    amount: 100,
    date: day,
    title: "Тестовый счёт",
    currency: "RUB",
    fields: {},
    issues: [],
    snippet: "",
  };
  const j = blank();
  return commitRows(
    j,
    await makeRows(j, [
      { source: "Текст", text: "synthetic opening", candidates: [item] },
    ]),
  );
}
async function add(j: Journal, n: number) {
  const rows = await makeRows(j, [batch(n, j.ops.length)]);
  expect(rows.filter((r) => r.skip)).toHaveLength(0);
  return commitRows(
    j,
    rows.map((r) => ({ ...r, accept: true })),
  );
}
it("migrates a 500+175 row Capture journal without losing undo, duplicate references or v1 recovery", async () => {
  const keys = await Keys.create(phrase, recoveryCode()),
    device = id();
  const j = await add(await account(), 500);
  const legacy = await keys.save(j, 1, device, "v1");
  const legacyFile = await keys.backup(legacy);
  const upgraded = await unseal(keys, legacy);
  const near = await add(upgraded, 150);
  const old = await keys.save(near, 2, device, "v1");
  expect(envelopeSize(old)).toBeGreaterThan(780000);
  const heavy = await add(upgraded, 175);
  const { ops, history, ...meta } = heavy;
  const oldBytes = new TextEncoder().encode(
    JSON.stringify({ segments: 1, meta }),
  ).length;
  // Even the payload alone (Base64 and existing tag) already exceeds 800k.
  expect(4 * Math.ceil((oldBytes + 16) / 3)).toBeGreaterThan(800000);
  await expect(keys.save(heavy, 2, device, "v1")).rejects.toBeInstanceOf(
    EnvelopeLimit,
  );
  const box = await keys.save(heavy, 2, device);
  expect(envelopeSize(box)).toBeLessThan(4000);
  expect(box.refs!.length).toBeLessThan(12);
  const fresh = await Keys.unlock(box, phrase);
  const reopened = await unseal(fresh, box);
  expect(reopened).toEqual(JSON.parse(JSON.stringify(heavy)));
  expect(project(reopened).wealth).toBe(10000 + 675 * 1001);
  expect(
    (await makeRows(reopened, [batch(175, 500)])).every((r) => r.skip),
  ).toBe(true);
  const undone = await undo(reopened);
  expect(undone.ops).toEqual(upgraded.ops);
  expect(project(undone).wealth).toBe(project(j).wealth);
  const rekey = await fresh.save(undone, 3, device);
  expect(await unseal(fresh, rekey)).toEqual(
    JSON.parse(JSON.stringify(undone)),
  );
  // The v1 serializer remains available only within its original size constraints.
  const backwards = await fresh.save(upgraded, 4, device, "v1");
  expect(await unseal(fresh, backwards)).toEqual(upgraded);
  const { keys: recovery, box: previous } = await readBackup(
    new Blob([legacyFile]),
    phrase,
    false,
  );
  expect(await unseal(recovery, previous)).toEqual(upgraded);
}, 30000);

it("only rewrites touched pages after appending and always rejects damaged, missing or spliced chunks", async () => {
  const code = recoveryCode(),
    k = await Keys.create(phrase, code),
    d = id();
  const j = await add(await account(), 500);
  const box = await k.save(j, 1, d);
  const next = await add(j, 30);
  const b = await k.save(next, 2, d);
  const fresh = await Keys.unlock(b, code, true);
  expect(await unseal(fresh, b)).toEqual(JSON.parse(JSON.stringify(next)));
  expect(b.refs!.filter((ref) => !box.refs!.includes(ref))).toHaveLength(3);
  expect(
    b.refs!.filter((ref) => box.refs!.includes(ref)).length,
  ).toBeGreaterThanOrEqual(1);
  const file = JSON.parse(await k.backup(b));
  const broken = structuredClone(file);
  broken.box.chunks[0].data = broken.box.chunks[1].data;
  await expect(
    readBackup(new Blob([JSON.stringify(broken)]), code, true),
  ).rejects.toThrow();
  await expect(
    unseal(fresh, { ...b, chunks: b.chunks!.slice(0, -1) }),
  ).rejects.toThrow();
  await expect(
    unseal(fresh, { ...b, chunks: [...b.chunks!].reverse() }),
  ).rejects.toThrow();
  const miniature = await k.save(await account(), 3, d);
  expect((await unseal(k, miniature)).ops).toHaveLength(0);
  expect((await unseal(k, box)).ops).toHaveLength(500);
}, 20000);
it("does not publish the new head after an interrupted segment upload or a conflicting change", async () => {
  const k = await Keys.create(phrase, recoveryCode()),
    device = id();
  const j = await account(),
    base = await k.save(j, 1, device);
  const next = await k.save(await add(j, 12), 2, device);
  const concurrent = await k.save(await add(j, 1), 2, id());
  const slot = edited(synced(base), next);
  const prev = globalThis.fetch;
  let head = base,
    failed = false,
    headers = 0;
  try {
    globalThis.fetch = async (url, init) => {
      const path = String(url);
      if (init?.method === "GET") {
        const { chunks, ...envelope } = head;
        if (path === "/api/vault") return Response.json(envelope);
        return Response.json(
          chunks![head.refs!.indexOf(path.split("/").at(-1)!)],
        );
      }
      if (path === "/api/vault") {
        headers++;
        return new Response(null, { status: 204 });
      }
      if (!failed) {
        failed = true;
        throw Error("offline");
      }
      return new Response(null, { status: 204 });
    };
    await expect(synchronize(slot, k, () => {})).rejects.toThrow("offline");
    expect(headers).toBe(0);
    expect(slot.dirty).toBe(1);
    expect((await unseal(k, head)).ops).toHaveLength(0);
    head = concurrent;
    expect((await synchronize(slot, k, () => {})).conflict?.change).toBe(
      concurrent.change,
    );
    expect(headers).toBe(0);
    head = base;
    expect((await synchronize(slot, k, () => {})).next?.dirty).toBe(0);
    expect(headers).toBe(1);
  } finally {
    globalThis.fetch = prev;
    k.lock();
  }
}, 20000);
it("rejects malformed or oversized pages before fetching untrusted lengths", async () => {
  for (const page of [
    ["head", 0, 524289, false],
    ["ops", 1, 15, true],
    ["unknown", 0, 1, false],
  ]) {
    const index = { segments: 2, pages: [page] } as PageManifest;
    let calls = 0;
    await expect(
      unpack(
        index,
        1,
        async () => {
          calls++;
          return new Uint8Array();
        },
        async () => {},
      ),
    ).rejects.toThrow();
    expect(calls).toBe(0);
  }
});
