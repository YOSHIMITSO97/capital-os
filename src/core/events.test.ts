import { eventSettings } from "../ui/EventFields";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Finance } from "../ui/Finance";
import { expect, it } from "vitest";
import {
  blank,
  defaults,
  project,
  validateEdit,
  type Journal,
  type Operation,
  type Position,
} from "./journal";
import { calendarEvents, dayView, windowFor, moveWindow } from "./calendarView";
import {
  cashEvents,
  periodEvents,
  linkFact,
  changeEvent,
  cancelConfirmation,
  confirmEvent,
  specifyPayment,
} from "./events";
import { reconcile } from "./reconcile";
import { liquidity } from "./liquidity";
import { plan } from "./plan";
import { salaryPlan, type PayrollInput } from "./payroll";
import { dueInMonth } from "./schedule";

const account: Position = {
  kind: "account",
  name: "Тест",
  key: "test",
  type: "Наличные",
  archived: false,
  date: "2025-01-01",
  opening: 1_000_000,
  rate: 0,
  payment: 0,
  term: 0,
  due: "",
};
const bill: Operation = {
  ...defaults,
  id: "rent",
  plan: true,
  kind: "expense",
  from: "test",
  to: "",
  date: "2026-12-30",
  amount: 10_000,
  category: "Аренда",
  regular: true,
};
function journal(...ops: Operation[]): Journal {
  return { ...blank(), items: [account], ops };
}
const dec = "2026-12",
  jan = "2027-01";
const jan3 = jan + "-03";

it("FIN-003 · 30 December accrual, partial payment, January remainder and reversal", () => {
  const j = journal(bill);
  const event = periodEvents(j, dec)[0];
  const partial = confirmEvent(
    j,
    event,
    { date: "2026-12-26", amount: 3500 },
    jan3,
    "p1",
  );
  const moved = changeEvent(partial, event, { date: jan3 });
  const p = periodEvents(moved, dec)[0];
  expect(p).toMatchObject({
    initialDate: bill.date,
    contractDate: bill.date,
    date: jan3,
    period: dec,
    amount: 10_000,
  });
  expect(project(moved, dec)).toMatchObject({
    liquid: 996_500,
    expenses: 3500,
  });
  expect(reconcile(moved, "2026-12-31").rows).toHaveLength(0);
  expect(periodEvents(moved, jan)).toHaveLength(1);
  expect(reconcile(moved, jan3).rows.map((r) => r.remaining)).toEqual([
    6500, 10000,
  ]);
  expect(plan(moved, 1, "2026-12-31", true).rows[0].expenses).toBe(16500);
  expect(liquidity(moved, "2026-12-31", undefined, 4).pendingOut).toBe(6500);
  const paid = confirmEvent(moved, p, { date: jan3, amount: 6500 }, jan3, "p2");
  expect(project(paid, jan)).toMatchObject({ liquid: 990_000, expenses: 6500 });
  expect(reconcile(paid, jan3).rows.map((r) => r.remaining)).toEqual([
    0, 10000,
  ]);
  expect(() =>
    confirmEvent(paid, p, { date: jan3, amount: 6500 }, jan3, "repeat"),
  ).toThrow();
  const undone = cancelConfirmation(paid, p, "p2");
  expect(project(undone, jan)).toMatchObject({ liquid: 996_500, expenses: 0 });
  expect(undone.history.map((o) => o.id)).toEqual(["rent", "p2"]);
  expect(reconcile(undone, jan3).rows[0].remaining).toBe(6500);
  expect(j.ops).toEqual([bill]);
});

