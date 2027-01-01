import { it, expect } from "vitest";
import { debtSchedule, refinancing } from "./agreement";
import {
  blank,
  defaults,
  project,
  sum,
  type Balance,
  type Position,
  type Operation,
} from "./journal";
import { liquidity } from "./liquidity";
import { payday } from "./payday";
import { salaryPlan, type PayrollInput } from "./payroll";
import { plan } from "./plan";
import { reconcile } from "./reconcile";
import { dueInMonth, shiftDay, workDays, working } from "./schedule";
import { monthAt } from "./time";

const account: Position = {
  key: "a",
  name: "Тестовый счёт",
  opening: 1_000_000,
  rate: 0,
  term: 0,
  payment: 0,
  date: "2026-01-01",
  due: "",
  archived: false,
  kind: "account",
  type: "Банковский счёт",
};
const loan: Position = {
  ...account,
  key: "d",
  name: "Банк 1",
  kind: "debt",
  type: "Кредит",
  opening: 500000,
  payment: 51000,
  rate: 1200,
  term: 11,
  due: "2027-01-31",
};
const op: Operation = {
  ...defaults,
  kind: "income",
  date: "2026-12-30",
  from: "a",
  to: "",
  amount: 220000,
  id: "one",
};
const salary: PayrollInput = {
  employer: "Пример",
  month: "2026-12",
  amount: 16_500_000,
  settlement: 8,
  parts: [{ day: 23, amount: 6_500_000 }],
  shift: "earlier",
  from: "a",
  repeat: true,
};
const profile = () => ({ ...blank(), items: [account] });
let n = 0;
const id = () => "test" + ++n;
const now = "2026-12-29";

