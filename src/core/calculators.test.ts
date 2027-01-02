import { describe, expect, it } from "vitest";
import {
  accumulation,
  fullPeriods,
  compareDebts,
  manualSchedule,
  targetDeposit,
} from "./calculators";
import { blank, defaults, sum, type Balance } from "./journal";

describe("Savings calculators · independent arithmetic", () => {
  it("compounds before deposits with monthly half-up rounding", () => {
    expect(accumulation(10000, 1000, 1200, 2)).toMatchObject({
      values: [10000, 11100, 12211],
      interest: 211,
      principal: 12000,
    });
    expect(accumulation(50, 0, 1200, 1).total).toBe(51);
    expect(accumulation(1000, 100, 0, 12, 1000)).toMatchObject({
      months: 0,
      reached: true,
    });
    expect(accumulation(0, 0, 1200, 600, 1).reached).toBe(false);
    expect(accumulation(100, 300, 0, 600, 1001).months).toBe(4);
  });
  it.each([12, 36, 60, 120])(
    "finds the least sufficient kopeck over %i months",
    (months) => {
      const goal = 15_000_001;
      const result = targetDeposit(10_003, goal, 850, months);
      expect(result.total).toBeGreaterThanOrEqual(goal);
      expect(
        accumulation(10_003, result.monthly - 1, 850, months).total,
      ).toBeLessThan(goal);
      expect(targetDeposit(0, goal, 0, months).monthly).toBe(
        Math.ceil(goal / months),
      );
    },
  );
  it("refuses money overflow, negative rates and broken horizons", () => {
    expect(() => accumulation(Number.MAX_SAFE_INTEGER, 1, 1, 1)).toThrow();
    expect(() => accumulation(100, 0, -1, 1)).toThrow();
    expect(() => targetDeposit(0, 1, 100, 601)).toThrow();
    expect(() => targetDeposit(0, 1, 100, 0)).toThrow();
  });
});

const now = "2027-01-01";
const d: Balance = {
  key: "loan",
  kind: "debt",
  type: "Кредит",
  balance: 10000,
  opening: 10000,
  accrued: 0,
  date: now,
  name: "Долг",
  due: "2027-02-01",
  payment: 5100,
  rate: 1200,
  term: 20,
  archived: false,
};
const costs = { fee: 10, fine: 20, other: 30, yieldRate: 1200 };

