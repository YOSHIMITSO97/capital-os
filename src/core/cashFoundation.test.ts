import { expect, it } from "vitest";
import {
  blank,
  classes,
  defaults,
  project,
  type Operation,
  type Position,
} from "./journal";
import { percentOf } from "./finance";
import { liquidity } from "./liquidity";
import { plan, scenario, compareDecisions } from "./plan";
import { reconcile } from "./reconcile";
import { salaryPlan, type PayrollInput } from "./payroll";
import { dueInMonth } from "./schedule";

// Independent examples in integral kopecks, with explicit dates and no clock.
const when = "2026-01-02";
const month = "2026-01";
function context(opening = 10000) {
  const j = blank();
  j.items.push(item("cash", "account", opening));
  return j;
}
function item(key: string, kind: Position["kind"], opening: number): Position {
  return {
    key,
    kind,
    name: key,
    opening,
    type: classes[kind][0],
    date: "2016-01-01",
    rate: 0,
    term: 0,
    payment: 0,
    due: "",
    archived: false,
  };
}
function event(
  id: string,
  kind: Operation["kind"],
  amount: number,
  overrides: Partial<Operation> = {},
): Operation {
  return {
    ...defaults,
    id,
    kind,
    date: when,
    amount,
    from: "cash",
    to: "",
    ...overrides,
  };
}

it("MATH-01 · transfer changes only the two accounts and a reversal restores both", () => {
  const j = context();
  j.items.push(item("other", "account", 0));
  j.ops.push(
    event("a", "income", 5000),
    event("b", "expense", 2000),
    event("c", "transfer", 1000, { to: "other" }),
  );
  const result = project(j, month);
  expect(result.list.map((p) => p.balance)).toEqual([12000, 1000]);
  expect(result).toMatchObject({ flow: 3000, wealth: 13000, liquid: 13000 });
  j.ops[2].void = true;
  expect(project(j, month).list.map((p) => p.balance)).toEqual([13000, 0]);
  expect(project(j, month).wealth).toBe(result.wealth);
});
it("MATH-02 · term deposit, missing limit, actual available and balance cap", () => {
  const j = context(50000);
  j.items[0].type = "Вклад";
  expect(project(j, month).liquid).toBe(0);
  j.items[0].available = 8000;
  expect(project(j, month).liquid).toBe(8000);
  j.ops.push(event("a", "expense", 45000));
  expect(project(j, month)).toMatchObject({ liquid: 5000, wealth: 5000 });
});
it("MATH-03 MATH-04 · balance sheet includes opening debt interest once, never credit limits", () => {
  const j = context(20000);
  j.items.push(
    {
      ...item("stock", "asset", 3 * 7000),
      instrument: "moex:SBER",
      quantity: "3",
    },
    item("other", "asset", 9000),
    { ...item("loan", "debt", 9000), contract: { initialInterest: 500 } },
  );
  expect(project(j, month)).toMatchObject({
    assets: 50000,
    debt: 9500,
    wealth: 40500,
    liquid: 20000,
    expenses: 0,
  });
  j.ops.push(event("paid", "payment", 0, { interest: 500, to: "loan" }));
  expect(project(j, month)).toMatchObject({
    assets: 49500,
    debt: 9000,
    wealth: 40500,
    expenses: 500,
  });
});
it("MATH-05 · receiving, partially repaying and closing a personal loan never creates income", () => {
  const j = context(0);
  j.items.push({ ...item("loan", "debt", 0), type: "Прочий долг" });
  j.ops.push(event("loan-in", "borrow", 30000, { to: "loan" }));
  expect(project(j, month)).toMatchObject({
    debt: 30000,
    liquid: 30000,
    wealth: 0,
    income: 0,
  });
  for (const [i, amount] of [1, 9999, 20000].entries()) {
    j.ops.push(event("repay-" + i, "payment", amount, { to: "loan" }));
    const { wealth, debt, liquid, expenses } = project(j, month);
    expect(wealth).toBe(0);
    expect(debt).toBe(liquid);
    expect(expenses).toBe(0);
  }
  expect(project(j, month).debt).toBe(0);
  j.ops.push(event("excess", "payment", 1, { to: "loan" }));
  expect(() => project(j, month)).toThrow();
});
it("MATH-06 MATH-07 MATH-08 MATH-09 MATH-10 · accrual, payment, refund and cash bridge", () => {
  const j = context();
  j.items.push(item("loan", "debt", 8000), item("asset", "asset", 0));
  j.ops.push(
    event("1", "income", 20000),
    event("2", "expense", 9000),
    event("3", "refund", 2000),
    event("4", "accrue", 1000, { from: "loan" }),
    event("5", "payment", 8000, {
      to: "loan",
      interest: 1000,
      fee: 300,
      fine: 200,
    }),
    event("6", "borrow", 5000, { to: "loan" }),
    event("7", "buy", 4500, { to: "asset" }),
    event("8", "sell", 1000, { to: "asset", bookValue: 1000 }),
  );
  const r = project(j, month);
  // 100 + 200 - 90 + 20 - 95 + 50 - 45 + 10 = 150 RUB cash.
  expect(r).toMatchObject({
    liquid: 15000,
    debt: 5000,
    expenses: 8500,
    principal: 8000,
    free: 3500,
    income: 20000,
    borrowed: 5000,
    investments: -3500,
    flow: 5000,
    wealth: 13500,
  });
  expect(percentOf(r.income - r.expenses, r.income)).toBeCloseTo(57.5, 10);
  expect(percentOf(-1, 0)).toBeNull();
  expect(percentOf(1, -1)).toBeNull();
  j.ops[2].date = "2026-02-01";
  expect(project(j, month, "2026-01-31")).toMatchObject({
    expenses: 10500,
    liquid: 13000,
  });
  expect(project(j, "2026-02")).toMatchObject({
    income: 0,
    expenses: -2000,
    liquid: 15000,
  });
});

