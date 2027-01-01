import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Finance } from "../ui/Finance";
import { debtSchedule, refinancing } from "./agreement";
import { debtFree } from "./debtFree";
import { debtMonth } from "./debtMonth";
import { annuity } from "./finance";
import {
  blank,
  defaults,
  forecast,
  project,
  type Balance,
  type Operation,
  type Position,
} from "./journal";
import { reconcile } from "./reconcile";

const today = "2027-12-20";
const cash: Position = {
  key: "cash",
  name: "Счёт",
  opening: 20_000_000,
  kind: "account",
  type: "Банковский счёт",
  date: today,
  archived: false,
  due: "",
  payment: 0,
  rate: 0,
  term: 0,
};
const loan: Position = {
  ...cash,
  key: "loan",
  kind: "debt",
  name: "Договор",
  type: "Кредит",
  opening: 10_000,
  payment: 2_000,
  due: "2028-01-31",
  term: 3,
};
const installment: Balance = {
  ...loan,
  type: "Рассрочка",
  contract: { scheme: "principal" },
  balance: loan.opening,
  accrued: 0,
};
const payment: Operation = {
  ...defaults,
  kind: "payment",
  id: "p",
  from: cash.key,
  to: loan.key,
  date: "2028-01-15",
  amount: 1_000,
};

it("MATH-12 puts residual kopecks in the last cost-free equal principal installment", () => {
  const payments = (d: Balance, extra = 0, reduce = false) =>
    debtSchedule(d, today, extra, reduce).rows.map((r) => r.payment);
  expect(payments(installment)).toEqual([3333, 3333, 3334]);
  expect(payments({ ...installment, balance: 10001 })).toEqual([
    3333, 3333, 3335,
  ]);
  expect(payments(installment, 2000, true)).toEqual([2666, 2666, 2668]);
  expect(payments(installment, 4000)).toEqual([3333, 2667]);
  expect(payments(installment, 10000)).toEqual([]);
  expect(payments({ ...installment, balance: 60001, term: 600 })).toEqual([
    ...Array(599).fill(100),
    101,
  ]);
});

it("MATH-12 leaves other agreements and quoted fixed payments alone", () => {
  const first = (fields: Partial<Balance>) =>
    debtSchedule({ ...installment, ...fields }, today).rows[0].principal;
  expect(first({ type: "Кредит" })).toBe(3334);
  expect(first({ rate: 1200 })).toBe(3334);
  expect(first({ accrued: 1 })).toBe(3334);
  for (const key of ["insurance", "fees", "fullCost", "initialInterest"]) {
    expect(first({ contract: { scheme: "principal", [key]: 1 } })).toBe(3334);
  }
  expect(first({ contract: { scheme: "fixed" } })).toBe(2000);
  expect(() => first({ missingRate: true })).toThrow();
  expect(() => first({ contract: { scheme: "other" } })).toThrow();
});

it("MATH-13 validates terms and keeps opening interest separate from principal", () => {
  const d = {
    ...installment,
    type: "Кредит",
    contract: { scheme: "fixed" },
    balance: 100000,
    rate: 1200,
    term: 2,
  };
  expect(annuity(1000, 0.12, 2).toFixed(2)).toBe("507.51");
  expect(annuity(1000, 0, 2)).toBe(500);
  // 1% monthly interest crosses the half-kopeck boundary between 49 and 50.
  for (const balance of [49, 50, 51]) {
    const expected = balance < 50 ? 0 : 1;
    expect(debtSchedule({ ...d, balance }, today).interest).toBe(expected);
    expect(forecast([{ ...d, balance }], 0, "rate", "2028-01").cost).toBe(
      expected,
    );
  }
  expect(debtSchedule(d, today, 0, true).rows).toEqual([
    {
      date: "2028-01-31",
      charge: 1000,
      principal: 49751,
      payment: 50751,
      balance: 50249,
    },
    {
      date: "2028-02-29",
      charge: 502,
      principal: 50249,
      payment: 50751,
      balance: 0,
    },
  ]);
  const early = debtSchedule({ ...d, accrued: 750 }, today, 10000, true);
  expect(early.rows[0].charge).toBe(1650);
  expect(early.rows[1].charge).toBe(Math.round(early.rows[0].balance / 100));
  expect(early.total).toBe(100000 + 1650 + early.rows[1].charge);
  expect(debtSchedule({ ...d, accrued: 750 }, today, 100000).rows).toEqual([
    { date: d.due, principal: 0, balance: 0, payment: 750, charge: 750 },
  ]);
  for (const term of [0, -1, 2.5, 601]) {
    expect(() => debtSchedule({ ...installment, term }, today)).toThrow(/срок/);
  }
  expect(() => debtSchedule(d, today, 100001)).toThrow(/превышает/);
  expect(() => debtSchedule({ ...d, payment: 1000 }, today)).toThrow(
    /проценты/,
  );
});

