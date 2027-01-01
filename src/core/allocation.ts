import { stress } from "./stress";
import { plan } from "./plan";
import { sum, type Journal } from "./journal";
import { today, monthAt } from "./time";

// A scenario only. Protect all later monthly minima before assigning cash.
type Strategy = "deadline" | "small" | readonly string[];
export function allocate(
  j: Journal,
  reserve: number,
  asOf = today(),
  strategy: Strategy = "deadline",
) {
  return distribute(j, reserve, asOf, strategy, plan(j, 12, asOf, true));
}
function distribute(
  j: Journal,
  reserve: number,
  asOf: string,
  strategy: Strategy,
  p: ReturnType<typeof plan>,
) {
  if (!Number.isSafeInteger(reserve) || reserve < 0) throw RangeError();

  if (p.futurePayment) throw Error("manual payments");
  if (p.missing) throw Error("missing payment");
  const balances = [p.base.liquid, ...p.rows.map((r) => r.liquid)];
  const floor = balances.slice();
  floor[0] = p.current!.timeline.minimum;
  for (let i = floor.length - 2; i >= 0; i--)
    floor[i] = Math.min(floor[i], floor[i + 1], p.rows[i].timeline.minimum);
  const budget = floor.map((n) => Math.max(0, sum([n, -reserve])));
  const order = j.goals
    .slice()
    .sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  const sources = new Map(
    p.base.list.map((x) => {
      const cash =
        x.kind === "account"
          ? Math.min(
              x.balance,
              x.available ?? (x.type === "Вклад" ? 0 : x.balance),
            )
          : 0;
      return [x.key, { cash, locked: Math.max(0, x.balance - cash) }];
    }),
  );
  let assigned = 0;
  // Preserve existing allocations before making any new ones.
  const goals = order.map((g) => {
    const src = sources.get(g.linked);
    const locked = Math.min(g.target, src?.locked ?? 0);
    if (src) src.locked -= locked;
    const claimed = Math.min(
      g.target - locked,
      g.linked ? Math.max(0, src?.cash ?? 0) : g.saved,
    );
    const cash = Math.min(claimed, budget[0] - assigned);
    if (src) src.cash -= cash;
    assigned += cash;
    return {
      id: g.id,
      name: g.name,
      due: g.due,
      existing: cash + locked,
      locked,
      additional: 0,
      remaining: g.target - cash - locked,
      expired: g.due < asOf,
      beyond: g.due.slice(0, 7) > p.rows[11].m,
    };
  });
  if (strategy === "small") goals.sort((a, b) => a.remaining - b.remaining);
  else if (strategy !== "deadline") {
    const rank = new Map(strategy.map((id, i) => [id, i]));
    if (
      rank.size !== strategy.length ||
      rank.size !== goals.length ||
      goals.some((g) => !rank.has(g.id))
    )
      throw RangeError();
    goals.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  }
  const periods = budget.map((cap, i) => {
    const month = i ? p.rows[i - 1].m : asOf.slice(0, 7);
    const last = new Date(Date.parse(monthAt(month, 1) + "-01") - 86400000)
      .toISOString()
      .slice(0, 10);
    const date = i ? last : asOf;
    const before = assigned;
    for (const g of goals) {
      if (g.due < date || !g.remaining) continue;
      const take = Math.min(g.remaining, cap - assigned);
      g.additional += take;
      g.remaining -= take;
      assigned += take;
      if (assigned === cap) break;
    }
    return {
      date,
      allocated: assigned - before,
      free: balances[i] - assigned,
      assigned,
    };
  });
  return {
    goals,
    periods,
    reserveGap: Math.max(0, sum([reserve, -floor[0]])),
    unassigned: budget[12] - assigned,
    estimatedCards: p.estimatedCards,
    partial: p.estimatedCards || !p.rows.some((r) => r.income) || !p.rows.some((r) => r.expenses),
  };
}

export function compareAllocation(
  j: Journal,
  reserve: number,
  asOf: string,
  manual: string[],
  loss: boolean,
) {
  const base = plan(j, 12, asOf, true);
  const shocked = loss ? stress(base, 100, 0, 0).periods : null;
  const p = shocked
    ? {
        ...base,
        current: { ...base.current!, timeline: shocked[0] },
        rows: base.rows.map((r, i) => ({
          ...r,
          liquid: shocked[i + 1].closing,
          timeline: shocked[i + 1],
        })),
      }
    : base;
  return (["deadline", "small", manual] as const).map((s) =>
    distribute(j, reserve, asOf, s, p),
  );
}

// Before earmarking any goal funds, all liquid money can cover payments.
export function runway(j: Journal, months: number, asOf = today()) {
  if (!Number.isInteger(months) || months < 1 || months > 12)
    throw RangeError();
  const p = plan(j, 12, asOf, true);
  if (p.futurePayment) throw Error("manual payments");
  if (p.missing) throw Error("missing payment");
  const [current, ...future] = stress(p, 100, 0, 0).periods;
  const rows = future.map((r) => ({
    month: r.m,
    cost: sum([p.base.liquid, -r.closing]),
    left: r.closing,
  }));
  const selected = future.slice(0, months);
  const uncoveredMonths = selected.filter(t => !t.entries.some(d => d.expense > 0)).map(t => t.m);
  const firstShortfall = [current, ...selected].flatMap(t => t.entries).find(d => d.low < 0);
  const gap = rows.findIndex((r) => r.left < 0);
  return {
    rows,
    estimatedCards: p.estimatedCards,
    unknown: [...new Set([...(p.current?.unknown ?? []), ...p.opening.debts.filter(d=>!d.due && (d.balance || d.accrued)).map(d=>d.name)])],
    available: p.base.liquid,
    remainder: sum([p.base.liquid, -current.closing]),
    breakdown: [current, ...future].map(t => ({
      m: t.m,
      expenses: sum(t.entries.map(d => d.expense)),
      loans: sum(t.entries.map(d => d.loan)),
    })),
    required: rows[months - 1].cost,
    missing: Math.max(0, -rows[months - 1].left),
    covered: gap < 0 ? 12 : gap,
    firstGap: current.minimum < 0 ? current.m : rows[gap]?.month,
    uncoveredMonths,
    firstShortfall,
    selectedCoverage: uncoveredMonths.length ? null : Math.min(months, gap < 0 ? 12 : gap),
    noExpenses: uncoveredMonths.length === months,
  };
}
