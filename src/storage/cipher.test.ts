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
