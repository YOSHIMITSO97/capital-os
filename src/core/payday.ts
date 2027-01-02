import { remainingFlows } from "./events";
import { dueInMonth } from "./schedule";
import { type Journal, sum } from "./journal";
import { plan } from "./plan";
import { monthAt } from "./time";
export function payday(j: Journal, day: string, chosen = "") {
  const p = plan(j, 1, day, true),
    current = p.current!;
  const salary = (s: string) =>
    /^(зарплата|аванс|заработная плата)$/i.test(s.trim());
  const end = new Date(
    Date.parse(monthAt(day.slice(0, 7), 2) + "-01") - 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const next = p.first;
  const dates = current.rows
    .filter(
      (r) =>
        r.kind === "income" && salary(r.name) && r.remaining && r.date > day,
    )
    .map((r) => r.date);
  for (const o of j.ops) {
    if (o.plan && o.kind === "income" && salary(o.category))
      dates.push(
        ...remainingFlows(
          j,
          dueInMonth(o, next, p.base.items.get(o.from)?.date),
          day,
        ).map((p) => p.date),
      );
  }
  const until = chosen || dates.sort()[0] || "";
  const payments = current.rows
    .filter((r) => r.kind !== "income" && r.remaining)
    .map((r) => ({ name: r.name, date: r.date, amount: r.remaining }));
  const future = p.rows[0].timeline.entries;
  for (const d of future) {
    if (d.expense)
      payments.push({ name: "Расходы", date: d.date, amount: d.expense });
    if (d.loan)
      payments.push({ name: "Кредиты", date: d.date, amount: d.loan });
  }
  const days = (Date.parse(until) - Date.parse(day)) / 86400000;
  const uncertain =
    !!current.unknown.length ||
    (until >= next &&
      (p.estimatedCards || p.futurePayment || p.missing || p.undated));
  const due = payments.filter((r) => r.date <= until);
  const reserved = sum(due.map((r) => r.amount));
  const left = sum([p.base.liquid, -reserved]);
  const valid = days > 0 && until <= end && !uncertain;
  return {
    until,
    end,
    days,
    uncertain,
    available: p.base.liquid,
    reserved,
    left,
    daily: valid ? Math.floor(Math.max(0, left) / days) : null,
    payments: payments.slice(0, 3),
  };
}