it("FIN-003 · late January fact is not credited to the next monthly obligation", () => {
  const j = journal(bill, { ...bill, id: "x", date: jan3, plan: false });
  const p = periodEvents(j, dec)[0];
  const linked = linkFact(j, p, "x");
  expect(
    calendarEvents(linked, bill.date, "День", jan3).events[0],
  ).toMatchObject({ remaining: 0, paid: 10_000 });
  expect(reconcile(linked, jan3).rows[0].remaining).toBe(10_000);
  expect(project(linked, jan)).toMatchObject({
    expenses: 10000,
    liquid: 990000,
  });
  expect(() => linkFact(linked, periodEvents(linked, jan)[0], "x")).toThrow();
  expect(cancelConfirmation(linked, p, "x", true).ops[1]).toEqual(j.ops[1]);
});
it("FIN-003 · early payment disappears from future cash projection but not the contract budget", () => {
  const j = journal({ ...bill, date: jan3, regular: false });
  const p = periodEvents(j, jan)[0];
  const early = confirmEvent(
    j,
    p,
    { date: bill.date, amount: 10_000 },
    bill.date,
    "early",
  );
  expect(periodEvents(early, jan)[0].amount).toBe(10_000);
  expect(plan(early, 1, bill.date, true).rows[0].expenses).toBe(0);
  expect(liquidity(early, bill.date).pendingOut).toBe(0);
  expect(reconcile(early, jan3).rows[0].remaining).toBe(0);
  expect(() =>
    confirmEvent(j, p, { date: jan3, amount: 100 }, bill.date, "future"),
  ).toThrow();
});
it("FIN-004 · amount revision, single exception, pause, resume, skip, restore and stop", () => {
  const base = journal(bill);
  const january = periodEvents(base, jan)[0];
  const changed = changeEvent(base, january, { amount: 7500 }, true);
  expect(project(changed, jan).plannedExpense).toBe(7500);
  expect(project(changed, dec).plannedExpense).toBe(10000);
  const feb = periodEvents(changed, "2027-02")[0];
  const once = changeEvent(changed, feb, { amount: 8000 });
  expect(project(once, "2027-02").plannedExpense).toBe(8000);
  expect(project(once, "2027-03").plannedExpense).toBe(7500);
  const paused = changeEvent(
    once,
    periodEvents(once, jan)[0],
    { state: "paused" },
    true,
  );
  expect(periodEvents(paused, "2027-03")).toHaveLength(0);
  const resumed = changeEvent(
    paused,
    cashEvents(paused, "2027-02", true)[0],
    { state: "active" },
    true,
  );
  const skipped = changeEvent(resumed, periodEvents(resumed, "2027-02")[0], {
    skip: true,
  });
  expect(periodEvents(skipped, "2027-02")).toHaveLength(0);
  const restored = changeEvent(
    skipped,
    cashEvents(skipped, "2027-02", true)[0],
    { skip: false },
  );
  expect(project(restored, "2027-02").plannedExpense).toBe(8000);
  const ended = changeEvent(
    restored,
    periodEvents(restored, "2027-03")[0],
    { state: "ended" },
    true,
  );
  expect(project(ended, "2027-04").plannedExpense).toBe(0);
  expect(project(ended, "2027-04").liquid).toBe(account.opening);
});
it("R044 · a partly paid overdue plan stays visible until explicitly moved", () => {
  const j = journal(bill);
  const p = periodEvents(j, dec)[0];
  const partial = confirmEvent(
    j,
    p,
    { date: bill.date, amount: 1 },
    jan3,
    "paid",
  );
  expect(
    calendarEvents(partial, bill.date, "День", jan3).events[0],
  ).toMatchObject({ paid: 1, remaining: 9999, overdue: true });
  expect(() => changeEvent(partial, p, { skip: true })).toThrow();
  expect(() => changeEvent(partial, p, { amount: 0 })).toThrow();
  expect(() => changeEvent(partial, p, { state: "ended" }, true)).toThrow();
  expect(() => changeEvent(partial, p, { date: "2024-01-01" })).toThrow();
});