it("MATH-33 compares the same principal over the same period including fees", () => {
  // Principal 1,000 + interest 120 versus principal 1,000 + interest 90 over ten months.
  expect(refinancing(112000, 10, 10900, 0)).toEqual({
    cost: 109000,
    savings: 3000,
  });
  expect(refinancing(112000, 10, 10900, 800)).toEqual({
    cost: 109800,
    savings: 2200,
  });
  for (const invalid of [-1, Number.MAX_SAFE_INTEGER + 1, 1.5]) {
    expect(() => refinancing(invalid, 10, 10900, 800)).toThrow();
  }
  expect(() => refinancing(112000, 2, Number.MAX_SAFE_INTEGER, 0)).toThrow();
});

it("MATH-11 draws credit, spends once, settles the minimum and closes a card without capitalizing its limit", () => {
  const card: Position = {
    ...loan,
    opening: 0,
    type: "Кредитная карта",
    payment: 2000,
    cardTerms: { asOf: "2028-01-01", limit: 50000, graceAmount: 7000 },
    contract: { usedLimit: 7000, spendable: 43000 },
  };
  const j = blank();
  j.items.push({ ...cash, opening: 10000 }, card);
  const snapshot = (date: string) => project(j, date.slice(0, 7), date);
  expect(snapshot(today)).toMatchObject({
    debt: 0,
    liquid: 10000,
    wealth: 10000,
    monthly: 0,
  });
  j.ops.push(
    {
      ...payment,
      kind: "borrow",
      date: "2028-01-01",
      amount: 7000,
      id: "draw",
    },
    {
      ...payment,
      kind: "expense",
      date: "2028-01-01",
      amount: 7000,
      to: "",
      id: "purchase",
    },
  );
  expect(snapshot("2028-01-01")).toMatchObject({
    debt: 7000,
    liquid: 10000,
    wealth: 3000,
    income: 0,
    borrowed: 7000,
    expenses: 7000,
  });
  expect(debtMonth(j, "2028-01-02").remaining).toBe(2000);
  j.ops.push({ ...payment, amount: 2000 });
  expect(debtMonth(j, "2028-01-31").remaining).toBe(0);
  expect(debtMonth(j, "2028-02-01").unknown).toEqual([card.name]);
  j.ops.push({ ...payment, id: "payoff", date: "2028-02-01", amount: 5000 });
  expect(snapshot("2028-02-01")).toMatchObject({
    debt: 0,
    liquid: 3000,
    wealth: 3000,
    expenses: 0,
    principal: 5000,
    monthly: 0,
  });
  expect(snapshot("2028-01-31")).toMatchObject({
    debt: 5000,
    liquid: 8000,
    wealth: 3000,
    expenses: 7000,
    principal: 2000,
  });
});