let seq = 0;
const uuid = () => "op-" + ++seq;
const salary: PayrollInput = {
  employer: "Пример",
  month,
  from: "cash",
  amount: 16500000,
  settlement: 8,
  parts: [{ day: 23, amount: 2000000 }],
  shift: "none",
  repeat: false,
};
it("MATH-19 · net pay after withholding, advance and a third payout leaves no extra salary", () => {
  const result = salaryPlan(
    context(),
    {
      ...salary,
      amount: 10000,
      withheld: 500,
      parts: [
        { day: 23, amount: 2500 },
        { day: 15, amount: 1000 },
      ],
    },
    uuid,
  );
  expect(result.proposed.map((o) => o.amount)).toEqual([6000, 2500, 1000]);
  expect(project(result.next, month)).toMatchObject({
    plannedIncome: 9500,
    income: 0,
    liquid: 10000,
  });
});
it.each([
  [15, 150],
  [20, 145],
  [30, 135],
  [40, 125],
  [45, 120],
  [50, 115],
])(
  "MATH-20 · advance %i thousand and explicit following-month settlement",
  (advance, remaining) => {
    const settings = {
      ...salary,
      parts: [{ day: 23, amount: advance * 100000 }],
    };
    const { next, proposed } = salaryPlan(
      context(),
      { ...settings, settlementNextMonth: true },
      uuid,
    );
    expect(proposed.map((o) => o.date)).toEqual(["2026-02-08", "2026-01-23"]);
    expect(project(next, month).plannedIncome).toBe(advance * 100000);
    expect(project(next, "2026-02").plannedIncome).toBe(remaining * 100000);
    expect(project(next, "2026-03").plannedIncome).toBe(0);
    expect(
      project(salaryPlan(context(), settings, uuid).next, month).plannedIncome,
    ).toBe(16500000);
    expect(() => salaryPlan(next, settings, uuid)).toThrow(/пересекающийся/);
  },
);
it("FIN-001 · preserves December settlement after a January raise, including an early payment", () => {
  const original = {
    ...salary,
    month: "2026-12",
    repeat: true,
    settlementNextMonth: true,
  };
  const j = salaryPlan(context(), original, uuid).next;
  const raise = { ...original, month: "2027-01", amount: 18000000 };
  const revised = salaryPlan(j, raise, uuid, true).next;
  expect(project(revised, "2026-12").plannedIncome).toBe(2000000);
  expect(project(revised, "2027-01").plannedIncome).toBe(16500000);
  expect(project(revised, "2027-02").plannedIncome).toBe(18000000);
  expect(revised.history).toHaveLength(2);
  const a = salaryPlan(context(), { ...original, shift: "earlier" }, uuid);
  const early = dueInMonth(a.proposed[0], "2026-12")[0];
  expect(early.date).toBe("2026-12-30");
  a.next.ops.push(
    event("fact", "income", 14500000, { date: early.date, planId: early.id }),
  );
  expect(
    reconcile(a.next, early.date).rows.find((r) => r.key === early.id)
      ?.remaining,
  ).toBe(0);
  expect(() => salaryPlan(a.next, original, uuid, true)).toThrow(/связан/);
  expect(() => salaryPlan(a.next, raise, uuid, true)).not.toThrow();
});
it("MATH-21 · link, split, move, undo and replay a recurring bill", () => {
  const j = context();
  j.ops.push(
    event("bill", "expense", 10000, {
      plan: true,
      regular: true,
      date: "2026-01-31",
    }),
    event("part", "expense", 3500),
  );
  expect(liquidity(j, when).unlinked).toHaveLength(1);
  j.ops[1].planId = "bill";
  for (let n = 0; n < 2; n++) {
    const r = reconcile(j, when);
    expect(r.rows[0]).toMatchObject({
      target: 10000,
      fact: 3500,
      remaining: 6500,
    });
    expect(r.closing.liquid).toBe(0);
  }
  j.ops.push(
    event("part2", "expense", 6500, { planId: "bill", date: "2026-01-03" }),
  );
  expect(reconcile(j, when).rows[0].remaining).toBe(6500);
  expect(reconcile(j, "2026-01-03").rows[0].remaining).toBe(0);
  j.ops[2].date = "2026-02-01";
  expect(reconcile(j, "2026-01-31").rows[0].remaining).toBe(6500);
  expect(reconcile(j, "2026-02-01").rows[0]).toMatchObject({
    date: "2026-02-28",
    remaining: 3500,
  });
  j.ops[2].void = true;
  expect(reconcile(j, "2026-02-01").rows[0].remaining).toBe(10000);
  expect(reconcile(j, "2026-03-01").rows[0].date).toBe("2026-03-31");
  expect(() => project({ ...j, ops: [...j.ops, j.ops[1]] }, month)).toThrow(
    /Повтор/,
  );
});
it("MATH-22 · period close includes posted net and both sides of the forecast exactly once", () => {
  const j = context();
  j.ops.push(
    event("in", "income", 1000),
    event("salary", "income", 5000, { plan: true }),
    event("bill", "expense", 3000, { plan: true }),
  );
  expect(liquidity(j, when)).toMatchObject({
    first: 11000,
    closing: 13000,
    availableAfterObligations: 8000,
  });
  expect(reconcile(j, when).closing.liquid).toBe(13000);
  expect(project(j, month).liquid).toBe(11000);
});
it("MATH-23 · obligations include paid and outstanding amounts, available subtracts only pending", () => {
  const j = context();
  j.ops.push(
    event("p", "expense", 5000, { plan: true }),
    event("e", "expense", 2000, { planId: "p" }),
  );
  expect(liquidity(j, when)).toMatchObject({
    obligations: 5000,
    paidOut: 2000,
    pendingOut: 3000,
    availableAfterObligations: 5000,
  });
  j.items.push(item("d", "debt", 500));
  j.ops.push(event("last", "payment", 500, { to: "d" }));
  expect(liquidity(j, when)).toMatchObject({
    obligations: 5500,
    availableAfterObligations: 4500,
  });
});
it("MATH-24 · distinguishes first daily closing deficit from a same-day intraday gap", () => {
  const j = context(1000);
  j.ops.push(
    event("a", "expense", 1500, { date: "2026-01-03", plan: true }),
    event("b", "income", 2000, { date: "2026-01-04", plan: true }),
  );
  expect(liquidity(j, when)).toMatchObject({
    minimumClosing: -500,
    closingDeficit: 500,
    closingGap: "2026-01-03",
    closing: 1500,
  });
  const k = context();
  k.ops.push(
    event("a", "expense", 12000, { plan: true }),
    event("b", "income", 10000, { plan: true }),
  );
  expect(liquidity(k, when)).toMatchObject({
    minimum: -2000,
    gap: when,
    minimumClosing: 8000,
    closingDeficit: 0,
    closingGap: undefined,
    closing: 8000,
  });
});
it("C22 · no ranking on the basis of an estimated card minimum after a real statement", () => {
  const j = context(50000);
  j.items.push({
    ...item("card", "debt", 30000),
    type: "Кредитная карта",
    payment: 1000,
    due: "2027-01-05",
  });
  const start = "2026-12-31";
  const p = plan(j, 2, start, true);
  expect(p.rows.map((r) => r.estimatedCards)).toEqual([[], ["card"]]);
  expect(
    compareDecisions(p, 1000, 1, 1, 0).every(
      (r) => r.incomplete && r.alternative === null,
    ),
  ).toBe(true);
  const daily = liquidity(j, start);
  expect(daily.unknown).toEqual(["card"]);
  expect(daily.days.flatMap((d) => d.entries).map((x) => x.amount)).toEqual([
    1000,
  ]);
  expect(scenario(p.rows, 500, 0)[1].events.at(-1)?.date).toBe("2027-02-28");
});
it.each([1, 3, 5, 10])(
  "FIN-002 FIN-003 · %i years of recurring facts and retrospective correction",
  (years) => {
    const j = context(0);
    j.ops.push(
      event("pay", "income", 310000, {
        plan: true,
        regular: true,
        date: "2016-01-08",
      }),
      event("rent", "expense", 125000, {
        plan: true,
        regular: true,
        date: "2016-01-31",
      }),
    );
    // Independent monthly net in kopecks: 310000 - (35000 + 90000) = 185000.
    for (let i = 0; i < years * 12; i++) {
      const m = new Date(Date.UTC(2016, i, 1)).toISOString().slice(0, 7);
      j.ops.push(
        event("i" + i, "income", 310000, { date: m + "-08", planId: "pay" }),
        event("e" + i, "expense", 35000, { date: m + "-12", planId: "rent" }),
        event("r" + i, "expense", 90000, { date: m + "-26", planId: "rent" }),
      );
      const pending = reconcile(j, m + "-15");
      expect(pending.rows.find((row) => row.key === "rent")?.remaining).toBe(
        90000,
      );
      expect(pending.closing.liquid).toBe((i + 1) * 185000);
      const r = project(j, m, m + "-26");
      expect(r.flow).toBe(185000);
      expect(r.wealth).toBe((i + 1) * 185000);
    }
    const last = String(2015 + years) + "-12";
    j.ops[3].amount += 1;
    expect(project(j, last).liquid).toBe(years * 12 * 185000 - 1);
    j.ops[3].void = true;
    expect(project(j, last).liquid).toBe(years * 12 * 185000 + 35000);
  },
);
