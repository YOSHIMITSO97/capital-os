import { project, type Journal } from "./journal";
import { monthAt, today } from "./time";

function lastDate(month: string) {
  return new Date(Date.parse(monthAt(month, 1) + "-01") - 86400000)
    .toISOString().slice(0, 10);
}

export function expenseInsights(j: Journal, month: string, asOf = today()) {
  const prior = monthAt(month, -1);
  const end = lastDate(month);
  const partial = month === asOf.slice(0, 7) && asOf < end;
  const through = partial ? asOf : end;
  const priorEnd = lastDate(prior);
  const matched = prior + through.slice(7);
  const priorThrough = partial && matched < priorEnd ? matched : priorEnd;
  const current = project(j, month, through);
  const previous = project(j, prior, priorThrough);
  // A journal with no spending records in the reference period does not
  // establish a zero baseline. Keep comparison unavailable in that case.
  const comparable = previous.breakdown.size > 0;
  const names = new Set([...current.breakdown.keys(), ...previous.breakdown.keys()]);
  const rows = [...names].map(name => {
    const amount = current.breakdown.get(name) ?? 0;
    const before = comparable ? previous.breakdown.get(name) ?? 0 : null;
    const delta = before === null ? null : amount - before;
    return { name, amount, before, delta };
  }).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, "ru"));
  const peak = rows.reduce((max, r) => Math.max(max, Math.abs(r.amount)), 0);
  return { rows, peak, through, priorThrough, partial, comparable, total: current.expenses };
}
