import { forecast, type Journal } from "./journal";
import { plan } from "./plan";
import { calendar, type CashEvent } from "./calendar";

// Carry remaining payments for this month before simulating full months.
export function debtFree(j: Journal, asOf: string, extra: number) {
  const p = plan(j, 12, asOf, true);
  if (p.missing || p.current?.unknown.length) return { state: "missing" } as const;
  const currentGap = p.current?.timeline.entries.find(d => d.low < 0)?.date;
  if (!p.debts.some(d => d.balance || d.accrued))
    return { state: "clear", gap: currentGap } as const;

  const original = forecast(p.debts, 0, "rate", p.first, 0, "original");
  const candidates = (["rate", "small"] as const).map(method => ({
    method,
    result: forecast(p.debts, extra, method, p.first),
  })).filter(c => c.result.finished);
  candidates.sort((a,b) => a.result.cost - b.result.cost ||
    a.result.lastDate.localeCompare(b.result.lastDate));
  if (!candidates.length) return { state: "unfinished" } as const;
  const { method, result } = candidates[0];
  const firstExtra = result.schedule.find(s => s.extraPayments.length > 0);

  // Replace only loan events. A month-end surplus can conceal a mid-month gap.
  let cash = p.opening.liquid;
  let gap = currentGap;
  for (const row of p.rows) {
    const payments = result.schedule.find(s => s.month === row.m)?.payments ?? [];
    const events: CashEvent[] = row.events.filter(e => e.kind !== "loan");
    for (const payment of payments) events.push({...payment, kind:"loan"});
    const dayPlan = calendar(row.m, cash, events);
    gap ??= dayPlan.entries.find(d => d.low < 0)?.date;
    cash = dayPlan.closing;
  }
  return {
    state: "ready", method, result, firstExtra, gap,
    noFlows: p.empty,
    savings: original.finished ? original.cost - result.cost : undefined,
    monthsSaved: original.finished ? original.months - result.months : undefined,
  } as const;
}
