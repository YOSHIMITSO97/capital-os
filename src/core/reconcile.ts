import { contracted, dueInMonth } from "./schedule";
import { flow, linked, factIndex, automaticPayment } from "./events";
import { calendar, type CashEvent } from "./calendar";
import { project, sum, type Journal } from "./journal";
import { monthAt } from "./time";

export function reconcile(j: Journal, asOf: string) {
  const month = asOf.slice(0, 7);
  const last = new Date(Date.parse(monthAt(month, 1) + "-01") - 86400000)
    .toISOString()
    .slice(0, 10);
  const base = project(j, month, asOf);
  const active = j.ops.filter((o) => !o.void);
  const plans = active
    .filter((o) => o.plan && flow(o))
    .flatMap((o) => dueInMonth(o, month, base.items.get(o.from)?.date));
  const actual = active.filter(
    (o) => !o.plan && o.date.startsWith(month) && o.date <= asOf,
  );
  const matchedFacts = factIndex(j, asOf);
  const paid = new Map(
    plans.map((p) => [p.reference, sum(matchedFacts(p).map((o) => o.amount))]),
  );
  const matches = actual.filter(flow).flatMap((o) => {
    const choices = plans.filter((p) => p.kind === o.kind && p.from === o.from);
    const id = choices.find((p) => linked(o, p))?.id;
    // A cross-month match belongs to its original contract even when there
    // is a similar event on the cash date.
    if (!choices.length || (!id && o.planId?.match(/~\d{4}-\d{2}-\d{2}$/)))
      return [];
    return [{ o, choices, id }];
  });
  const events: CashEvent[] = [];
  function row(
    name: string,
    kind: CashEvent["kind"],
    source: string,
    target: number,
    fact: number,
    key?: string,
  ) {
    const date = [month + source.slice(7), last].sort()[0];
    const remaining = Math.max(0, target - fact);
    const overdue = remaining > 0 && date < asOf;
    if (remaining && !(overdue && kind === "income"))
      events.push({ date: overdue ? asOf : date, kind, amount: remaining });
    return { name, kind, date, target, fact, remaining, overdue, key };
  }
  const rows = plans.map((p) =>
    row(
      p.category,
      p.kind === "income" ? "income" : "expense",
      p.date,
      p.amount,
      paid.get(p.reference) ?? 0,
      p.id,
    ),
  );
  const unknown: string[] = [];
  const debts = base.debts.map((d) => ({ ...d }));
  for (const d of debts) {
    const outstanding = sum([d.balance, d.accrued]);
    const payments = active.filter(
      (o) => o.kind === "payment" && o.to === d.key,
    );
    const explicit = payments
      .filter((o) => o.plan)
      .flatMap((o) => dueInMonth(o, month))
      .sort((a, b) => a.date.localeCompare(b.date));
    // A final principal payment need not include the separately scheduled
    // charges. Only keep the explicit plan in that case, never infer a minimum.
    if (!outstanding && !explicit.length) continue;
    const scheduled = payments.some(
      (o) => o.plan && !o.early && contracted(o, month).length,
    );
    const implicit = !scheduled && automaticPayment(j, d, month);
    const staleMinimum =
      d.type === "Кредитная карта" && d.due.slice(0, 7) < month;
    if (
      outstanding &&
      !scheduled &&
      (!d.payment || !d.due || staleMinimum) &&
      d.due <= last
    )
      unknown.push(d.name);
    for (const early of [false, true]) {
      const posted = payments.filter(
        (o) =>
          !o.plan &&
          !o.planId &&
          o.date.startsWith(month) &&
          o.date <= asOf &&
          o.early === early,
      );
      const credits = {
        amount: sum(posted.map((o) => o.amount)),
        interest: sum(posted.map((o) => o.interest)),
        fee: sum(posted.map((o) => o.fee)),
        fine: sum(posted.map((o) => o.fine)),
      };
      if (
        outstanding &&
        !scheduled &&
        !early &&
        !staleMinimum &&
        d.payment &&
        d.due &&
        d.due <= last
      ) {
        const credit = sum([
          credits.amount,
          credits.interest,
          ...(implicit
            ? matchedFacts(implicit).map((o) => sum([o.amount, o.interest]))
            : []),
        ]);
        const remaining = Math.max(0, d.payment - credit);
        const interest = Math.min(d.accrued, remaining);
        d.accrued -= interest;
        d.balance -= Math.min(d.balance, remaining - interest);
        rows.push(
          row(
            d.name,
            "loan",
            d.due,
            Math.min(d.payment, sum([outstanding, credit])),
            credit,
            d.key,
          ),
        );
      }
      for (const p of explicit.filter((o) => o.early === early)) {
        // Consume each component once in date order. A posted principal
        // payment cannot settle a charge, even if it cleared the principal.
        const matched = matchedFacts(p);
        const take = (key: keyof typeof credits) => {
          const linked = Math.min(p[key], sum(matched.map((o) => o[key])));
          const value = Math.min(p[key] - linked, credits[key]);
          credits[key] -= value;
          return linked + value;
        };
        const paidPrincipal = take("amount");
        const paidInterest = take("interest");
        const applied = sum([
          paidPrincipal,
          paidInterest,
          take("fee"),
          take("fine"),
        ]);
        const principal = Math.min(p.amount - paidPrincipal, d.balance);
        d.accrued = Math.max(0, d.accrued - (p.interest - paidInterest));
        d.balance -= principal;
        const capped = sum([
          paidPrincipal,
          principal,
          p.interest,
          p.fee,
          p.fine,
        ]);

        rows.push(
          row(
            d.name + (early ? " · досрочно" : ""),
            "loan",
            p.date,
            capped,
            applied,
            d.key,
          ),
        );
      }
    }
  }
  const timeline = calendar(month, base.liquid, events);
  const debt = sum(debts.map((d) => sum([d.balance, d.accrued])));
  const closing = {
    debts,
    debt,
    liquid: timeline.closing,
    wealth: sum([
      base.wealth,
      timeline.closing,
      -base.liquid,
      base.debt,
      -debt,
    ]),
  };
  return {
    closing,
    base,
    matches,
    rows: rows.sort((a, b) => a.date.localeCompare(b.date)),
    unknown,
    timeline,
  };
}
