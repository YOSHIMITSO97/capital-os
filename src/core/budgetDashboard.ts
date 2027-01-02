import { periodEvents } from "./events";
import {
  postedExpense,
  sum,
  type Journal,
  type Limit,
  type Operation,
} from "./journal";
import { percentOf } from "./finance";
import { clampedDate, plusDays } from "./schedule";
import { monthAt } from "./time";

export const budgetViews = ["День", "Неделя", "Месяц", "Год"] as const;
export type BudgetView = (typeof budgetViews)[number];

const monthOf = (date: string) => date.slice(0, 7);
const yearOf = (date: string) => date.slice(0, 4);
const dayOf = (date: string) => Number(date.slice(-2));
const valid = (amount: number) => {
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw RangeError("Проверьте сумму лимита");
  return amount;
};

// Annual amounts are stored once, as twelve ordinary monthly limits. Editing
// one returns the category to monthly mode without losing its other months.
export function putMonthLimit(
  limits: Limit[],
  month: string,
  category: string,
  amount: number,
  carry?: boolean,
) {
  const prior = limits.find(
    (l) => l.category === category && l.month === month,
  );
  const rest = limits
    .filter((l) => l !== prior)
    .map((l) => {
      if (
        !l.annual ||
        l.category !== category ||
        yearOf(l.month) !== yearOf(month)
      )
        return l;
      const { annual, ...entry } = l;
      return entry;
    });
  return [
    ...rest,
    {
      category,
      month,
      amount: valid(amount),
      ...((carry ?? prior?.carry) && { carry: true }),
    },
  ];
}

export function putAnnualLimit(
  limits: Limit[],
  year: string,
  category: string,
  amount: number,
  carry = false,
) {
  const retained = limits.filter(
    (l) => l.category !== category || yearOf(l.month) !== year,
  );
  const total = BigInt(valid(amount));
  for (let n = 0; n < 12; n++) {
    retained.push({
      category,
      month: monthAt(year + "-01", n),
      amount: Number(total / 12n) + (BigInt(n) < total % 12n ? 1 : 0),
      annual: true,
      carry,
    });
  }
  return retained;
}

export function budgetBounds(day: string, view: BudgetView) {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    plusDays(day, 0) !== day
  )
    throw Error("Выберите дату");
  if (view === "День") return { first: day, last: day };
  if (view === "Неделя") {
    const first = plusDays(day, -((new Date(day).getUTCDay() + 6) % 7));
    return { first, last: plusDays(first, 6) };
  }
  if (view === "Год")
    return { first: yearOf(day) + "-01-01", last: yearOf(day) + "-12-31" };
  return { first: monthOf(day) + "-01", last: clampedDate(monthOf(day), 31) };
}

type Totals = ReturnType<typeof totals>;
const totals = () => ({
  income: 0,
  expense: 0,
  principal: 0,
  plannedIncome: 0,
  plannedExpense: 0,
  plannedPrincipal: 0,
  plannedUndivided: 0,
});
function add(t: Totals, op: Operation, plan: boolean) {
  if (op.kind === "income") {
    const key = plan ? "plannedIncome" : "income";
    t[key] = sum([t[key], op.amount]);
  }
  if (op.kind === "payment") {
    // A contractual minimum does not specify the principal / interest split.
    const key = !plan
      ? "principal"
      : op.from
        ? "plannedPrincipal"
        : "plannedUndivided";
    t[key] = sum([t[key], op.amount]);
  }
  const key = plan ? "plannedExpense" : "expense";
  t[key] = sum([t[key], postedExpense(plan ? { ...op, plan: false } : op)]);
}

type Detail = Totals & { limit: number | null; carried: number };
function detail(): Detail {
  return { ...totals(), limit: null, carried: 0 };
}
function get<T>(map: Map<string, T>, key: string, init: () => T) {
  if (!map.has(key)) map.set(key, init());
  return map.get(key)!;
}

// Allocate daily guidance by *cumulative* fractions, never by multiplying
// rounded daily amounts. Both sides of a month boundary retain their pennies.
function prorate(amount: number, from: number, to: number, days: number) {
  const through = (n: number) => (BigInt(amount) * BigInt(n)) / BigInt(days);
  return Number(through(to) - through(from - 1));
}

