import { describe, expect, it } from "vitest";
import { budgetHealth } from "./budgetHealth";
import { plan } from "./plan";
import { budgetPeriod } from "./budgetPeriod";
import { expenseInsights } from "./expenseInsights";
import {
  blank,
  defaults,
  project,
  type Operation,
  type Position,
} from "./journal";

const position: Position = {
  key: "cash",
  kind: "account",
  name: "Наличные",
  type: "Наличные",
  opening: 1_000_000,
  date: "2016-01-01",
  archived: false,
  due: "",
  payment: 0,
  rate: 0,
  term: 0,
};

// Synthetic fixtures in kopecks. The expected balances below do not use
// production aggregation, date shifts or percentage helpers.
function sample() {
  const j = blank();
  j.items.push({ ...position });
  function add(date: string, amount: number, patch: Partial<Operation> = {}) {
    const row: Operation = {
      ...defaults,
      id: "op-" + j.ops.length,
      kind: "expense",
      from: "cash",
      to: "",
      date,
      amount,
      ...patch,
    };
    j.ops.push(row);
    return row;
  }
  return { j, add };
}

describe("MATH-17 / MATH-18 · limits and shares", () => {
  it("uses the chosen limit for execution and all actual expenses for share", () => {
    const { j, add } = sample();
    const month = "2024-01";
    j.limits.push(
      { month, category: "", amount: 10000 },
      { month, category: "Еда", amount: 2000 },
    );
    add("2024-01-04", 3000, { category: "Еда" });
    add("2024-01-05", 4500, { category: "еда" });
    const check = ({ category, amount }: (typeof j.limits)[number]) =>
      budgetPeriod(j, "2024-01-01", "2024-01-31", { category, limit: amount });
    expect(check(j.limits[0])).toMatchObject({
      expenses: 7500,
      execution: 0.75,
      remaining: 2500,
    });
    add("2024-01-06", 4500, { category: "Транспорт" });
    expect(check(j.limits[1])).toEqual({
      expenses: 12000,
      amount: 3000,
      execution: 1.5,
      remaining: -1000,
      share: 0.25,
    });
    expect(check(j.limits[0])).toMatchObject({ remaining: -2000 });
  });

  it("keeps a zero limit distinct from no limit and avoids a zero divisor", () => {
    const { j, add } = sample();
    add("2024-02-29", 4500, { category: "А" });
    add("2024-02-29", 4500, { category: "Б", kind: "refund" });
    const day = "2024-02-29";
    expect(budgetPeriod(j, day, day, { category: "А", limit: 0 })).toEqual({
      expenses: 0,
      amount: 4500,
      remaining: -4500,
      execution: null,
      share: null,
    });
    expect(budgetPeriod(j, day, day, { category: "Б" })).toMatchObject({
      amount: -4500,
      remaining: null,
      execution: null,
      share: null,
    });
  });
});

