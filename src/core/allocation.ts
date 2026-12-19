import { plan } from "./plan";
import { sum, type Journal } from "./journal";
import { today, monthAt } from "./time";

// A scenario only. Protect all later monthly minima before assigning cash.
export function allocate(j: Journal, reserve: number, asOf = today()) {
  if (!Number.isSafeInteger(reserve) || reserve < 0) throw RangeError();
  const p = plan(j, 12, asOf);
  if (p.missing) throw Error("missing payment");
  const balances = [p.base.liquid, ...p.rows.map((r) => r.liquid)];
  const floor = balances.slice();
  for (let i = floor.length - 2; i >= 0; i--)
    floor[i] = Math.min(floor[i], floor[i + 1]);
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
    partial: !p.rows.some((r) => r.income) || !p.rows.some((r) => r.expenses),
  };
}