it("follows the five-day Russian calendar, including Saturday duty day and a year boundary", () => {
  expect(shiftDay("2026-01-08", "earlier")).toBe("2025-12-30");
  expect(shiftDay("2027-01-08", "earlier")).toBe("2026-12-30");
  expect(shiftDay("2027-01-08", "later")).toBe("2027-01-11");
  expect(shiftDay("2027-02-23", "earlier")).toBe("2027-02-20");
  expect(working("2027-02-22")).toBe(false);
  expect(working("2027-02-20")).toBe(true);
  for (const year of [2026, 2027])
    expect(
      sum(
        Array.from({ length: 12 }, (_, i) =>
          workDays(monthAt(year + "-01", i)),
        ),
      ),
    ).toBe(247);
});
it("splits 165000 without a third income and identifies an early January payment separately in December", () => {
  const { proposed, next: j } = salaryPlan(profile(), salary, id);
  expect(proposed.map((o) => o.amount)).toEqual([10_000_000, 6_500_000]);
  expect(project(j, "2026-12", now)).toMatchObject({
    income: 0,
    liquid: 1_000_000,
    plannedIncome: 26_500_000,
  });
  expect(project(j, "2027-01")).toMatchObject({ plannedIncome: 6_500_000 });
  expect(payday(j, now).until).toBe("2026-12-30");
  expect(plan(j, 2, now, true).rows.map((r) => r.income)).toEqual([
    6_500_000, 16_500_000,
  ]);
  const early = dueInMonth(proposed[0], "2026-12")[1];
  j.ops.push({ ...op, planId: early.id, amount: early.amount });
  const review = reconcile(j, "2026-12-30");
  expect(review.rows.find((r) => r.date === "2026-12-30")?.remaining).toBe(0);
  expect(review.rows.find((r) => r.date === "2026-12-08")?.remaining).toBe(
    10_000_000,
  );
  expect(review.timeline.closing).toBe(11_000_000);
  expect(() =>
    salaryPlan(j, { ...salary, month: "2027-01" }, id, true),
  ).toThrow(/связан/);
});
it("limits salary changes to future nominal dates, supports two employers and prevents overlap", () => {
  const start = salaryPlan(profile(), salary, id).next;
  expect(() => salaryPlan(start, salary, id)).toThrow(/пересекающийся/);
  const updated = salaryPlan(
    start,
    { ...salary, month: "2027-02", amount: 18_000_000 },
    id,
    true,
  ).next;
  expect(project(updated, "2027-01").plannedIncome).toBe(6_500_000);
  expect(project(updated, "2027-02").plannedIncome).toBe(18_000_000);
  expect(updated.history).toHaveLength(2);
  const next = salaryPlan(updated, { ...salary, employer: "Другой" }, id).next;
  expect(project(next, "2027-02").plannedIncome).toBe(34_500_000);
});
it("gross, supplied withholding, worked days and third payout have penny precision", () => {
  const one = {
    ...salary,
    repeat: false,
    amount: 10_000_001,
    worked: 10,
    norm: 20,
    withheld: 100000,
    accrued: 7000000,
    parts: [
      { day: 17, amount: 1000000 },
      { day: 23, amount: 2000000 },
    ],
  };
  const result = salaryPlan(profile(), one, id);
  expect(result.net).toBe(4_900_001);
  expect(project(result.next, "2026-12")).toMatchObject({
    plannedIncome: 4900001,
    income: 0,
  });
  expect(project(result.next, "2027-01").plannedIncome).toBe(0);
  expect(salaryPlan(profile(), { ...one, netOverride: 4567890 }, id).net).toBe(
    4567890,
  );
  expect(() => salaryPlan(profile(), { ...one, worked: 21 }, id)).toThrow();
  expect(() =>
    salaryPlan(profile(), { ...one, netOverride: 3000000 }, id),
  ).toThrow();
});
it("quarterly and yearly recurrences respect short months and the plan boundary", () => {
  const j = profile();
  j.ops.push({
    ...op,
    kind: "expense",
    date: "2026-11-30",
    regular: true,
    plan: true,
    interval: 3,
    until: "2027-02",
  });
  expect(dueInMonth(j.ops[0], "2027-02")[0].date).toBe("2027-02-28");
  expect(plan(j, 5, now, true).rows.map((r) => r.expenses)).toEqual([
    0, 220000, 0, 0, 0,
  ]);
  expect(project(j, "2027-01").plannedExpense).toBe(0);
  expect(
    dueInMonth({ ...j.ops[0], interval: 12, until: undefined }, "2027-11"),
  ).toHaveLength(1);
});
it("opening accrued interest reduces wealth once, principal and accrual settlement are neutral, only new charges reduce it", () => {
  const j = profile();
  j.items.push({
    ...loan,
    contract: {
      original: 750000,
      initialInterest: 12000,
      fees: 3200,
      insurance: 100,
    },
  });
  expect(project(j)).toMatchObject({
    debt: 512000,
    wealth: 488000,
    liquid: 1000000,
  });
  j.ops.push({
    ...op,
    kind: "payment",
    to: "d",
    amount: 30000,
    interest: 12000,
    fee: 100,
  });
  expect(project(j, "2026-12")).toMatchObject({
    debt: 470000,
    wealth: 487900,
    liquid: 957900,
    principal: 30000,
  });
  expect(project(j, "2027-01")).toMatchObject({
    debt: 470000,
    wealth: 487900,
    liquid: 957900,
    principal: 0,
  });
  j.ops.push({
    ...op,
    id: "two",
    kind: "payment",
    to: "d",
    early: true,
    amount: 470000,
  });
  expect(project(j)).toMatchObject({ debt: 0, wealth: 487900, liquid: 487900 });
  expect(liquidity(j, "2026-12-30").next).toBeUndefined();
});
it("separates card statement, limit and grace amount from minimum payment and account cash", () => {
  const j = profile();
  j.items.push({
    ...loan,
    type: "Кредитная карта",
    opening: 320000,
    due: "2026-12-30",
    payment: 10000,
    cardTerms: { asOf: now, limit: 8500000, graceAmount: 320000 },
    contract: {
      usedLimit: 320000,
      ownFunds: 500000,
      spendable: 8500000,
      graceDays: 60,
      cashRate: 3400,
    },
  });
  const r = liquidity(j, now);
  expect(r.first).toBe(1000000);
  expect(project(j).wealth).toBe(680000);
  expect(r.grace[0].graceEnd).toBeUndefined();
  expect(r.unknown).toContain(loan.name);
  expect(r.untilIncome).toBe(10000);
  j.ops.push({ ...op, to: "d", kind: "payment", amount: 10000 });
  expect(liquidity(j, "2026-12-30").grace[0].stale).toBe(true);
});
it("validates chronology, negative fields and the first post-holiday instalment", () => {
  const j = profile();
  for (const contract of [
    { initialInterest: -1 },
    { graceDays: 1.2 },
    { statementStart: "2026-05-01", statementEnd: "2026-04-30" },
    { holidayUntil: loan.due },
  ])
    expect(() =>
      project({ ...j, items: [account, { ...loan, contract }] }),
    ).toThrow();
});
it("compares loan term, payment and refinancing with no writes, and clamps February", () => {
  const d: Balance = { ...loan, balance: loan.opening, accrued: 0 };
  const before = JSON.stringify(d);
  const original = debtSchedule(d, now);
  expect(original.rows[0]).toMatchObject({
    payment: 51000,
    charge: 5000,
    principal: 46000,
    balance: 454000,
  });
  expect(original.rows[1].date).toBe("2027-02-28");
  expect(original.rows[2].date).toBe("2027-03-31");
  const shortened = debtSchedule(d, now, 100000);
  const reduced = debtSchedule(d, now, 100000, true);
  expect(shortened.rows.length).toBeLessThan(original.rows.length);
  expect(reduced.rows[0].payment).toBeLessThan(original.rows[0].payment);
  expect(reduced.rows).toHaveLength(11);
  for (const x of [original, shortened, reduced])
    expect(x.rows.at(-1)?.balance).toBe(0);
  expect(refinancing(original.total, 10, 52000, 15000)).toEqual({
    cost: 535000,
    savings: original.total - 535000,
  });
  const equal = debtSchedule({ ...d, contract: { scheme: "principal" } }, now);
  expect(equal.rows[0].principal).toBe(equal.rows[1].principal);
  expect(sum(equal.rows.map((r) => r.principal))).toBe(loan.opening);
  expect(() => debtSchedule({ ...d, missingRate: true }, now)).toThrow();
  expect(() => debtSchedule({ ...d, type: "Кредитная карта" }, now)).toThrow();
  expect(JSON.stringify(d)).toBe(before);
});
it("uses the daily low before salary, does not subtract a locked reserve twice and recalculates after confirmation", () => {
  const j = profile();
  j.items.push({
    ...account,
    key: "reserve",
    opening: 500000,
    available: 100000,
  });
  j.signature = { reserve: "reserve" };
  j.ops.push(
    { ...op, plan: true, amount: 3000000 },
    { ...op, id: "two", plan: true, kind: "expense", amount: 1300000 },
  );
  const r = liquidity(j, now);
  expect(r.days).toHaveLength(60);
  expect(r).toMatchObject({
    first: 1100000,
    protectedCash: 100000,
    minimum: -200000,
    gap: "2026-12-30",
    deficit: 200000,
    free: 0,
    untilIncome: 1300000,
    breach: "2026-12-30",
  });
  expect(r.days[1].closing).toBe(2800000);
  j.ops.push({ ...op, id: "three", planId: "one", amount: 3000000 });
  const paid = liquidity(j, "2026-12-30");
  expect(paid.income).toBeUndefined();
  expect(paid.days[0].closing).toBe(2800000);
  expect(paid.free).toBe(2700000);
});
it("does not add explicit forward debt plans on top of recurring bank instalments", () => {
  const j = profile();
  j.items.push(loan);
  j.ops.push({
    ...op,
    date: "2027-01-15",
    to: "d",
    kind: "payment",
    amount: 60000,
    interest: 5000,
    plan: true,
  });
  const r = liquidity(j, now);
  expect(
    r.days
      .filter((d) => d.date.startsWith("2027-01"))
      .flatMap((d) => d.entries),
  ).toHaveLength(1);
  expect(r.next).toMatchObject({ date: "2027-01-15", amount: 65000 });
});
it("flags a possible duplicated receipt without deciding the match for the owner", () => {
  const j = profile();
  j.ops.push(
    { ...op, date: now, category: "Зарплата" },
    { ...op, id: "plan", plan: true, category: "Зарплата" },
  );
  const review = liquidity(j, now);
  expect(review.unlinked.map((r) => r.matching[0].id)).toEqual(["plan"]);
  expect(j.ops[0].planId).toBeUndefined();
  j.ops[0].planId = "plan";
  const updated = liquidity(j, now);
  expect(updated.unlinked).toHaveLength(0);
  expect(updated.days[1].closing).toBe(account.opening + op.amount);
});
it("never repeats a previous card minimum in the next billing cycle", () => {
  const j = profile();
  j.items.push({ ...loan, type: "Кредитная карта", due: "2026-11-23" });
  const r = reconcile(j, now);
  expect(r.rows).toHaveLength(0);
  expect(r.unknown).toEqual([loan.name]);
});