describe("MATH-30 · actual expenses and calendar boundaries", () => {
  it("recalculates the week, both years and the monthly change after a backdate and cancellation", () => {
    const { j, add } = sample();
    add("2024-02-29", 1200);
    add("2024-12-24", 4000);
    add("2024-12-31", 6000);
    add("2025-01-01", 3500);
    add("2025-01-02", 2000, { kind: "refund" });
    add("2025-01-05", 4000);
    const changed = add("2025-01-06", 3000);
    const results = () => [
      budgetPeriod(j, "2024-12-30", "2025-01-05").expenses,
      budgetPeriod(j, "2024-01-01", "2024-12-31").expenses,
      budgetPeriod(j, "2025-01-01", "2025-12-31").expenses,
      project(j, "2024-12").expenses,
      project(j, "2025-01").expenses,
      expenseInsights(j, "2025-01", "2025-02-10").rows[0].delta,
    ];
    expect(results()).toEqual([11500, 11200, 8500, 10000, 8500, -1500]);
    expect(budgetPeriod(j, "2025-01-02", "2025-01-02").expenses).toBe(-2000);
    changed.date = "2024-12-31";
    expect(results()).toEqual([14500, 14200, 5500, 13000, 5500, -7500]);
    j.history.push({ ...changed });
    changed.void = true;
    expect(results()).toEqual([11500, 11200, 5500, 10000, 5500, -4500]);
  });

  it("counts charges on payment only, excluding principal and non-expense movements", () => {
    const { j, add } = sample();
    j.items.push(
      { ...position, key: "debt", kind: "debt", type: "Кредит", opening: 8000 },
      {
        ...position,
        key: "asset",
        kind: "asset",
        type: "Иной актив",
        opening: 0,
      },
      { ...position, key: "other", opening: 0 },
    );
    const day = "2024-04-04";
    add(day, 1000, { kind: "accrue", from: "debt" });
    add(day, 8000, {
      kind: "payment",
      to: "debt",
      interest: 1000,
      fee: 300,
      fine: 200,
      category: "Кредит",
    });
    add(day, 7500, { plan: true });
    add(day, 2300, { void: true });
    add(day, 3200, { kind: "transfer", to: "other" });
    add(day, 800, { kind: "buy", to: "asset" });
    add(day, 900, { kind: "sell", to: "asset", bookValue: 800 });
    add(day, 700, { kind: "subtract" });
    expect(project(j, "2024-04")).toMatchObject({
      expenses: 1500,
      principal: 8000,
      debt: 0,
    });
    expect(
      budgetPeriod(j, "2024-04-03", "2024-04-09", {
        category: "Кредит",
        limit: 3000,
      }),
    ).toEqual({
      amount: 1500,
      expenses: 1500,
      share: 1,
      execution: 0.5,
      remaining: 1500,
    });
  });

  it.each([1, 3, 5, 10])(
    "agrees with an arithmetic series over %i years",
    (years) => {
      const { j, add } = sample();
      const months = years * 12;
      for (let i = 0; i < months; i++) {
        const year = 2016 + Math.floor(i / 12);
        const month = String((i % 12) + 1).padStart(2, "0");
        const date = year + "-" + month + "-12";
        add(date, 1000 + i);
        if (i % 2) add(date, 100, { kind: "refund" });
        add(date, 500, { plan: true });
      }
      const expected =
        months * 1000 + (months * (months - 1)) / 2 - months * 50;
      const result = budgetPeriod(j, "2016-01-01", 2015 + years + "-12-31");
      expect(result.expenses).toBe(expected);
      expect(project(j).assets).toBe(1_000_000 - expected);
    },
  );

  it("rejects impossible dates, reversed intervals and unsafe sums", () => {
    const { j, add } = sample();
    const a = "2024-01-01";
    const b = "2024-02-29";
    expect(() => budgetPeriod(j, a, "2023-02-29")).toThrow(RangeError);
    expect(() => budgetPeriod(j, b, a)).toThrow(RangeError);
    expect(() => budgetPeriod(j, a, b, { limit: 0.5 })).toThrow(RangeError);
    j.items[0].opening = Number.MAX_SAFE_INTEGER;
    add(a, Number.MAX_SAFE_INTEGER);
    add(b, 2, { kind: "income" });
    add(b, 2);
    expect(() => budgetPeriod(j, a, b)).toThrow(/лимит суммы/);
  });
});

it("withholds precise coverage once a card minimum is only estimated", () => {
  const { j, add } = sample();
  j.items.push({
    ...position,
    key: "card",
    type: "Кредитная карта",
    kind: "debt",
    opening: 5000,
    due: "2024-02-05",
    payment: 2000,
    cardTerms: { asOf: "2024-01-10", limit: 10000 },
  });
  add("2024-02-01", 4000, { kind: "income", plan: true, regular: true });
  const stated = plan(j, 1, "2024-01-10", true);
  expect(stated.estimatedCards).toBe(false);
  expect(budgetHealth(stated)).toMatchObject({
    incompleteDebt: false,
    coverage: 100,
    outflow: 2000,
  });
  const extended = plan(j, 2, "2024-01-10", true);
  expect(extended.estimatedCards).toBe(true);
  expect(budgetHealth(extended)).toMatchObject({
    incompleteDebt: true,
    coverage: null,
    outflow: 4000,
  });
});
