import { forecast, project, sum, type Journal } from "./journal";
import { today, monthAt } from "./time";
export function plan(j: Journal, horizon: number, asOf = today()) {
  const month = asOf.slice(0, 7),
    first = monthAt(month, 1);
  const base = project(j, month, asOf);
  const debts = base.debts.map((d) => ({
    ...d,
    due: d.due.slice(0, 7) > month ? d.due : first + "-01",
  }));
  const schedule = forecast(
    debts,
    0,
    "rate",
    first,
    0,
    "original",
    horizon,
  ).schedule;
  const ops = j.ops.filter(
    (o) => o.plan && !o.void && (o.kind === "income" || o.kind === "expense"),
  );
  let wealth = base.wealth,
    liquid = base.liquid,
    debt = base.debt;
  const rows = Array.from({ length: horizon }, (_, index) => {
    const m = monthAt(month, index + 1);
    const due = ops.filter((o) =>
      o.regular ? o.date.slice(0, 7) <= m : o.date.startsWith(m),
    );
    const total = (kind: string) =>
      sum(due.filter((o) => o.kind === kind).map((o) => o.amount));
    const income = total("income"),
      expenses = total("expense");
    const loan = schedule.find((s) => s.month === m);
    const paid = loan?.paid ?? 0,
      interest = loan?.interest ?? 0;
    debt = loan?.debt ?? debt;
    const flow = sum([income, -expenses, -paid]);
    liquid = sum([liquid, flow]);
    wealth = sum([wealth, income, -expenses, -interest]);
    return { m, income, expenses, paid, interest, flow, liquid, wealth, debt };
  });
  return {
    base,
    debts,
    first,
    rows,
    empty: !rows.some((r) => r.income || r.expenses),
    missing: debts.some((d) => (d.balance || d.accrued) && !d.payment),
  };
}
export function scenario(
  rows: ReturnType<typeof plan>["rows"],
  income: number,
  expenses: number,
) {
  let offset = 0;
  return rows.map((r) => {
    offset = sum([offset, income, -expenses]);
    return {
      ...r,
      income: sum([r.income, income]),
      expenses: sum([r.expenses, expenses]),
      flow: sum([r.flow, income, -expenses]),
      wealth: sum([r.wealth, offset]),
      liquid: sum([r.liquid, offset]),
      offset,
    };
  });
}

// Reuse planned cash flows and replace only debt cash payments and interest.
export function debtImpact(
  baseline: ReturnType<typeof plan>,
  schedule: ReturnType<typeof forecast>["schedule"],
) {
  let liquid = baseline.base.liquid,
    wealth = baseline.base.wealth;
  const months = baseline.rows.map((r) => {
    const loan = schedule.find((s) => s.month === r.m);
    const paid = loan?.paid ?? 0;
    liquid = sum([liquid, r.income, -r.expenses, -paid]);
    wealth = sum([wealth, r.income, -r.expenses, -(loan?.interest ?? 0)]);
    return {
      month: r.m,
      liquid,
      wealth,
      freed: sum([r.paid, -paid]),
      gain: sum([wealth, -r.wealth]),
    };
  });
  return {
    end: months[months.length - 1],
    gap: months.find((r) => r.liquid < 0),
    months,
  };
}