it("FIN-001 · an employer's one-period correction preserves next-month settlement, other employers and later terms", () => {
  let id = 0;
  const uuid = () => String(++id);
  const input: PayrollInput = {
    employer: "Один",
    amount: 16_500_000,
    parts: [{ day: 23, amount: 4_000_000 }],
    settlement: 8,
    settlementNextMonth: true,
    repeat: true,
    month: dec,
    from: "test",
    shift: "none",
    starts: dec + "-15",
  };
  const j = salaryPlan(journal(), input, uuid).next;
  const both = salaryPlan(j, { ...input, employer: "Второй" }, uuid).next;
  const changed = salaryPlan(
    both,
    { ...input, repeat: false, parts: [{ day: 23, amount: 3_500_000 }] },
    uuid,
    true,
  ).next;
  const one = periodEvents(changed, dec).filter(
    (o) => o.payroll?.employer === "Один",
  );
  expect(one.map((o) => [o.date, o.amount])).toEqual([
    [dec + "-23", 3_500_000],
    [jan + "-08", 13_000_000],
  ]);
  expect(periodEvents(changed, dec)).toHaveLength(4);
  expect(periodEvents(changed, jan).map((o) => o.amount)).toEqual([
    4_000_000, 4_000_000, 12_500_000, 12_500_000,
  ]);
  const paid = confirmEvent(
    changed,
    one[1],
    { date: jan + "-12", amount: 13_000_000 },
    jan + "-12",
    "paycheck",
  );
  expect(() => salaryPlan(paid, input, uuid, true)).toThrow(/связан/);
  expect(project(paid, jan).income).toBe(13_000_000);
});

it("C25 · daily, weekly, biweekly, half-yearly and custom schedules retain distinct keys", () => {
  const series = { ...bill, event: { everyDays: 1 } };
  expect(dueInMonth(series, jan)).toHaveLength(31);
  expect(
    dueInMonth({ ...series, event: { everyDays: 7 } }, jan).map((o) => o.date),
  ).toEqual(["2027-01-06", "2027-01-13", "2027-01-20", "2027-01-27"]);
  expect(dueInMonth({ ...series, event: { everyDays: 14 } }, jan)).toHaveLength(
    2,
  );
  expect(dueInMonth({ ...bill, interval: 6 }, "2027-06")).toHaveLength(1);
  expect(dueInMonth({ ...bill, interval: 6 }, "2027-07")).toHaveLength(0);
  expect(
    dueInMonth({ ...bill, event: { dates: [jan3, jan + "-10"] } }, jan),
  ).toHaveLength(2);
  const shifted = journal({ ...series, shift: "later" });
  const due = cashEvents(shifted, jan);
  expect(new Set(due.map((p) => p.id)).size).toBe(due.length);
  const first = due[0],
    second = due[1];
  expect(first.date).toBe(second.date);
  const j = confirmEvent(
    shifted,
    first,
    { date: first.date, amount: bill.amount },
    first.date,
    "only",
  );
  const rows = reconcile(j, first.date).rows;
  expect(rows.find((r) => r.key === first.id)?.remaining).toBe(0);
  expect(rows.find((r) => r.key === second.id)?.remaining).toBe(10000);
  expect(() =>
    project(journal({ ...bill, event: { everyDays: 0 } })),
  ).toThrow();
});
it("C25 · weekly cross-year range and date drill-down show actuals and a conservative closing balance", () => {
  expect(windowFor(jan3, "Неделя")).toEqual(["2026-12-28", "2027-01-03"]);
  expect(moveWindow("2028-02-29", "Год", 1)).toBe("2029-02-28");
  const j = journal(bill, {
    ...bill,
    id: "bonus",
    kind: "income",
    plan: false,
    amount: 2000,
  });
  const view = calendarEvents(j, bill.date, "Неделя", bill.date);
  expect(dayView(j, bill.date, bill.date, view)).toMatchObject({
    opening: 1000000,
    closing: 992000,
    income: 0,
    expense: 10000,
    due: 0,
  });
  expect(view.actual.map((o) => o.id)).toEqual(["bonus"]);
});
it("R045 · explicit instalments replace the inferred minimum, with charges posted once", () => {
  const j = journal();
  j.items.push({
    ...account,
    kind: "debt",
    key: "loan",
    type: "Рассрочка",
    opening: 20000,
    due: bill.date,
    payment: 10000,
    term: 2,
  });
  const event = periodEvents(j, dec)[0];
  expect(event.amount).toBe(10000);
  j.ops.push({
    ...bill,
    kind: "payment",
    to: "loan",
    regular: false,
    fee: 300,
  });
  expect(periodEvents(j, dec)).toHaveLength(1);
  const p = periodEvents(j, dec)[0];
  const next = confirmEvent(
    j,
    p,
    { amount: 10000, fee: 300, date: jan3 },
    jan3,
    "pay",
  );
  expect(project(next, jan)).toMatchObject({
    principal: 10000,
    expenses: 300,
    liquid: 989700,
    debt: 10000,
  });
  expect(reconcile(next, jan3).rows[0].remaining).toBe(10000);
});

