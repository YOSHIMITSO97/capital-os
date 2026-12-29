import { dueInMonth } from "./schedule";
import { calendar, type CashEvent } from "./calendar";
import { project, sum, type Journal, type Operation } from "./journal";
import { monthAt } from "./time";

export function reconcile(j: Journal, asOf: string) {
  const month = asOf.slice(0, 7);
  const last = new Date(Date.parse(monthAt(month, 1) + "-01") - 86400000)
    .toISOString()
    .slice(0, 10);
  const base = project(j, month, asOf);
  const active = j.ops.filter((o) => !o.void);
  const flow = (o: Operation) => o.kind === "income" || o.kind === "expense";
  const plans = active.filter(o=>o.plan&&flow(o)).flatMap(o=>dueInMonth(o,month,base.items.get(o.from)?.date));
  const actual = active.filter(
    (o) => !o.plan && o.date.startsWith(month) && o.date <= asOf,
  );
  const paid = new Map<string, number>();
  const matches = actual
    .filter(flow)
    .map((o) => {
      const choices = plans.filter(
        (p) => p.kind === o.kind && p.from === o.from,
      );
      const id = choices.find((p) => p.id === o.planId)?.id;
      if (id) paid.set(id, sum([paid.get(id) ?? 0, o.amount]));
      return { o, choices, id };
    })
    .filter((m) => m.choices.length);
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
      paid.get(p.id) ?? 0,
      p.id,
    ),
  );
  const unknown: string[] = [];
  const debts = base.debts.map((d) => ({ ...d }));
  for (const d of debts) {
    const outstanding = sum([d.balance, d.accrued]);
    const payments = active.filter(
      (o) => o.kind === "payment" && o.to === d.key && o.date.startsWith(month),
    );
    const explicit = payments
      .filter((o) => o.plan)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (!outstanding) continue;
    const scheduled = explicit.some((o) => !o.early);
    const staleMinimum = d.type==="Кредитная карта" && d.due.slice(0,7)<month;
    if (!scheduled && (!d.payment || !d.due || staleMinimum) && d.due <= last)
      unknown.push(d.name);
    for (const early of [false, true]) {
      let credit = sum(
        payments
          .filter((o) => !o.plan && o.date <= asOf && o.early === early)
          .map((o) =>
            sum([
              o.amount,
              o.interest,
              ...(scheduled || early ? [o.fee, o.fine] : []),
            ]),
          ),
      );
      if (!scheduled && !early && !staleMinimum && d.payment && d.due && d.due <= last) {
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
        const target = sum([p.amount, p.interest, p.fee, p.fine]);
        const applied = Math.min(target, credit);
        credit -= applied;
        // Apply partial credits to charges first, then principal.
        const interest = Math.max(
          0,
          p.interest - Math.max(0, applied - p.fee - p.fine),
        );
        const principal = Math.min(p.amount, target - applied, d.balance);
        d.accrued = Math.max(0, d.accrued - interest);
        d.balance -= principal;
        const capped =
          target -
          Math.max(0, Math.min(p.amount, target - applied) - principal);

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
    matches,
    rows: rows.sort((a, b) => a.date.localeCompare(b.date)),
    unknown,
    timeline,
  };
}
