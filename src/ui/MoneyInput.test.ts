import { describe, it, expect } from "vitest";
import { groupRubles, editRubles, readRubleInput } from "./MoneyInput";
import { decimal } from "../core/ledger";
describe("0.5.8 · shared cash editor", () => {
  it("round trips exact kopecks, signs only when authorized", () => {
    for (const n of [
      0,
      1,
      2,
      10,
      100001,
      150123450,
      Number.MAX_SAFE_INTEGER,
      -1,
      -452398765,
    ]) {
      const raw = groupRubles(decimal(n));
      expect(readRubleInput(raw + " ₽", true)).toBe(n);
      if (n < 0) expect(() => readRubleInput(raw)).toThrow();
    }
    expect(
      editRubles("", 0, 0, "−1.500.000,75 ₽", "insertFromPaste", true),
    ).toEqual({ value: "-1.500.000,75", caret: 13 });
    expect(editRubles("", 0, 0, "−100", "insertText")).toBeUndefined();
    expect(editRubles("1.234,56", 2, 3, "0", "insertReplacementText")).toEqual({
      value: "1.034,56",
      caret: 3,
    });
    expect(editRubles("1.234,56", 5, 6, "", "deleteByCut")).toEqual({
      value: "1.234,56",
      caret: 5,
    });
    expect(editRubles("1.234,56", 8, 8, "7", "insertText")).toBeUndefined();
  });
});