it("FIN-003 · partial December instalment moved into January preserves the separate January obligation", () => {
  const j = journal();
  j.items.push({
    ...account,
    kind: "debt",
    key: "loan",
    type: "Рассрочка",
    opening: 20000,
    due: bill.date,
    payment: 10000,
    term: 2,
  });
  const p = periodEvents(j, dec)[0];
  const partial = confirmEvent(
    j,
    p,
    { amount: 3500, date: bill.date, from: "test" },
    bill.date,
    "early-half",
  );
  const explicit = specifyPayment(partial, p, "test", 0, "statement");
  expect(periodEvents(explicit, dec)).toHaveLength(1);
  expect(reconcile(explicit, bill.date).rows[0].remaining).toBe(6500);
  const moved = changeEvent(explicit, periodEvents(explicit, dec)[0], {
    date: jan3,
  });
  expect(reconcile(moved, bill.date).rows).toHaveLength(0);
  expect(reconcile(moved, jan3).rows.map((r) => r.remaining)).toEqual([
    6500, 10000,
  ]);
  expect(liquidity(moved, bill.date, undefined, 35).pendingOut).toBe(16500);
  expect(periodEvents(moved, jan)).toHaveLength(1);
  const settled = confirmEvent(
    moved,
    periodEvents(moved, dec)[0],
    { date: jan3, amount: 6500 },
    jan3,
    "other-half",
  );
  expect(reconcile(settled, jan3).rows.map((r) => r.remaining)).toEqual([
    0, 10000,
  ]);
  expect(project(settled, jan)).toMatchObject({
    liquid: 990000,
    principal: 6500,
    debt: 10000,
  });
  expect(periodEvents(settled, "2027-02")).toHaveLength(0);
  expect(settled.history.map((o) => o.id)).toEqual(["early-half", "statement"]);
});

it("C25 · opening cash includes the spendable part of new accounts on the selected day", () => {
  const j = journal(bill);
  j.items = [
    { ...account, date: bill.date },
    { ...account, key: "capped", date: bill.date, available: 25 },
  ];
  const window = calendarEvents(j, bill.date, "День", bill.date);
  expect(dayView(j, bill.date, bill.date, window)).toMatchObject({
    opening: 1000025,
    closing: 990025,
  });
});
it("R045 · projection and calendar both carry an instalment once and conserve wealth after charges", () => {
  const j = journal({
    ...bill,
    kind: "payment",
    to: "loan",
    regular: false,
    fee: 300,
    interest: 500,
  });
  j.items.push({
    ...account,
    kind: "debt",
    key: "loan",
    type: "Рассрочка",
    opening: 20000,
    due: bill.date,
    payment: 10000,
    term: 2,
  });
  const p = periodEvents(j, dec)[0];
  const partial = confirmEvent(
    j,
    p,
    { date: bill.date, amount: 3500, fee: 300 },
    bill.date,
    "partial",
  );
  const moved = changeEvent(partial, p, { date: jan3 });
  const forecast = plan(moved, 2, bill.date, true);
  expect(forecast.rows[0]).toMatchObject({
    paid: 17000,
    debt: 0,
    liquid: 979200,
    wealth: 979200,
    interest: 500,
  });
  expect(forecast.rows[1].paid).toBe(0);
  expect(forecast.rows[0].events.map((e) => e.amount)).toEqual([7000, 10000]);
  expect(liquidity(moved, bill.date, undefined, 35).pendingOut).toBe(17000);
  expect(project(moved, dec)).toMatchObject({ liquid: 996200, wealth: 979700 });
});

