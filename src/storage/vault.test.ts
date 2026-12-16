import { test, expect, vi } from "vitest";
import { VaultGate } from "./vault";

test("offline or rejected sessions never start local decryption", async () => {
  const gate = new VaultGate();
  const open = vi.fn(async () => ({ lock: vi.fn() }));
  expect(await gate.unlock(async () => false, open)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});
test("locking releases a live handle once and discards a late unlock", async () => {
  const gate = new VaultGate();
  const lock = vi.fn();
  const yes = async () => true;
  expect(await gate.unlock(yes, async () => ({ lock }))).toBe(true);
  gate.lock();
  gate.lock();
  expect(lock).toHaveBeenCalledTimes(1);
  expect(
    await gate.unlock(yes, async () => {
      gate.lock();
      return { lock };
    }),
  ).toBe(false);
  expect(lock).toHaveBeenCalledTimes(2);
});
