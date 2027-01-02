import { describe, expect, it } from "vitest";
import {
  budgetBounds,
  budgetOverview,
  putAnnualLimit,
  putMonthLimit,
} from "./budgetDashboard";
import { blank, defaults, project, sum, type Operation } from "./journal";
import { plusDays } from "./schedule";

const asOf = "2028-02-28";
const op = (
  id: string,
  date: string,
  amount: number,
  kind: Operation["kind"] = "expense",
  partial: Partial<Operation> = {},
): Operation => ({
  ...defaults,
  kind,
  amount,
  id,
  category: "Кофе",
  date,
  from: "wallet",
  to: "",
  ...partial,
});

describe("Budget dashboard · calendar and financial invariants", () => {
  it("uses Monday, inclusive month edges, leap days and integer guidance", () => {
    const j = blank();
    j.limits = putMonthLimit(j.limits, "2027-12", "", 3100);
    j.limits = putMonthLimit(j.limits, "2028-01", "", 6200);
    expect(budgetBounds("2028-01-02", "Неделя")).toEqual({
      first: "2027-12-27",
      last: "2028-01-02",
    });
    expect(
      budgetOverview(j, "2028-01-02", "Неделя", asOf).summary,
    ).toMatchObject({ limit: 900, daily: null });
    j.limits = putMonthLimit(j.limits, "2028-02", "", 2017);
    expect(budgetBounds(asOf, "Месяц").last).toEqual("2028-02-29");
    const days = Array.from(
      { length: 29 },
      (_, i) =>
        budgetOverview(j, plusDays("2028-02-01", i), "День", asOf).summary
          .limit!,
    );
    expect(sum(days)).toEqual(2017);
    expect(Math.max(...days) - Math.min(...days)).toEqual(1);
    expect(() => budgetBounds("2027-02-29", "День")).toThrow();
  });
  it("allocates every annual kopeck once and preserves adjacent category and year", () => {
    const j = blank();
    j.limits = putMonthLimit(j.limits, "2027-12", "Кофе", 500);
    j.limits = putMonthLimit(j.limits, "2028-01", "", 800);
    j.limits = putAnnualLimit(j.limits, "2028", "Кофе", 12001);
    expect(j.limits).toHaveLength(14);
    expect(j.limits[2]).toMatchObject({
      amount: 1001,
      annual: true,
      carry: false,
    });
    expect(project(JSON.parse(JSON.stringify(j)))).toMatchObject({ wealth: 0 });
    const yearly = budgetOverview(j, asOf, "Год", asOf);
    expect(yearly.summary.limit).toBe(800);
    expect(yearly.categories[0]).toMatchObject({
      category: "Кофе",
      limit: 12001,
    });
    expect(yearly.months).toHaveLength(12);
    j.limits = putMonthLimit(j.limits, "2028-02", "Кофе", 1500);
    expect(j.limits.some((l) => l.annual)).toBe(false);
    expect(budgetOverview(j, asOf, "Год", asOf).categories[0].limit).toBe(
      12501,
    );
    expect(() => putAnnualLimit(j.limits, "2028", "", -1)).toThrow();
  });
  it("carries positive balances only once, follows backdated edits and skips gaps", () => {
    const j = blank();
    j.limits = putMonthLimit(j.limits, "2027-12", "Кофе", 1000);
    j.limits = putAnnualLimit(j.limits, "2028", "Кофе", 12000, true);
    j.ops = [
      op("1", "2027-12-31", 200),
      op("2", "2028-01-11", 600),
      op("3", "2028-02-27", 300),
    ];
    const feb = () => budgetOverview(j, asOf, "Месяц", asOf).categories[0];
    expect(feb()).toMatchObject({
      limit: 2200,
      left: 1900,
      carried: 1200,
      daily: 950,
    });
    expect(budgetOverview(j, asOf, "Год", asOf).categories[0]).toMatchObject({
      limit: 12800,
      left: 11900,
    });
    j.ops[1].amount = 3000;
    expect(feb()).toMatchObject({ limit: 1000, carried: 0 });
    j.ops[1].void = true;
    expect(feb()).toMatchObject({ limit: 2800, carried: 1800 });
    j.limits = j.limits.filter((l) => l.month !== "2028-01");
    expect(feb()).toMatchObject({ limit: 1000, carried: 0 });
  });
  it("separates accrual periods, actuals, refunds, interest, principal and inactive entries", () => {
    const j = blank();
    j.ops = [
      op("1", "2027-12-30", 1000, "expense", {
        plan: true,
        event: { exceptions: { "2027-12-30": { date: "2028-01-03" } } },
      }),
      op("2", "2028-01-03", 1000),
      op("3", "2028-01-04", 300, "refund"),
      op("4", "2028-02-29", 10000, "income"),
      op("5", "2028-02-10", 100, "transfer"),
      op("6", "2028-01-04", 1000, "expense", { void: true }),
      op("7", "2028-02-03", 400, "payment", { interest: 21, fee: 2, fine: 1 }),
      op("8", "2028-02-04", 400, "payment", {
        interest: 15,
        fee: 2,
        plan: true,
      }),
      op("9", "2028-02-05", 900, "income", { plan: true }),
      op("10", "2028-02-12", 1000, "expense", {
        plan: true,
        event: { exceptions: { "2028-02-12": { skip: true } } },
      }),
    ];
    const prev = budgetOverview(j, "2027-12-30", "День", asOf);
    expect(prev.summary).toMatchObject({ plannedExpense: 1000, expense: 0 });
    const next = budgetOverview(j, asOf, "Год", asOf);
    expect(next.summary).toMatchObject({
      income: 10000,
      expense: 724,
      principal: 400,
      difference: 9276,
      plannedExpense: 17,
      plannedIncome: 900,
      plannedPrincipal: 400,
    });
    expect(next.months[0]).toMatchObject({ expense: 700, plannedExpense: 0 });
    expect(next.months[1]).toMatchObject({
      income: 10000,
      expense: 24,
      plannedExpense: 17,
    });
  });
  it("does not invent percentages or divide by zero", () => {
    const j = blank();
    j.limits = putMonthLimit(j.limits, "2028-02", "", 0);
    j.ops = [op("1", asOf, 900)];
    const row = budgetOverview(j, asOf, "Месяц", asOf).summary;
    expect(row).toMatchObject({
      execution: null,
      ratio: null,
      daily: 0,
      left: -900,
    });
    expect(
      Object.values(row)
        .filter((x) => typeof x === "number")
        .every(Number.isFinite),
    ).toBe(true);
    expect(() =>
      project({
        ...j,
        limits: [{ ...j.limits[0], carry: "yes" as unknown as boolean }],
      }),
    ).toThrow();
  });
});
it("keeps an automatic debt minimum separate until charges are itemised", () => {
  const j = blank();
  j.items = [
    {
      kind: "debt",
      key: "bank",
      type: "Кредит",
      name: "Тест",
      opening: 9000,
      rate: 1900,
      payment: 600,
      date: "2028-01-01",
      due: "2028-02-10",
      term: 24,
      archived: false,
    },
  ];
  const auto = budgetOverview(j, asOf, "Месяц", asOf).summary;
  expect(auto).toMatchObject({
    plannedPrincipal: 0,
    plannedExpense: 0,
    plannedUndivided: 600,
    planFree: -600,
  });
  j.ops = [
    op("1", "2028-02-10", 500, "payment", {
      to: "bank",
      interest: 90,
      fee: 10,
      plan: true,
    }),
  ];
  expect(budgetOverview(j, asOf, "Месяц", asOf).summary).toMatchObject({
    plannedPrincipal: 500,
    plannedExpense: 100,
    plannedUndivided: 0,
    planFree: -600,
  });
});
