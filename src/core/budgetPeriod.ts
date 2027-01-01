import { postedExpense, project, type Journal } from "./journal";

function calendarDate(s: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}

function kopecks(value: bigint) {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw RangeError("Превышен лимит суммы");
  return n;
}

/**
 * Posted expenses in a closed interval of journal dates. The caller supplies
 * the period's own limit, if any. Monthly limits are never prorated.
 * Monetary values are signed kopecks, ratios are unrounded fractions.
 */
export function budgetPeriod(
  j: Journal,
  first: string,
  through: string,
  { category = "", limit }: { category?: string; limit?: number } = {},
) {
  if (!calendarDate(first) || !calendarDate(through) || first > through)
    throw RangeError("Проверьте границы периода");
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0))
    throw RangeError("Проверьте лимит периода");

  // Validate balances once, including entries before the requested period.
  const month = through.slice(0, 7);
  const report = project(j, month, through);
  let expenses: number;
  let amount: number;
  if (first === month + "-01") {
    expenses = report.expenses;
    amount = category ? (report.breakdown.get(category) ?? 0) : expenses;
  } else {
    // One scan even for a multi-year range. Accumulate in bigint because
    // valid individual months can exceed the safe range when combined.
    let all = 0n;
    let selected = 0n;
    for (const op of j.ops) {
      if (op.void || op.plan || op.date < first || op.date > through) continue;
      const cost = postedExpense(op);
      all += BigInt(cost);
      if (op.category === category) selected += BigInt(cost);
    }
    expenses = kopecks(all);
    amount = category ? kopecks(selected) : expenses;
  }
  return {
    expenses,
    amount,
    remaining:
      limit === undefined ? null : kopecks(BigInt(limit) - BigInt(amount)),
    execution: limit ? amount / limit : null,
    share: category && expenses ? amount / expenses : null,
  };
}
