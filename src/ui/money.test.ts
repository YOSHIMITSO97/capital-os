import { expect, it } from "vitest";
import { formatMoney } from "./money";
it.each([
  [1.004, "1 ₽"],
  [1.005, "1,01 ₽"],
  [-1.005, "-1,01 ₽"],
  [-0.004, "0 ₽"],
  [9.999, "10 ₽"],
  [0.1 + 0.2, "0,30 ₽"],
] as const)("formats %s rubles", (amount, result) =>
  expect(formatMoney(amount)).toBe(result),
);
