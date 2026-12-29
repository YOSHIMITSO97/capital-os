import { it, expect, vi } from "vitest";
import { suggestions } from "./provider";
it("no service by default, redaction and per-request consent before classification", async () => {
  const signal = new AbortController().signal;
  const classify = vi.fn(async () => ({ hints: [{ index: 0, kind: "plan" }] }));
  const provider = { id: "synthetic", classify };
  const allow = vi.fn(async () => true),
    input = ["плановая оплата"];
  expect(await suggestions(undefined, input, allow, signal)).toEqual([]);
  await expect(
    suggestions(provider, ["сумма 45"], allow, signal),
  ).rejects.toThrow();
  expect(allow).not.toHaveBeenCalled();
  expect(await suggestions(provider, input, async () => false, signal)).toEqual(
    [],
  );
  expect(classify).not.toHaveBeenCalled();
  expect(await suggestions(provider, input, allow, signal)).toEqual([
    { index: 0, kind: "plan", review: true },
  ]);
  for (const hints of [
    [{ index: 1, kind: "plan" }],
    [{ index: 0, kind: "loan", amount: 99 }],
    [{ index: 0, kind: "transfer" }],
  ]) {
    await expect(
      suggestions(
        { ...provider, classify: async () => ({ hints }) },
        input,
        allow,
        signal,
      ),
    ).rejects.toThrow();
  }
});