it("FIN-003 a personal debt keeps partial, early and rescheduled payments separate and replays corrections", () => {
  const j = blank();
  j.items.push(
    { ...cash, opening: 20000 },
    { ...loan, type: "Прочий долг", opening: 0 },
  );
  j.ops.push(
    { ...payment, id: "draw", kind: "borrow", date: today, amount: 10000 },
    {
      ...payment,
      id: "charge",
      kind: "accrue",
      date: "2028-01-01",
      from: loan.key,
      to: "",
      amount: 500,
    },
  );
  const planned = {
    ...payment,
    id: "plan",
    plan: true,
    interest: 500,
    fee: 300,
    fine: 50,
  };
  j.ops.push(planned);
  expect(debtMonth(j, payment.date).dueNow).toBe(1850);
  expect(project(j, "2028-01", payment.date)).toMatchObject({
    debt: 10500,
    expenses: 0,
    liquid: 30000,
  });
  const partial = { ...planned, id: "partial", plan: false, amount: 400 };
  j.ops.push(partial, { ...payment, id: "early", early: true, amount: 100 });
  expect(project(j, "2028-01", payment.date)).toMatchObject({
    debt: 9500,
    principal: 500,
    expenses: 850,
    liquid: 28650,
    wealth: 19150,
  });
  expect(debtMonth(j, payment.date).dueNow).toBe(600);
  planned.date = "2028-01-28";
  expect(debtMonth(j, payment.date)).toMatchObject({
    dueNow: 0,
    remaining: 600,
  });
  expect(reconcile(j, payment.date).closing).toMatchObject({
    debt: 8900,
    liquid: 28050,
    wealth: 19150,
  });
  const final = { ...payment, id: "settle", date: planned.date, amount: 9500 };
  j.ops.push(final);
  expect(project(j, "2028-01", planned.date)).toMatchObject({
    debt: 0,
    liquid: 19150,
    monthly: 0,
  });
  partial.amount += 1;
  expect(() => project(j, "2028-01", planned.date)).toThrow(/превышает/);
  partial.amount -= 1;
  final.void = true;
  expect(debtMonth(j, planned.date).dueNow).toBe(600);
  partial.void = true;
  expect(debtMonth(j, planned.date).dueNow).toBe(1850);
  expect(project(j, "2028-01", planned.date)).toMatchObject({
    debt: 10400,
    expenses: 0,
    liquid: 29900,
  });
});

it("MATH-29 excludes closed and future debts and recomputes active minima at the cutoff", () => {
  const j = blank();
  j.items.push(
    cash,
    loan,
    { ...loan, key: "other", payment: 1000 },
    { ...loan, key: "closed", opening: 0 },
    { ...loan, key: "later", date: "2028-02-01" },
  );
  expect(project(j, "2028-01", "2028-01-01")).toMatchObject({
    monthly: 3000,
    income: 0,
  });
  j.ops.push({
    ...payment,
    id: "earned",
    kind: "income",
    amount: 15000,
    to: "",
  });
  const view = project(j, "2028-01", payment.date);
  expect(view).toMatchObject({ monthly: 3000, income: 15000 });
  expect(view.monthly / view.income).toBe(0.2);
  j.ops.push({ ...payment, amount: loan.opening });
  expect(project(j, "2028-01", payment.date).monthly).toBe(1000);
});

it("MATH-32/33 allocates 40 after minimums and compares identical monthly budgets and horizons", () => {
  const j = blank();
  j.items.push(
    cash,
    { ...loan, key: "high", opening: 50000, payment: 2000, rate: 2000 },
    { ...loan, key: "low", opening: 20000, payment: 1000, rate: 1000 },
  );
  const loans = project(j, "2027-12", today).debts;
  const before = structuredClone(loans);
  const avalanche = forecast(loans, 4000, "rate", "2028-01", 0, "term", 12);
  const snowball = forecast(loans, 4000, "small", "2028-01", 0, "term", 12);
  // Monthly benchmark using the exact rates 1/60 and 1/120 on the opening principal.
  expect(avalanche.schedule.map((s) => s.interest)).toEqual([
    1000, 907, 813, 717, 619, 519, 419, 317, 212, 107, 47,
  ]);
  expect(snowball.schedule.map((s) => s.interest)).toEqual([
    1000, 940, 880, 819, 758, 657, 551, 443, 334, 223, 110,
  ]);
  expect(avalanche.schedule[0].extraPayments).toMatchObject([
    { key: "high", amount: 4000 },
  ]);
  expect(snowball.schedule[0].extraPayments).toMatchObject([
    { key: "low", amount: 4000 },
  ]);
  for (const result of [avalanche, snowball]) {
    expect(result).toMatchObject({
      opening: 70000,
      months: 11,
      finished: true,
    });
    let balance = 70000;
    for (const row of result.schedule) {
      expect(row.paid).toBe(Math.min(7000, balance + row.interest));
      balance += row.interest - row.paid;
      expect(row.debt).toBe(balance);
    }
    expect(balance).toBe(0);
    expect(result.total).toBe(70000 + result.cost);
  }
  expect(snowball.cost - avalanche.cost).toBe(1038);
  expect(debtFree(j, today, 4000)).toMatchObject({
    state: "ready",
    method: "rate",
    alternatives: [
      { method: "rate", cost: 5677 },
      { method: "small", cost: 6715 },
    ],
  });
  expect(loans).toEqual(before);
});

