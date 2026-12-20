import { debtMonth } from "./debtMonth";
import { runway } from "./allocation";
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
it("reconciles iPhone scenario including opening debt and sale", () => {
  const j = sample();
  j.items[2].opening = 40000;
  j.ops.push({
    ...defaults,
    id: "sale",
    kind: "sell",
    from: "a",
    to: "v",
    amount: 5000,
    bookValue: 500,
    date,
  });
  expect(project(j, month)).toMatchObject({
    wealth: 84500,
    debt: 80000,
    assets: 164500,
    income: 30000,
    expenses: 10530,
    free: 9470,
    flow: 64470,
    borrowed: 50000,
    investments: 5000,
  });
});
it("counts the current Moscow month, completed and overdue goals", () => {
  const g = {
    id: "g",
    name: "g",
    due: "2027-12-17",
    saved: 100000,
    target: 1000000,
    linked: "",
  };
  const result = (day: string) => goalProgress(g, new Map(), day);
  expect(result("2026-12-17")).toMatchObject({
    months: 13,
    first: "2026-12-17",
    pace: 69231,
  });
  expect(result("2027-01-17").pace).toBe(75000);
  expect(result("2027-12-18").months).toBe(0);
  g.saved = g.target;
  expect(result("2027-02-01").pace).toBe(0);
});
it("rolls unused minimum payments into either priority and clamps dates", () => {
  const d = project(sample(), month).debts[0];
  const ds = [
    {
      ...d,
      balance: 10000,
      rate: 0,
      payment: 2000,
      name: "small",
      due: "2027-01-31",
    },
    {
      ...d,
      balance: 20000,
      rate: 1200,
      payment: 2000,
      name: "large",
      due: "2027-01-31",
    },
  ];
  const a = forecast(ds, 8500, "rate", "2027-01"),
    b = forecast(ds, 8500, "small", "2027-01");
  expect(a.closed[0]).toContain("2027-02-28 large");
  expect(b.closed[0]).toContain("small");
  expect(a.total).toBe(30000 + a.cost);
  expect(a.cost).toBeLessThan(b.cost);
  expect(forecast([], 0, "rate").months).toBe(0);
});
it("compares baseline, reduced term and reduced payment to the kopeck without mutating debts", () => {
  const ds = [
    {
      ...project(sample()).debts[0],
      balance: 100000,
      accrued: 0,
      rate: 0,
      payment: 20000,
    },
  ];
  const base = forecast(ds, 0, "rate", undefined, 0, "original");
  const short = forecast(ds, 0, "small", undefined, 40000);
  const reduced = forecast(ds, 0, "rate", undefined, 40000, "payment");
  expect([base.months, short.months, reduced.months]).toEqual([5, 3, 5]);
  expect(reduced.schedule.map((x) => x.paid)).toEqual([
    60000, 10000, 10000, 10000, 10000,
  ]);
  expect(ds[0].balance).toBe(100000);
  ds[0].rate = 1200;
  const early = forecast(ds, 5000, "rate", undefined, 40000);
  expect(early.schedule[0]).toMatchObject({
    interest: 1000,
    paid: 65000,
    debt: 36000,
  });
  expect(early.total).toBe(100000 + early.cost);
  expect(early.cost).toBeLessThan(forecast(ds, 0, "rate").cost);
});

it("separates unpaid current expenses from full months without income", () => {
  const j = blank();
  j.items.push({date, key:"a", name:"Карта", opening:10000, type:"Дебетовая карта",
    kind:"account", rate:0, term:0, payment:0, due:"", archived:false});
  j.ops.push({...defaults, id:"r", from:"a", to:"", amount:5000, date,
    kind:"expense", plan:true, regular:true});
  for (const [months, total] of [[1,10000],[3,20000],[12,65000]]) {
    const r = runway(j, months, date);
    expect(r.remainder).toBe(5000);
    expect(r.required).toBe(total);
    expect(r.breakdown.slice(0,months+1).reduce((s,x)=>s+x.expenses+x.loans,0)).toBe(total);
    expect(r.missing).toBe(total-10000);
  }
});

it("monthly debt card matches plans, separates early payments and ignores voids", () => {
  const j = sample();
  const debt = j.items.find(i => i.key === "d")!;
  expect(debtMonth(j, date).unknown).toEqual([debt.name]);
  debt.due = "2026-03-15";
  const asOf = "2026-03-16";
  expect(debtMonth(j, asOf).dueNow).toBe(10000);
  const payment = {...defaults, id:"part", from:"a", to:"d", date, kind:"payment" as const, amount:3500};
  j.ops.push(payment, {...payment, id:"void", void:true});
  const partial = debtMonth(j, asOf);
  expect(partial.remaining).toBe(6500);
  expect(partial.pending[0].overdue).toBe(true);
  j.ops.push({...payment, id:"scheduled", date:"2026-03-20", plan:true, amount:8000});
  expect(debtMonth(j, asOf).remaining).toBe(4500);
  expect(debtMonth(j, asOf).dueNow).toBe(0);
  j.ops.push({...payment, id:"rest", amount:4500});
  expect(debtMonth(j, asOf).pending).toHaveLength(0);
});

it("a single top-up never spends the unused part of the final instalment", () => {
  const d = project(sample(), month, date).debts[0];
  const r = forecast([{...d, balance:10000, rate:0, accrued:0, payment:6000, due:"2027-01-15"}], 0, "rate", "2027-01", 1000, "once");
  expect(r.schedule.map(s => s.paid)).toEqual([7000,3000]);
  expect(r.total).toBe(10000);
});
