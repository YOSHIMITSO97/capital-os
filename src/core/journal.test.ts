import { it, expect } from "vitest";
import {
  blank,
  project,
  defaults,
  forecast,
  migrate,
  goalProgress,
  type Operation,
} from "./journal";
import { today, moscow } from "./time";
const date = "2026-03-01",
  month = "2026-03";
function sample() {
  const j = blank();
  const a = {
    date,
    key: "a",
    name: "Карта",
    opening: 100000,
    type: "Дебетовая карта",
    kind: "account" as const,
    rate: 0,
    term: 0,
    payment: 0,
    due: "",
    archived: false,
  };
  j.items.push(
    a,
    { ...a, key: "b", opening: 0 },
    {
      ...a,
      key: "d",
      type: "Кредит",
      kind: "debt",
      opening: 0,
      rate: 1200,
      payment: 10000,
    },
    { ...a, key: "v", type: "Иной актив", kind: "asset", opening: 100 },
  );
  function add(
    kind: Operation["kind"],
    amount: number,
    to = "",
    from = "a",
    extra = {},
  ) {
    j.ops.push({
      ...defaults,
      id: String(j.ops.length),
      from,
      to,
      amount,
      date,
      kind,
      ...extra,
    });
  }
  add("income", 30000);
  add("expense", 12000);
  add("refund", 2000);
  add("transfer", 5000, "b");
  add("borrow", 50000, "d");
  add("accrue", 500, "", "d");
  add("payment", 10000, "d", "a", {
    interest: 500,
    fine: 20,
    fee: 10,
    early: true,
  });
  add("value", 500, "", "v");
  add("add", 30);
  add("expense", 300, "", "a", { plan: true, regular: true });
  return j;
}
it("synthetic reconciliation, transfers, refund, fees, debt and plans", () => {
  const j = sample();
  const s = project(j, month);
  expect(s).toMatchObject({
    income: 30000,
    expenses: 10530,
    principal: 10000,
    free: 9470,
    flow: 59470,
    liquid: 159500,
    assets: 160000,
    debt: 40000,
    wealth: 120000,
    plannedExpense: 300,
    adjustments: 30,
  });
  expect(s.breakdown.get("Прочее")).toBe(10530);
  expect(project(j, "2026-04").plannedExpense).toBe(300);
  j.ops[1].amount += 1;
  expect(project(j).wealth).toBe(119999);
  j.ops[1].void = true;
  expect(project(j).wealth).toBe(132000);
  j.ops.push(j.ops[0]);
  expect(() => project(j)).toThrow();
});
it("checks per-month rounding, term, extra payments and unattainable schedule", () => {
  const ds = project(sample()).debts;
  const normal = forecast(ds, 0, "rate");
  expect(normal.schedule[0].interest).toBe(400);
  expect(normal.months).toBe(5);
  expect(forecast(ds, 40000, "small").cost).toBe(400);
  expect(forecast([{ ...ds[0], payment: 0 }], 0, "small").finished).toBe(false);
});
it("converts PR4 account to matching balance and rounds target up", () => {
  const j = migrate({
    version: 1,
    entries: [
      { date, id: "a", key: "a", name: "A", kind: "account", opening: 1 },
    ],
  });
  const s = project(j);
  expect(s.wealth).toBe(1);
  expect(
    goalProgress(
      {
        id: "g",
        name: "g",
        due: "2026-05-01",
        linked: "a",
        saved: 0,
        target: 8,
      },
      s.items,
      date,
    ).pace,
  ).toBe(3);
});
it("uses Moscow calendar boundary regardless of device zone", () => {
  expect(today(new Date("2026-02-28T20:59:59Z"))).toBe("2026-02-28");
  expect(today(new Date("2026-02-28T21:00:00Z"))).toBe("2026-03-01");
  expect(moscow("2026-02-28T21:00:00Z")).toBe("01.03.2026, 00:00 МСК");
});

it("isolates category limits and scheduled dates from posted amounts", () => {
  const j = sample();
  j.limits.push({ category: "Прочее", month, amount: 12000 });
  const r = project(j, month);
  expect(j.limits[0].amount - r.breakdown.get("Прочее")!).toBe(1470);
  expect(project(j, "2026-02", "2026-02-28").wealth).toBe(0);
  expect(project(j, "2026-04").expenses).toBe(0);
  j.ops[1].amount = 900000;
  expect(() => project(j, month)).toThrow();
});
it("purchases exchange cash for value; partial sales change wealth by realized difference", () => {
  const j = sample();
  const s = project(j, month);
  const buy: Operation = {
    ...defaults,
    kind: "buy",
    from: "a",
    to: "v",
    amount: 800,
    date,
    id: "buy",
  };
  j.ops.push(buy);
  expect(project(j, month)).toMatchObject({
    wealth: s.wealth,
    free: s.free,
    flow: s.flow - 800,
    liquid: s.liquid - 800,
  });
  j.ops.push({ ...buy, id: "sell", kind: "sell", bookValue: 350, amount: 400 });
  expect(project(j, month)).toMatchObject({
    wealth: s.wealth + 50,
    expenses: s.expenses,
    income: s.income,
    flow: s.flow - 400,
    investments: -400,
  });
  j.ops.push({ ...buy, id: "over", kind: "sell", bookValue: 951 });
  expect(() => project(j, month)).toThrow();
});
it("liquidity reflects withdrawal restrictions, archival never erases balances", () => {
  const j = sample();
  Object.assign(j.items[0], { type: "Вклад", available: 2500 });
  Object.assign(j.items[1], { archived: true, available: 0 });
  expect(project(j, month)).toMatchObject({ liquid: 2500, wealth: 120000 });
  j.items[0].available = 9999999;
  expect(project(j, month).liquid).toBe(154500);
});
it("card draw and principal-only early repayment preserve wealth across months", () => {
  const j = sample();
  j.ops = [];
  j.items[2].type = "Кредитная карта";
  const initial = project(j, month).wealth;
  const draw: Operation = {
    ...defaults,
    kind: "borrow",
    from: "a",
    to: "d",
    amount: 10001,
    date: "2026-03-31",
    id: "draw",
  };
  j.ops.push(draw);
  expect(project(j, month)).toMatchObject({
    income: 0,
    flow: 10001,
    wealth: initial,
  });
  j.ops.push({
    ...draw,
    id: "repay",
    date: "2026-04-01",
    kind: "payment",
    early: true,
  });
  expect(project(j, "2026-04")).toMatchObject({
    debt: 0,
    expenses: 0,
    flow: -10001,
    wealth: initial,
  });
});