it.each([
  [1, 888488, 888485, 661853],
  [3, 332143, 332146, 1957151],
  [5, 222444, 222487, 3346683],
  [10, 143471, 143457, 7216506],
])(
  "MATH-13 independently amortizes 100,000 at 12%% over %i year(s) and replays every posting",
  (years, fixed, last, charges) => {
    const term = years * 12;
    const opening = 10_000_000;
    const d: Position = {
      ...loan,
      type: "Ипотека",
      opening,
      payment: fixed,
      term,
      rate: 1200,
    };
    // Price a stream of single-kopeck payments rather than using the annuity formula.
    let presentValue = 0;
    for (let m = 1; m <= term; m++) presentValue += 1.01 ** -m;
    expect(Math.round(opening / presentValue)).toBe(fixed);
    expect(annuity(opening, 0.12, term)).toBeCloseTo(opening / presentValue, 6);

    const j = blank();
    j.items.push(cash, d);
    const schedule = debtSchedule(
      project(j, "2027-12", today).debts[0],
      today,
      0,
      true,
    );
    expect(schedule.rows).toHaveLength(term);
    expect(schedule.interest).toBe(charges);
    expect(schedule.total).toBe(opening + charges);
    let balance = opening,
      paid = 0,
      interest = 0;
    for (const [i, row] of schedule.rows.entries()) {
      const date = new Date(Date.UTC(2028, i + 1, 0))
        .toISOString()
        .slice(0, 10);
      const charge = Math.floor((balance + 50) / 100);
      const amount = i + 1 === term ? last : fixed;
      const principal = amount - charge;
      balance -= principal;
      paid += amount;
      interest += charge;
      expect(row).toEqual({
        date,
        principal,
        charge,
        payment: amount,
        balance,
      });
      j.ops.push({
        ...payment,
        id: "paid-" + i,
        date,
        amount: principal,
        interest: charge,
      });
      expect(project(j, date.slice(0, 7), date)).toMatchObject({
        principal,
        expenses: charge,
        debt: balance,
        liquid: cash.opening - paid,
        wealth: cash.opening - opening - interest,
        monthly: balance ? fixed : 0,
      });
    }
    expect(balance).toBe(0);
    expect(interest).toBe(charges);
  },
);

it("MATH-29 renders the debt ratio and a dash when the income denominator is zero", () => {
  const date = payment.date;
  const j = blank();
  j.items.push(
    { ...cash, date },
    { ...loan, date, due: date },
    { ...loan, date, due: date, key: "second", payment: 1000 },
  );
  const summary = () =>
    renderToStaticMarkup(
      createElement(Finance, {
        journal: j,
        section: "Главная",
        hidden: false,
        navigate: () => {},
        save: () => {},
      }),
    )
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date(date + "T12:00:00Z"));
    expect(summary()).toContain("Текущие платежи / доход периода —");
    j.ops.push({
      ...payment,
      id: "earned",
      date,
      kind: "income",
      amount: 15000,
      to: "",
    });
    expect(summary()).toContain("Текущие платежи / доход периода 20%");
  } finally {
    vi.useRealTimers();
  }
});

it("FIN-003 a principal-only payment keeps planned accrued interest on the calendar", () => {
  const j = blank();
  j.items.push(
    { ...cash, opening: 20_000 },
    { ...loan, contract: { initialInterest: 500 } },
  );
  const body = { ...payment, amount: loan.opening };
  j.ops.push({ ...body, id: "plan", plan: true, interest: 500 }, body);
  expect(project(j, "2028-01", payment.date)).toMatchObject({
    debt: 500,
    liquid: 10000,
  });
  expect(debtMonth(j, payment.date)).toMatchObject({
    remaining: 500,
    dueNow: 500,
  });
  expect(reconcile(j, payment.date).closing).toMatchObject({
    debt: 0,
    liquid: 9500,
  });
  j.ops.push({ ...payment, id: "interest", amount: 0, interest: 500 });
  expect(debtMonth(j, payment.date).remaining).toBe(0);
  expect(project(j, "2028-01", payment.date)).toMatchObject({
    debt: 0,
    liquid: 9500,
  });
});

