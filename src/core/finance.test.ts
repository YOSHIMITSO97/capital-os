import { it, expect } from "vitest";
import {
  netWorth,
  cashFlow,
  interest,
  annuity,
  roi,
  margin,
  futureValue,
  fibonacci,
} from "./finance";
it("balances", () => {
  expect(netWorth(2e6, 750000)).toBe(1250000);
  expect(netWorth(0, 20)).toBe(-20);
  expect(cashFlow(10, 30)).toBe(-20);
  expect(cashFlow(5, 5)).toBe(0);
});
it("monthly interest and zero rate", () => {
  expect(interest(10000, 0.12)).toBe(100);
  expect(interest(0, 0.15)).toBe(0);
  expect(annuity(1200, 0, 12)).toBe(100);
  expect(annuity(0, 0.1, 1)).toBe(0);
});
it("amortizes without intermediate rounding", () => {
  let debt = 100000;
  const payment = annuity(debt, 0.12, 12);
  expect(payment.toFixed(2)).toBe("8884.88");
  for (let i = 0; i < 12; i++) debt += interest(debt, 0.12) - payment;
  expect(debt).toBeCloseTo(0, 7);
});
it("equal budgets, different returns", () => {
  expect(roi(120, 100)).toBeCloseTo(0.2);
  expect(roi(120, 100)).toBeGreaterThan(roi(95, 100));
  expect(margin(120, 100)).toBeCloseTo(1 / 6);
  expect(margin(100, 150)).toBe(-0.5);
});
it("monthly compounding", () => {
  expect(futureValue(100, 0.12, 12)).toBeCloseTo(112.6825, 4);
  expect(futureValue(100, -0.12, 1)).toBeCloseTo(99);
  expect(futureValue(100, 0.1, 0)).toBe(100);
});
it("retracements", () =>
  expect(fibonacci(100, 200).map((x) => +x.value.toFixed(1))).toEqual([
    200, 176.4, 161.8, 150, 138.2, 121.4, 100,
  ]));
it.each([
  () => netWorth(NaN, 1),
  () => cashFlow(-1, 1),
  () => interest(1, -1),
  () => annuity(1, 0, 0),
  () => annuity(10, 0.2, 1.2),
  () => roi(1, 0),
  () => margin(0, 1),
  () => futureValue(1, Infinity, 2),
  () => futureValue(1, 0.1, -1),
  () => fibonacci(1, 1),
  () => fibonacci(2, 1),
])("invalid input %#", (fn) => expect(fn).toThrow(RangeError));
