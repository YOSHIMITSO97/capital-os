import { sum, type Journal } from "./journal";
import { reconcile } from "./reconcile";

export function debtMonth(j: Journal, asOf: string) {
  const { rows, timeline, unknown } = reconcile(j, asOf);
  const loans = rows.filter(r => r.kind === "loan");
  const pending = loans.filter(r => r.remaining > 0);
  const firstGap = timeline.entries.find(d => d.low < 0);
  return {
    loans, pending, unknown,
    remaining: sum(pending.map(r => r.remaining)),
    dueNow: sum(pending.filter(r => r.date <= asOf).map(r => r.remaining)),
    shortfall: Math.max(0, -timeline.minimum),
    firstGap: firstGap?.date,
  };
}
