import { remainingFlows, factIndex, automaticPayment } from "./events";
import { project, sum, type Journal } from "./journal";
import { reconcile } from "./reconcile";
import { clampedDate, dueInMonth, plusDays, contracted } from "./schedule";
import { monthAt } from "./time";

type Item = {
  key?: string;
  name: string;
  date: string;
  kind: "income" | "expense" | "loan";
  amount: number;
  source: "plan" | "schedule" | "estimate";
};
export function liquidity(
  j: Journal,
  asOf: string,
  review = reconcile(j, asOf),
  horizon = 60,
) {
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 366)
    throw Error("Проверьте горизонт календаря");
  const month = asOf.slice(0, 7);
  const end = plusDays(asOf, horizon - 1);
  const base = project(j, month, asOf);
  const reserve = base.list.find(
    (p) => p.kind === "account" && p.key === j.signature?.reserve,
  );
  const protectedCash = reserve
    ? Math.min(
        reserve.balance,
        reserve.available ?? (reserve.type === "Вклад" ? 0 : reserve.balance),
      )
    : 0;
  const unknown = new Set(review.unknown);
  const events: Item[] = review.rows
    .filter((r) => r.remaining && !(r.overdue && r.kind === "income"))
    .map((r) => ({
      name: r.name,
      key: r.key,
      date: r.overdue ? asOf : r.date,
      amount: r.remaining,
      kind: r.kind,
      source: r.kind === "loan" ? "schedule" : "plan",
    }));
  // Flag plausible matches. Never silently link different movements with an
  // identical value. In particular a received salary can also have a plan.
  const unlinked = review.matches.flatMap(({ o, id, choices }) => {
    if (id) return [];
    const matching = choices.filter(
      (p) =>
        p.category.toLowerCase() === o.category.toLowerCase() &&
        events.some((e) => e.key === p.id && e.kind === o.kind),
    );
    return matching.length ? [{ o, matching }] : [];
  });
  const linked = factIndex(j, asOf);
  const pending = j.ops.filter((o) => o.plan && !o.void);
  const obligations = review.closing.debts.map((d) => ({ ...d }));
  const grace = base.debts.flatMap((d) => {
    const t = d.cardTerms;
    if (
      !t ||
      (!d.balance && !d.accrued) ||
      (t.graceAmount === undefined && !t.graceEnd)
    )
      return [];
    const stale =
      (!!t.graceEnd && t.graceEnd < asOf) ||
      j.ops.some(
        (o) =>
          !o.plan &&
          !o.void &&
          (o.to === d.key || o.from === d.key) &&
          o.date >= t.asOf &&
          o.date <= asOf,
      );
    return [{ ...t, name: d.name, stale }];
  });
  for (let offset = 1; monthAt(month, offset) <= end.slice(0, 7); offset++) {
    const m = monthAt(month, offset);
    for (const o of pending) {
      if (o.kind !== "income" && o.kind !== "expense") continue;
      for (const entry of remainingFlows(
        j,
        dueInMonth(o, m, base.items.get(o.from)?.date),
        asOf,
        linked,
      ))
        events.push({
          date: entry.date,
          name: o.category,
          key: entry.id,
          amount: entry.amount,
          kind: o.kind,
          source: "plan",
        });
    }
    for (const d of obligations) {
      const sources = pending.filter(
        (o) => o.kind === "payment" && o.to === d.key,
      );
      const explicit = sources.flatMap((o) => dueInMonth(o, m));
      if (!d.balance && !d.accrued && !explicit.length) continue;
      const replacement = sources.some(
        (o) => !o.early && contracted(o, m).length > 0,
      );
      if (!replacement && (!d.payment || !d.due) && d.due <= end)
        unknown.add(d.name);
      const schedule = explicit.map((p) => {
        const facts = linked(p);
        const left = (key: "amount" | "interest" | "fee" | "fine") =>
          Math.max(0, p[key] - sum(facts.map((o) => o[key])));
        return {
          date: p.date,
          amount: sum([
            left("amount"),
            left("interest"),
            left("fee"),
            left("fine"),
          ]),
          principal: left("amount"),
          interest: left("interest"),
        };
      });
      // Only a bank statement can set a card minimum. Do not copy it to a new billing period.
      if (!replacement && d.due && d.payment && m >= d.due.slice(0, 7)) {
        const date = clampedDate(m, Number(d.due.slice(-2)));
        if (d.type === "Кредитная карта" && !d.due.startsWith(m))
          unknown.add(d.name);
        else {
          const implicit = automaticPayment(j, d, m);
          const paid = implicit
            ? sum(linked(implicit).map((o) => sum([o.amount, o.interest])))
            : 0;
          schedule.push({
            date,
            amount: Math.max(0, d.payment - paid),
            principal: -1,
            interest: 0,
          });
        }
      }
      if (!replacement && !d.due && !explicit.length) continue;
      for (const payment of schedule.sort((a, b) =>
        a.date.localeCompare(b.date),
      )) {
        if (payment.date > end) continue;
        const estimate = payment.principal < 0;
        let amount = payment.amount;
        if (estimate) {
          if (d.missingRate && d.type !== "Кредитная карта")
            unknown.add(d.name);
          const interest = Number(
            (BigInt(d.balance) * BigInt(d.rate) + 60000n) / 120000n,
          );
          d.accrued = sum([d.accrued, interest]);
          if (!d.missingRate && d.type !== "Кредитная карта")
            amount = Math.min(amount, sum([d.balance, d.accrued]));
          const charges = Math.min(d.accrued, amount);
          d.accrued -= charges;
          // With unknown APR, do not infer a debt has been paid off.
          if (!d.missingRate)
            d.balance = Math.max(0, d.balance - amount + charges);
        } else {
          if (payment.principal > d.balance) unknown.add(d.name);
          d.balance = Math.max(0, d.balance - payment.principal);
          d.accrued = Math.max(0, d.accrued - payment.interest);
        }
        if (amount)
          events.push({
            date: payment.date,
            key: d.key,
            name: d.name,
            amount,
            kind: "loan",
            source: estimate ? "estimate" : "schedule",
          });
      }
    }
  }
  const visible = events
    .filter((e) => e.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date));
  const next = visible.find((e) => e.kind !== "income");
  const income = visible.find((e) => e.kind === "income");
  const untilIncome = sum(
    visible
      .filter((e) => e.kind !== "income" && (!income || e.date <= income.date))
      .map((e) => e.amount),
  );
  let cash = base.liquid;
  const days = Array.from({ length: horizon }, (_, index) => {
    const date = plusDays(asOf, index);
    const entries = visible.filter((e) => e.date === date);
    const out = sum(
      entries.filter((e) => e.kind !== "income").map((e) => e.amount),
    );
    const received = sum(
      entries.filter((e) => e.kind === "income").map((e) => e.amount),
    );
    const low = sum([cash, -out]);
    cash = sum([low, received]);
    return {
      date,
      entries,
      out,
      received,
      low,
      closing: cash,
      available: sum([low, -protectedCash]),
    };
  });
  const minimum = Math.min(...days.map((d) => d.low));
  const deficit = Math.max(0, -minimum);
  // Incoming cash can cover a negative intraday balance by close.
  // Keep the conservative warning and report the two measures separately.
  const minimumClosing = Math.min(...days.map((d) => d.closing));
  const pendingOut = sum(days.map((d) => d.out));
  // Include linked bills and actual debt payments (also on debts fully
  // cleared this month). Both already reduced the current liquid balance.
  const paidOut = sum([
    ...review.rows
      .filter((r) => r.kind === "expense" && r.date <= end)
      .map((r) => r.fact),
    ...j.ops
      .filter(
        (o) =>
          !o.void &&
          !o.plan &&
          o.kind === "payment" &&
          o.date.startsWith(month) &&
          o.date <= asOf,
      )
      .map((o) => sum([o.amount, o.interest, o.fee, o.fine])),
  ]);
  return {
    days,
    minimumClosing,
    closingDeficit: Math.max(0, -minimumClosing),
    closingGap: days.find((d) => d.closing < 0)?.date,
    closing: cash,
    paidOut,
    pendingOut,
    obligations: sum([paidOut, pendingOut]),
    availableAfterObligations: sum([base.liquid, -pendingOut]),
    minimum,
    deficit,
    gap: days.find((d) => d.low < 0)?.date,
    breach: days.find((d) => d.available < 0)?.date,
    end,
    untilIncome,
    next,
    income,
    protectedCash,
    free: Math.max(0, minimum - protectedCash),
    unknown: [...unknown],
    unlinked,
    grace,
    first: base.liquid,
    delayed: review.rows.some((r) => r.kind === "income" && r.overdue),
  };
}
