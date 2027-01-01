import { expect, it } from "vitest";
import { roi } from "./finance";
import { blank, defaults, project } from "./journal";
import { portfolio } from "./portfolio";

it("MATH-34 · reconciles gross trading result and simple net ROI over the period", () => {
  const j = blank();
  const common = {
    date: "2027-01-01",
    rate: 0,
    due: "",
    payment: 0,
    term: 0,
    archived: false,
  };
  j.items.push(
    {
      ...common,
      key: "a",
      kind: "account",
      type: "Наличные",
      name: "Счёт",
      opening: 10_000,
    },
    {
      ...common,
      key: "b",
      kind: "asset",
      type: "Инвестиции",
      name: "Актив",
      opening: 0,
    },
  );
  const trade = { ...defaults, from: "a", to: "b" };
  j.ops.push(
    { ...trade, id: "buy", date: "2027-01-02", kind: "buy", amount: 10_000 },
    {
      ...trade,
      id: "sell",
      date: "2027-03-03",
      kind: "sell",
      amount: 15_000,
      bookValue: 10_000,
    },
    {
      ...trade,
      id: "cost",
      date: "2027-03-04",
      kind: "expense",
      to: "",
      amount: 2_000,
    },
  );
  const end = "2027-03-31";
  const gross = portfolio(j, "2027-03", end);
  const ledger = project(j, "2027-03", end);
  expect(gross).toMatchObject({ value: 0, basis: 10_000, result: 5_000 });
  expect(ledger).toMatchObject({ wealth: 13_000, expenses: 2_000 });
  // This fixture has exactly one attributable expense. No automatic attribution
  // of arbitrary journal expenses to the portfolio is implied.
  const netProfit = gross.result - ledger.expenses;
  expect(netProfit).toBe(3_000);
  expect(roi(ledger.wealth, gross.basis)).toBeCloseTo(
    netProfit / gross.basis,
    12,
  );
  expect(roi(ledger.wealth, gross.basis)).toBeCloseTo(0.3, 12);
  expect(roi(7_500, gross.basis)).toBeCloseTo(-0.25, 12);
  expect(() => roi(0, 0)).toThrow(RangeError);
});

// Test-only controls for scenarios without dedicated production calculators.
it("MATH-35 · measures purchasing power in units of the same basket", () => {
  // 100 baskets initially, then 11 000 / 105 baskets. Gain = 5 / 105.
  const real = 1.1 / 1.05 - 1;
  expect(real).toBeCloseTo(1 / 21, 12);
  expect(roi(11_000, 10_500)).toBeCloseTo(real, 12);
  expect(roi(10_500, 10_500)).toBe(0);
  expect(roi(10_000, 10_500)).toBeCloseTo(-1 / 21, 12);
});

type Flow = readonly [date: string, amount: number];

function discounted(flows: Flow[], rate: number) {
  const origin = Date.parse(flows[0][0]);
  return flows.reduce((sum, [day, amount]) => {
    const days = (Date.parse(day) - origin) / 86_400_000;
    return sum + amount / (1 + rate) ** (days / 365);
  }, 0);
}

it("MATH-36 · checks dated roots on ACT/365, including a leap year", () => {
  const start: Flow = ["2027-01-01", -10_000];
  expect(discounted([start, ["2028-01-01", 11_000]], 0.1)).toBeCloseTo(0, 8);
  expect(discounted([start, ["2028-12-31", 12_100]], 0.1)).toBeCloseTo(0, 8);
  const leap: Flow[] = [
    ["2028-01-01", -10_000],
    ["2029-01-01", 11_000],
  ];
  expect(discounted(leap, 0.1)).toBeLessThan(0);
  expect(discounted(leap, 1.1 ** (365 / 366) - 1)).toBeCloseTo(0, 8);
});

it("MATH-36 · demonstrates that one stream can have two valid roots", () => {
  // With x = 1 + r, the polynomial is -100(x - 1.1)(x - 1.2).
  const flows: Flow[] = [
    ["2027-01-01", -100],
    ["2028-01-01", 230],
    ["2028-12-31", -132],
  ];
  expect(discounted(flows, 0)).toBeLessThan(0);
  expect(discounted(flows, 0.1)).toBeCloseTo(0, 10);
  expect(discounted(flows, 0.15)).toBeGreaterThan(0);
  expect(discounted(flows, 0.2)).toBeCloseTo(0, 10);
  expect(discounted(flows, 0.3)).toBeLessThan(0);
});
