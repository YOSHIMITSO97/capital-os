import { it, expect } from "vitest";
import { Keys, id, recoveryCode, inspect } from "./cipher";
const phrase = "synthetic test phrase",
  code = recoveryCode(),
  device = id();
it("roundtrips offline, authenticates the envelope and backup, rejects tampering and stale keys", async () => {
  const k = await Keys.create(phrase, code);
  const journal = { private: "synthetic ledger" };
  const a = await k.save(journal, 1, device);
  const b = await k.save(journal, 1, id());
  expect(a.sealed.iv).not.toEqual(b.sealed.iv);
  expect(a.sealed.salt).not.toEqual(b.sealed.salt);
  expect(JSON.stringify(a)).not.toContain("synthetic");
  expect(await (await Keys.unlock(a, code, true)).open(a)).toEqual(journal);
  await expect(Keys.unlock(a, phrase + "!")).rejects.toThrow();
  await expect(Keys.unlock(a, recoveryCode(), true)).rejects.toThrow();
  for (const x of [
    { ...a, revision: 2 },
    { ...a, sealed: b.sealed },
    { ...a, device: id() },
    { ...a, date: new Date(0).toISOString() },
  ])
    await expect(k.open(x)).rejects.toThrow();
  expect(() =>
    inspect(Object.assign({}, a, { iterations: 999999999 })),
  ).toThrow();
  const changed = await k.changePassword(a, phrase + "2", device);
  expect(changed.sealed).toEqual(a.sealed);
  await expect(Keys.unlock(changed, phrase)).rejects.toThrow();
  const fresh = await Keys.unlock(changed, phrase + "2");
  const file = JSON.parse(await fresh.backup(changed));
  await fresh.checkBackup(file);
  await expect(
    fresh.checkBackup({ ...file, date: new Date(0).toISOString() }),
  ).rejects.toThrow();
  const pending = fresh.open(changed);
  fresh.lock();
  await expect(pending).rejects.toThrow();
  await expect(fresh.save(journal, 3, device)).rejects.toThrow();
}, 20000);

it("lost acknowledgments are idempotent and divergent imports never publish over a head", async () => {
  const { synchronize, synced } = await import("./sync");
  const { edited } = await import("./local");
  const key = await Keys.create(phrase, recoveryCode());
  const first = await key.save({}, 1, id());
  const second = await key.save({}, 2, id());
  let calls = 0;
  const fetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_, init) => {
      calls++;
      expect(init?.method).toBe("GET");
      return Response.json(first);
    };
    const replay = await synchronize(edited(undefined, first), key, () => {});
    expect(replay.next?.dirty).toBe(0);
    const imported = await synchronize(
      edited(undefined, second),
      key,
      () => {},
    );
    expect(imported.conflict?.change).toBe(first.change);
    const stale = await synchronize(synced(second), key, () => {});
    expect(stale.conflict?.change).toBe(first.change);
    await expect(
      synchronize(
        { ...edited(synced(first), second), baseTag: "invalid" },
        key,
        () => {},
      ),
    ).rejects.toThrow();
    expect(calls).toBe(4);
  } finally {
    globalThis.fetch = fetch;
    key.lock();
  }
});

it("refuses oversize writes without losing export of the last valid box", async () => {
  const { EnvelopeLimit, envelopeSize } = await import("./cipher");
  const key = await Keys.create(phrase, code);
  const box = await key.save({ note: "a".repeat(599000) }, 1, device);
  expect(envelopeSize(box)).toBeGreaterThan(799000);
  await expect(
    key.save({ note: "a".repeat(600000) }, 2, device),
  ).rejects.toBeInstanceOf(EnvelopeLimit);
  const backup = JSON.parse(await key.backup(box));
  await key.checkBackup(backup);
  expect(await key.open(backup.box)).toEqual({ note: "a".repeat(599000) });
}, 20000);
it("pins the base across rekey, refuses corruption, preserves a pending update on failed PUT", async () => {
  const { synchronize, synced } = await import("./sync");
  const { edited, fingerprint } = await import("./local");
  const old = await Keys.create(phrase, code);
  const first = await old.save({}, 1, id());
  const secret = recoveryCode();
  const fresh = await Keys.create(phrase + "2", secret, first.vault);
  const next = await fresh.save({}, 2, id());
  const pending = {
    ...edited(synced(first), next),
    baseHash: await fingerprint(first),
  };
  const original = globalThis.fetch;
  let puts = 0,
    head = { ...first, date: new Date(0).toISOString() };
  try {
    globalThis.fetch = async (_, init) => {
      if (init?.method === "GET") return Response.json(head);
      puts++;
      if (puts === 1) throw Error("offline");
      return new Response(null, { status: 503 });
    };
    const attempt = () => synchronize(pending, fresh, () => {});
    await expect(attempt()).rejects.toThrow();
    expect(puts).toBe(0);
    head = first;
    await expect(attempt()).rejects.toThrow();
    await expect(attempt()).rejects.toThrow();
    expect(puts).toBe(2);
    expect(pending.dirty).toBe(1);
    head = next;
    expect((await attempt()).next?.dirty).toBe(0);
    expect((await synchronize(synced(first), old, () => {})).conflict).toEqual(
      next,
    );
    await expect(Keys.unlock(next, code, true)).rejects.toThrow();
    const peer = await Keys.unlock(next, secret, true);
    expect(await peer.open(next)).toEqual({});
    expect(await old.open(first)).toEqual({});
  } finally {
    globalThis.fetch = original;
  }
}, 20000);
it("authenticates segment order, reuses unchanged chunks and restores after rewrap", async () => {
  const k = await Keys.create(phrase, code);
  const j = {
    ops: Array.from({ length: 1040 }, (_, i) => ({ id: i, note: "Synthetic" })),
    history: [],
  };
  const a = await k.save(j, 1, device);
  j.ops[1026].note = "NewSynthetic";
  const b = await k.save(j, 2, device);
  expect(b.refs!.length).toBe(3);
  expect(b.refs!.slice(0, 2)).toEqual(a.refs!.slice(0, 2));
  expect(b.refs![2]).not.toBe(a.refs![2]);
  expect(JSON.stringify(b)).not.toContain("Synthetic");
  await expect(
    k.open({ ...b, chunks: [...b.chunks!].reverse() }),
  ).rejects.toThrow();
  await expect(k.open({ ...b, refs: a.refs })).rejects.toThrow();
  const f = await k.changePassword(b, phrase + "2", device);
  const newKey = await Keys.unlock(f, phrase + "2");
  expect(await newKey.open(f)).toEqual(j);
  const file = JSON.parse(await newKey.backup(f));
  const rescue = await Keys.unlock(file.box, code, true);
  await rescue.checkBackup(file);
  file.box.chunks[2] = a.chunks![2];
  await expect(rescue.checkBackup(file)).rejects.toThrow();
}, 15000);
