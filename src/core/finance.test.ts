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

it("distinguishes nominal and effective annual returns", () => {
  expect(futureValue(10000, 0.12, 12)).toBeCloseTo(11268.25030132, 7);
  const nominal = 12 * (1.12 ** (1 / 12) - 1);
  expect(futureValue(10000, nominal, 12)).toBeCloseTo(11200, 8);
});
it("preserves fractional interest before display rounding", () => {
  expect(interest(1, 0.06)).toBeCloseTo(0.005, 12);
  expect(annuity(100, 0, 3) * 3).toBeCloseTo(100, 12);
});
it("one payment includes exactly one month of interest", () => {
  expect(annuity(1000, 0.12, 1)).toBeCloseTo(1010, 10);
});
it("remains stable near zero interest", () => {
  expect(annuity(3600, 1e-16, 360)).toBeCloseTo(10, 10);
});
it("matches a 30 year fixed rate control", () => {
  expect(annuity(300000, 0.06, 360)).toBeCloseTo(1798.65157546, 7);
});
it("equal monthly budget repays lower-rate loan sooner", () => {
  const remaining = (rate: number) => {
    let balance = 12000;
    for (let i = 0; i < 12; i++) balance += interest(balance, rate) - 1000;
    return balance;
  };
  expect(remaining(0)).toBe(0);
  expect(remaining(0.12)).toBeCloseTo(839.3974, 3);
});
it("break-even, total loss and no expenses", () => {
  expect(roi(0, 100)).toBe(-1);
  expect(roi(100, 100)).toBe(0);
  expect(margin(100, 0)).toBe(1);
  expect(margin(100, 100)).toBe(0);
  expect(netWorth(0, 0)).toBe(0);
  expect(cashFlow(0, 0)).toBe(0);
});
it("zero principal stays zero even for large growth factors", () => {
  expect(futureValue(0, 1, 10000)).toBe(0);
  expect(futureValue(125, 0, 60)).toBe(125);
});
it("preserves exact fractional endpoints", () => {
  const levels = fibonacci(0.01, 1000);
  expect(levels[0].value).toBe(1000);
  expect(levels.at(-1)?.value).toBe(0.01);
});
it.each([
  () => netWorth(0, -1),
  () => cashFlow(1, Infinity),
  () => interest(-1, 0.1),
  () => interest(Number.MAX_VALUE, 24),
  () => annuity(-1, 0, 1),
  () => annuity(1, -0.01, 12),
  () => annuity(1, 0, Number.MAX_SAFE_INTEGER + 1),
  () => roi(1, -1),
  () => roi(Infinity, 1),
  () => margin(1, -1),
  () => margin(-1, 0),
  () => futureValue(1, -12, 1),
  () => futureValue(0, 1, 0.5),
  () => futureValue(-1, 0, 0),
  () => futureValue(1, 1, 10000),
  () => fibonacci(-1, 1),
  () => fibonacci(0, NaN),
])("rejects invalid domain or overflow %#", (fn) =>
  expect(fn).toThrow(RangeError),
);
