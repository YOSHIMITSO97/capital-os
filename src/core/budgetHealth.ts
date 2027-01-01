import type { plan } from "./plan";

// Work from the reconciled calendar so already-paid bills, delayed income
// and principal are counted exactly as they are in the base forecast.
export function budgetHealth(p: ReturnType<typeof plan>) {
  const days = [
    ...(p.current?.timeline.entries ?? []),
    ...p.rows.flatMap(r => r.timeline.entries),
  ];
  let income = 0n, expenses = 0n, loans = 0n;
  let minimum = p.current ? p.base.liquid : p.opening.liquid;
  let firstGap: string | undefined;
  let worstDay: string | undefined;
  for (const d of days) {
    income += BigInt(d.income);
    expenses += BigInt(d.expense);
    loans += BigInt(d.loan);
    if (d.low < 0) firstGap ??= d.date;
    if (d.low < minimum) {
      minimum = d.low;
      worstDay = d.date;
    }
  }
  const outflow = expenses + loans;
  const incompleteDebt =
    p.estimatedCards || p.futurePayment || p.undated || p.missing || !!p.current?.unknown.length;
  // Floor rather than round up a ratio that is just under 100%.
  const coverage = !outflow || incompleteDebt ? null :
    income >= outflow ? 100 : Number(income * 100n / outflow);
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const exact = (n: bigint) => n > max ? null : Number(n);
  return {
    coverage, incompleteDebt, firstGap, worstDay, minimum,
    income: exact(income), outflow: exact(outflow),
    noIncome: !income, noExpenses: !expenses,
    noFutureIncome: !p.rows.some(r => r.income),
    noFutureExpenses: !p.rows.some(r => r.expenses),
    delayed: !!p.current?.rows.some(r => r.kind === "income" && r.overdue),
  };
}