it("FIN-003 · a manual unlinked payment goes to one of two dates across a month boundary", () => {
  const j = journal({ ...bill, kind: "payment", to: "loan", regular: false });
  j.items.push({
    ...account,
    kind: "debt",
    key: "loan",
    type: "Кредит",
    opening: 30000,
    due: bill.date,
    payment: 10000,
    term: 3,
  });
  const moved = changeEvent(j, periodEvents(j, dec)[0], { date: jan3 });
  moved.ops.push({
    ...bill,
    id: "manual",
    kind: "payment",
    regular: false,
    plan: false,
    to: "loan",
    date: jan3,
    amount: 3000,
  });
  const current = reconcile(moved, jan3);
  expect(current.rows.map((r) => [r.fact, r.remaining])).toEqual([
    [3000, 7000],
    [0, 10000],
  ]);
  expect(
    calendarEvents(moved, jan3, "Месяц", jan3).events.map((e) => [
      e.paid,
      e.remaining,
    ]),
  ).toEqual([
    [3000, 7000],
    [0, 10000],
  ]);
  expect(liquidity(moved, jan3, current, 29).pendingOut).toBe(17000);
  expect(current.closing).toMatchObject({ debt: 10000, liquid: 980000 });
});

it("FIN-003 · editing the billing day or cancelling the explicit plan cannot orphan an active payment", () => {
  const j = journal();
  j.items.push({
    ...account,
    kind: "debt",
    key: "loan",
    type: "Кредит",
    opening: 30000,
    due: bill.date,
    payment: 10000,
    term: 3,
  });
  const p = periodEvents(j, dec)[0];
  const partial = confirmEvent(
    j,
    p,
    { amount: 3000, from: "test", date: bill.date },
    bill.date,
    "manual",
  );
  expect(() => validateEdit(partial, j)).not.toThrow();
  const moved = {
    ...partial,
    items: [account, { ...j.items[1], due: dec + "-28" }],
  };
  expect(() => validateEdit(moved, partial)).toThrow(/связан/);
  const later = {
    ...partial,
    items: [account, { ...j.items[1], due: jan + "-30" }],
  };
  expect(() => validateEdit(later, partial)).toThrow(/связан/);
  const statement = specifyPayment(partial, p, "test", 0, "statement");
  expect(() => validateEdit(statement, partial)).not.toThrow();
  const cancelled = {
    ...statement,
    ops: statement.ops.map((o) =>
      o.id === "statement" ? { ...o, void: true } : o,
    ),
  };
  expect(() => validateEdit(cancelled, statement)).toThrow(/связан/);
  const undone = cancelConfirmation(
    statement,
    periodEvents(statement, dec)[0],
    "manual",
  );
  expect(() => validateEdit(undone, statement)).not.toThrow();
  expect(() =>
    validateEdit(
      { ...undone, ops: undone.ops.map((o) => ({ ...o, void: true })) },
      undone,
    ),
  ).not.toThrow();
});

it("FIN-004 · legacy operation editor keeps weekly and custom cadence on a note-only edit", () => {
  for (const event of [{ everyDays: 7 }, { dates: [jan3, jan + "-05"] }]) {
    const o = { ...bill, event };
    const markup = renderToStaticMarkup(
      createElement(Finance, {
        journal: journal(o),
        section: "Операции",
        editId: o.id,
        hidden: false,
        navigate: () => {},
        save: () => {},
      }),
    );
    expect(markup).toContain('name="interval"');
    expect(markup).toContain(
      'value="' + (event.everyDays ? "d7" : "dates") + '" selected',
    );
    expect(eventSettings("", "", bill.date, o)).toEqual({ event });
  }
});