export function budgetOverview(
  j: Journal,
  day: string,
  view: BudgetView,
  asOf: string,
) {
  const { first, last } = budgetBounds(day, view);
  const months = new Map<string, Totals>();
  for (let m = monthOf(first); m <= monthOf(last); m = monthAt(m, 1)) {
    months.set(m, totals());
    if (m === monthOf(last)) break;
  }
  const details = new Map<string, Detail>();
  const all = get(details, "", detail);
  const history = new Map<string, Map<string, number>>();
  const entries = j.limits
    .filter((l) => l.month <= monthOf(last))
    .sort((a, b) => a.month.localeCompare(b.month));
  const historyStart = entries.some((l) => l.carry)
    ? entries[0].month
    : monthOf(first);
  function accumulate(op: Operation, date: string, plan: boolean) {
    if (date < first || date > last) return;
    add(all, op, plan);
    add(months.get(monthOf(date))!, op, plan);
    if (op.category) add(get(details, op.category, detail), op, plan);
  }
  for (const op of j.ops) {
    if (
      op.void ||
      op.plan ||
      op.date > last ||
      !["income", "expense", "payment", "refund"].includes(op.kind)
    )
      continue;
    if (monthOf(op.date) >= historyStart && monthOf(op.date) < monthOf(last)) {
      const cost = postedExpense(op);
      if (cost) {
        const bucket = get(
          history,
          monthOf(op.date),
          () => new Map<string, number>(),
        );
        for (const k of ["", op.category])
          bucket.set(k, sum([bucket.get(k) ?? 0, cost]));
      }
    }
    accumulate(op, op.date, false);
  }
  for (const month of months.keys()) {
    for (const op of periodEvents(j, month)) {
      // The service assigns the accrual month. Only use the contractual
      // day within it, including payroll actually paid the following month.
      const date = clampedDate(month, dayOf(op.contractDate || op.date));
      accumulate(op, date, true);
    }
  }

  const previous = new Map<string, { month: string; remaining: number }>();
  for (const l of entries) {
    const prev = previous.get(l.category);
    const carried =
      l.carry && prev && prev.month === monthAt(l.month, -1)
        ? prev.remaining
        : 0;
    const effective = sum([l.amount, carried]);
    const spent = history.get(l.month)?.get(l.category) ?? 0;
    previous.set(l.category, {
      month: l.month,
      remaining: Math.max(0, sum([effective, -spent])),
    });
    if (l.month < monthOf(first)) continue;
    const target = get(details, l.category, detail);
    const days = dayOf(clampedDate(l.month, 31));
    const from = l.month === monthOf(first) ? dayOf(first) : 1;
    const to = l.month === monthOf(last) ? dayOf(last) : days;
    // Carry is a transfer of an existing allowance, not new annual funding.
    const extra = view !== "Год" || l.month === monthOf(first) ? carried : 0;
    if (extra)
      target.carried = sum([target.carried, prorate(extra, from, to, days)]);
    target.limit = sum([
      target.limit ?? 0,
      prorate(sum([l.amount, extra]), from, to, days),
    ]);
  }
  const daysLeft =
    asOf > last
      ? 0
      : 1 +
        Math.round(
          (Date.parse(last) - Date.parse(asOf < first ? first : asOf)) /
            86400000,
        );
  const rows = [...details].map(([category, r]) => {
    const left = r.limit === null ? null : sum([r.limit, -r.expense]);
    return {
      ...r,
      category,
      left,
      daysLeft,
      execution: r.limit === null ? null : percentOf(r.expense, r.limit),
      daily:
        !daysLeft || left === null
          ? null
          : Math.floor(Math.max(0, left) / daysLeft),
      free: sum([r.income, -r.expense, -r.principal]),
      planFree: sum([
        r.plannedIncome,
        -r.plannedExpense,
        -r.plannedPrincipal,
        -r.plannedUndivided,
      ]),
      difference: sum([r.income, -r.expense]),
      planDifference: sum([r.plannedIncome, -r.plannedExpense]),
      ratio: percentOf(r.expense, r.income),
    };
  });
  return {
    first,
    last,
    months: [...months].map(([month, values]) => ({ month, ...values })),
    summary: rows[0],
    categories: rows.slice(1),
  };
}