describe("Early repayment · schedule vs alternatives", () => {
  it("keeps charges, principal, cash flow and net worth distinct", () => {
    const before = structuredClone(d);
    const {
      original,
      variants: [term, payment, placement],
    } = compareDebts([{ debt: d }], 5000, now, costs);
    expect(original).toMatchObject({
      total: 10150,
      interest: 150,
      lastDate: "2027-03-01",
    });
    expect(term).toMatchObject({
      total: 10110,
      interestSaved: 100,
      wealth: 40,
      lastDate: "2027-02-01",
      todayDelta: -5060,
      paymentChange: -50,
    });
    expect(payment.lastDate).toBe(original.lastDate);
    expect(payment.paymentChange).toBeLessThan(term.paymentChange);
    expect(placement).toMatchObject({
      wealth: 101,
      earnings: 101,
      todayDelta: -5000,
      interestSaved: 0,
    });
    expect(d).toEqual(before);
    for (const result of [term, payment]) {
      expect(sum(result.flow.map((m) => m.change)) - result.outlay).toEqual(
        result.wealth,
      );
      expect(result.curve.at(-1)).toBe(0);
    }
  });
  it("does not rewrite payments without an actual contribution", () => {
    const result = compareDebts([{ debt: d }], 0, now, costs);
    for (const v of result.variants) {
      expect(v.rows).toEqual(result.original.rows);
      expect(v.wealth).toBe(0);
      expect(v.fees + v.fines).toBe(0);
    }
  });
  it("orders by remaining balance, rate or a split without spending twice", () => {
    const small = {
      ...d,
      key: "small",
      type: "Личный долг",
      balance: 4000,
      rate: 0,
    };
    const input = [{ debt: d }, { debt: small }];
    const {
      variants: [rate, low, mixed],
    } = compareDebts(input, 5001, now, costs);
    expect([...rate.allocations]).toEqual([["loan", 5001]]);
    expect([...low.allocations]).toEqual([
      ["small", 4000],
      ["loan", 1001],
    ]);
    expect([...mixed.allocations]).toEqual([
      ["small", 2500],
      ["loan", 2501],
    ]);
    for (const s of [rate, low, mixed])
      expect(sum([...s.allocations.values()])).toBe(5001);
  });
  it("reconciles an individual schedule and retains accrued interest", () => {
    const entries = [
      { date: "2027-02-15", principal: 4000, interest: 140, fee: 39, fine: 1 },
      { date: "2027-04-04", principal: 6000, interest: 60, fee: 10, fine: 0 },
    ];
    const input = {
      debt: { ...d, accrued: 40, contract: { scheme: "other" } },
      entries,
    };
    const {
      original,
      variants: [term, payment],
    } = compareDebts([input], 6000, now, costs);
    expect(original).toMatchObject({
      interest: 200,
      fees: 49,
      fines: 1,
      total: 10250,
    });
    expect(term).toMatchObject({
      interest: 80,
      interestSaved: 120,
      lastDate: "2027-02-15",
      total: 10180,
      wealth: 70,
    });
    expect(payment.rows.map((x) => x.principal)).toEqual([1600, 2400]);
    expect(() =>
      compareDebts([{ ...input, entries: entries.slice(1) }], 100, now, costs),
    ).toThrow();
  });
  it("uses effective dates and outstanding linked components of manually specified instalments", () => {
    const j = blank();
    const planned = {
      ...defaults,
      kind: "payment" as const,
      from: "wallet",
      to: "loan",
      amount: 800,
      interest: 12,
      date: "2027-01-30",
      plan: true,
      id: "p",
      event: { exceptions: { "2027-01-30": { date: "2027-02-03" } } },
    };
    j.ops = [
      planned,
      {
        ...planned,
        plan: false,
        date: now,
        planId: "p~2027-01-30",
        id: "a",
        amount: 200,
        interest: 10,
      },
      {
        ...planned,
        id: "skip",
        event: { exceptions: { "2027-01-30": { skip: true } } },
      },
    ];
    expect(manualSchedule(j, "loan", now)).toEqual([
      { date: "2027-02-03", principal: 600, interest: 2, fee: 0, fine: 0 },
    ]);
  });
  it("never adds credit limits or permits an impossible loan", () => {
    const card = {
      ...d,
      type: "Кредитная карта",
      cardTerms: { limit: 1500000, asOf: now },
    };
    expect(
      compareDebts([{ debt: card }], 10000, now, costs).original.opening,
    ).toBe(10000);
    expect(() => compareDebts([{ debt: d }], 10001, now, costs)).toThrow();
    expect(() =>
      compareDebts([{ debt: { ...d, missingRate: true } }], 100, now, costs),
    ).toThrow();
    expect(() =>
      compareDebts([{ debt: { ...d, payment: 100 } }], 100, now, costs),
    ).toThrow();
  });
});

it("credits only completed investment anniversaries including clamped month ends", () => {
  expect(fullPeriods("2028-01-31", "2028-02-29")).toBe(1);
  expect(fullPeriods("2028-01-31", "2028-02-28")).toBe(0);
  expect(fullPeriods("2027-12-30", "2028-01-03")).toBe(0);
  expect(fullPeriods("2027-12-30", "2029-01-30")).toBe(13);
});
it("MATH-26 and MATH-31 · clips final goal deposit and compares a specific missed or irregular month", () => {
  expect(targetDeposit(0, 10000, 0, 3)).toMatchObject({
    monthly: 3334,
    lastContribution: 3332,
    total: 10000,
  });
  expect(targetDeposit(0, 10000, 0, 3, { month: 1, amount: 0 })).toMatchObject({
    monthly: 5000,
    lastContribution: 5000,
    total: 10000,
  });
  expect(
    accumulation(0, 10000, 0, 2, undefined, { month: 2, amount: 2500 }),
  ).toMatchObject({ principal: 12500, interest: 0, total: 12500 });
  expect(
    accumulation(0, 5000, 0, 600, 10000, { month: 1, amount: 0 }).months,
  ).toBe(3);
  expect(() =>
    targetDeposit(0, 10000, 0, 1, { month: 1, amount: 0 }),
  ).toThrow();
});