it("FIN-003 principal, interest, fees and penalties each offset only their own planned component", () => {
  const j = blank();
  j.items.push(cash, { ...loan, contract: { initialInterest: 500 } });
  j.ops.push(
    {
      ...payment,
      id: "plan",
      plan: true,
      amount: 5000,
      interest: 500,
      fee: 200,
      fine: 100,
    },
    { ...payment, id: "paid", amount: 3000, interest: 200, fee: 400 },
  );
  expect(debtMonth(j, payment.date).loans).toMatchObject([
    { target: 5800, fact: 3400, remaining: 2400 },
  ]);
  expect(reconcile(j, payment.date).closing).toMatchObject({
    debt: 5000,
    liquid: cash.opening - 6000,
    debts: [{ balance: 5000, accrued: 0 }],
  });
  j.ops.push({
    ...payment,
    id: "plan2",
    plan: true,
    amount: 2000,
    fee: 200,
    date: "2028-01-30",
  });
  expect(debtMonth(j, payment.date).loans).toMatchObject([
    { fact: 3400, remaining: 2400 },
    { fact: 200, remaining: 2000 },
  ]);
});

it("FIN-003 a rescheduled early payment keeps its own partial credits without covering the monthly installment", () => {
  const j = blank();
  j.items.push(cash, { ...loan, contract: { initialInterest: 500 } });
  const scheduled = {
    ...payment,
    id: "plan",
    date: "2028-01-20",
    plan: true,
    amount: 2000,
    interest: 500,
  };
  const early = {
    ...payment,
    id: "extra",
    date: "2028-01-10",
    plan: true,
    early: true,
    amount: 3000,
    fee: 100,
  };
  j.ops.push(
    scheduled,
    early,
    { ...early, id: "posted", plan: false, amount: 1500, fee: 200 },
    { ...payment, id: "interest", amount: 0, interest: 200 },
    { ...early, id: "void", plan: false, void: true },
    { ...scheduled, id: "posted-later", plan: false, interest: 300 },
  );
  expect(debtMonth(j, payment.date)).toMatchObject({
    dueNow: 1500,
    remaining: 3800,
    loans: [
      { fact: 1600, remaining: 1500 },
      { fact: 200, remaining: 2300 },
    ],
  });
  const expected = { debt: 5000, liquid: cash.opening - 5700 };
  expect(reconcile(j, payment.date).closing).toMatchObject(expected);
  early.date = "2028-01-22";
  expect(debtMonth(j, payment.date)).toMatchObject({
    dueNow: 0,
    remaining: 3800,
  });
  expect(debtMonth(j, scheduled.date)).toMatchObject({
    dueNow: 0,
    remaining: 1500,
  });
  expect(debtMonth(j, early.date).dueNow).toBe(1500);
  expect(reconcile(j, early.date).closing).toMatchObject(expected);
  j.ops.push({
    ...payment,
    id: "extra-finish",
    date: early.date,
    early: true,
    amount: 1500,
  });
  expect(debtMonth(j, early.date).remaining).toBe(0);
  expect(project(j, "2028-01", early.date)).toMatchObject(expected);
});

it("FIN-003 a statement minimum without a breakdown accepts principal and interest but excludes fees and early payments", () => {
  const j = blank();
  j.items.push(cash, { ...loan, contract: { initialInterest: 500 } });
  j.ops.push(
    {
      ...payment,
      id: "ordinary",
      amount: 750,
      interest: 250,
      fee: 100,
      fine: 100,
    },
    { ...payment, id: "extra", early: true, amount: 1500 },
  );
  expect(debtMonth(j, loan.due)).toMatchObject({
    dueNow: 1000,
    loans: [{ target: 2000, fact: 1000, remaining: 1000 }],
  });
  expect(reconcile(j, loan.due).closing).toMatchObject({
    debt: 7000,
    liquid: cash.opening - 3700,
  });
});

it("FIN-003 · closing principal does not cancel an explicit fee or post it twice", () => {
  const j = blank();
  j.items.push({ ...cash, opening: 20_000 }, loan);
  const principal = { ...payment, amount: loan.opening };
  j.ops.push({ ...principal, id: "due", plan: true, fee: 300 }, principal);
  expect(project(j, "2028-01", payment.date).debt).toBe(0);
  expect(debtMonth(j, payment.date).remaining).toBe(300);
  expect(reconcile(j, payment.date).closing.liquid).toBe(9700);
  j.ops.push({ ...payment, id: "fee", amount: 0, fee: 300 });
  expect(debtMonth(j, payment.date).remaining).toBe(0);
  expect(reconcile(j, payment.date).closing.liquid).toBe(9700);
});
