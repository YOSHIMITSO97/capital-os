import type { plan } from "./plan";
import { calendar, type CashEvent } from "./calendar";
import { sum } from "./journal";

// Integer percentages, rounded once per day and category to the nearest kopeck.
export function stress(
  p: ReturnType<typeof plan>,
  loss: number,
  growth: number,
  once: number,
) {
  if (
    !p.current ||
    ![loss, growth, once].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    loss > 100 ||
    growth > 1000
  )
    throw RangeError();
  const scale = (value: number, factor: number) =>
    Number((BigInt(value) * BigInt(factor) + 50n) / 100n);
  let cash = p.base.liquid;
  const periods = [p.current.timeline, ...p.rows.map((r) => r.timeline)].map(
    (t, i) => {
      const m = i ? p.rows[i - 1].m : p.asOf.slice(0, 7);
      const events: CashEvent[] = [];
      if (!i) events.push({ date: p.asOf, kind: "expense", amount: once });
      for (const d of t.entries)
        events.push(
          { date: d.date, kind: "income", amount: scale(d.income, 100 - loss) },
          {
            date: d.date,
            kind: "expense",
            amount: scale(d.expense, 100 + growth),
          },
          { date: d.date, kind: "loan", amount: d.loan },
        );
      const timeline = calendar(m, cash, events);
      cash = timeline.closing;
      return { m, ...timeline };
    },
  );
  const days = periods.flatMap((t) => t.entries);
  const minimum = Math.min(...periods.map((t) => t.minimum));
  return {
    periods,
    minimum,
    shortfall: Math.max(0, -minimum),
    cash,
    exhausted: p.base.liquid <= 0 ? p.asOf : days.find((d) => d.low <= 0)?.date,
    gap: days.find((d) => d.low < 0)?.date,
  };
}
