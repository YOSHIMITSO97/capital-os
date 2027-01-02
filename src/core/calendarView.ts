import { reconcile } from "./reconcile";
import { project, sum, type Journal, type Operation } from "./journal";
import { cashEvents, cashAmount, factIndex, flow } from "./events";
import { clampedDate, plusDays, type Scheduled } from "./schedule";
import { monthAt } from "./time";
import { liquidity } from "./liquidity";

export const calendarModes = ["День", "Неделя", "Месяц", "Год"] as const;
export type CalendarMode = (typeof calendarModes)[number];
export function windowFor(day: string, mode: CalendarMode) {
  const month = day.slice(0, 7);
  switch (mode) {
    case "День":
      return [day, day];
    case "Неделя": {
      const first = plusDays(day, -((new Date(day).getUTCDay() + 6) % 7));
      return [first, plusDays(first, 6)];
    }
    case "Месяц":
      return [month + "-01", clampedDate(month, 31)];
    case "Год":
      return [day.slice(0, 4) + "-01-01", day.slice(0, 4) + "-12-31"];
  }
}
export function moveWindow(day: string, mode: CalendarMode, step: number) {
  if (mode === "День" || mode === "Неделя")
    return plusDays(day, step * (mode === "День" ? 1 : 7));
  return clampedDate(
    monthAt(day.slice(0, 7), step * (mode === "Год" ? 12 : 1)),
    Number(day.slice(-2)),
  );
}

// Allocate legacy unlinked debt payments by component in contractual order,
// as in reconcile(). A fee must never settle principal.
export function calendarEvents(
  j: Journal,
  day: string,
  mode: CalendarMode,
  asOf: string,
) {
  const [start, end] = windowFor(day, mode);
  const plans: Scheduled[] = [];
  for (let m = start.slice(0, 7); m <= end.slice(0, 7); m = monthAt(m, 1))
    plans.push(...cashEvents(j, m, true));
  const actual: Operation[] = [];
  const matches = factIndex(j, asOf);
  const legacy = new Map<string, number>();
  const parts = ["amount", "interest", "fee", "fine"] as const;
  const pool = (o: Operation, k: string) =>
    JSON.stringify([o.to, o.early, o.date.slice(0, 7), k]);
  for (const o of j.ops) {
    if (o.plan || o.void || o.date > asOf) continue;
    if (o.date >= start && o.date <= end) actual.push(o);
    if (!o.planId && o.kind === "payment")
      for (const k of parts)
        legacy.set(pool(o, k), sum([legacy.get(pool(o, k)) ?? 0, o[k]]));
  }
  const events = plans
    .map((p) => {
      const facts = matches(p);
      let paid = sum(
        facts.map((o) =>
          !p.from ? sum([o.amount, o.interest]) : cashAmount(o),
        ),
      );
      const target = cashAmount(p);
      if (p.kind === "payment" && p.state === "active") {
        for (const k of parts) {
          const id = pool(p, k);
          const available = legacy.get(id) ?? 0;
          const want = p.from
            ? p[k] - sum(facts.map((o) => o[k]))
            : k === "amount" || k === "interest"
              ? target - paid
              : 0;
          const take = Math.min(available, Math.max(0, want));
          paid = sum([paid, take]);
          legacy.set(id, available - take);
        }
      }
      const remaining = p.state === "active" ? Math.max(0, target - paid) : 0;
      return {
        p,
        target,
        facts,
        paid,
        remaining,
        overdue: !!remaining && p.date < asOf,
      };
    })
    .filter(({ p }) => p.date >= start && p.date <= end);
  actual.sort((a, b) => a.date.localeCompare(b.date));
  return { start, end, events, actual };
}

export function dayView(
  j: Journal,
  day: string,
  asOf: string,
  window: ReturnType<typeof calendarEvents>,
  review?: ReturnType<typeof reconcile>,
) {
  const month = day.slice(0, 7);
  const events = window.events.filter((e) => e.p.date === day);
  const actual = window.actual.filter((o) => o.date === day);
  const income = sum(
    events.filter((e) => e.p.kind === "income").map((e) => e.remaining),
  );
  const expense = sum(
    events.filter((e) => e.p.kind === "expense").map((e) => e.remaining),
  );
  const due = sum(events.filter((e) => !flow(e.p)).map((e) => e.remaining));
  let opening: number | undefined, closing: number | undefined;
  const distance = (Date.parse(day) - Date.parse(asOf)) / 86400000;
  if (day <= asOf) {
    const start = j.items
      .filter((i) => i.kind === "account" && i.date === day)
      .map((i) =>
        Math.min(
          i.opening,
          i.available ?? (i.type === "Вклад" ? 0 : i.opening),
        ),
      );
    opening = sum([project(j, month, plusDays(day, -1)).liquid, ...start]);
    if (day === asOf) {
      const current = review ?? reconcile(j, asOf);
      closing =
        current.timeline.entries.find((e) => e.date === day)?.closing ??
        current.base.liquid;
    } else closing = project(j, month, day).liquid;
  } else if (distance < 366) {
    const forecast = liquidity(j, asOf, review, distance + 1);
    opening = forecast.days[distance - 1].closing;
    closing = forecast.closing;
  }
  return { opening, income, expense, due, actual, events, closing };
}
