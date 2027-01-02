import type { Operation } from "./journal";
import { monthAt } from "./time";

export type Shift = "earlier" | "later" | "none";
export const plusDays = (date: string, days: number) =>
  new Date(Date.parse(date) + 86_400_000 * days).toISOString().slice(0, 10);

// РФ, пятидневка. ТК ст. 112, ПП №1466 от 24.09.2025 и №1187 от 17.09.2026.
// See docs/beta/FINANCE.md. Do not extrapolate annual decrees.
const holidays = new Set([
  "01-01",
  "01-02",
  "01-03",
  "01-04",
  "01-05",
  "01-06",
  "01-07",
  "01-08",
  "02-23",
  "03-08",
  "05-01",
  "05-09",
  "06-12",
  "11-04",
]);
const transfers = new Set([
  "2025-05-02",
  "2025-05-08",
  "2025-06-13",
  "2025-11-03",
  "2025-12-31",
  "2026-01-09",
  "2026-03-09",
  "2026-05-11",
  "2026-12-31",
  "2027-02-22",
  "2027-05-03",
  "2027-05-10",
  "2027-06-14",
  "2027-11-05",
  "2027-12-31",
]);
export function working(date: string) {
  if (date === "2025-11-01" || date === "2027-02-20") return true;
  const d = new Date(date).getUTCDay();
  return (
    d !== 0 && d !== 6 && !holidays.has(date.slice(5)) && !transfers.has(date)
  );
}
export function shiftDay(date: string, shift: Shift = "none") {
  if (shift === "none") return date;
  for (let k = 0; k <= 14; k++) {
    if (working(date)) return date;
    date = plusDays(date, shift === "earlier" ? -1 : 1);
  }
  throw Error("Проверьте рабочий календарь");
}
export function clampedDate(month: string, day: number) {
  const last = plusDays(monthAt(month, 1) + "-01", -1);
  return (
    month + "-" + String(Math.min(day, Number(last.slice(8)))).padStart(2, "0")
  );
}
export function workDays(month: string) {
  const last = Number(clampedDate(month, 31).slice(-2));
  let n = 0;
  for (let d = 1; d <= last; d++)
    if (working(month + "-" + String(d).padStart(2, "0"))) n++;
  return n;
}
const index = (month: string) =>
  Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));

// Exceptions are keyed by contractual day. A holiday, a manual move or a
// different actual date must never change which occurrence a fact settles.
export type EventChange = {
  amount?: number;
  date?: string;
  skip?: boolean;
  replaced?: boolean;
};
export type SeriesChange = {
  amount?: number;
  state?: "active" | "paused" | "ended";
};
export type EventRule = {
  everyDays?: number;
  dates?: string[];
  exceptions?: Record<string, EventChange>;
  revisions?: Record<string, SeriesChange>;
};
export type Scheduled = Operation & {
  sourceId: string;
  contractDate: string;
  initialDate: string;
  period: string;
  reference: string;
  state: "active" | "paused" | "skipped" | "ended";
};
export function validEvent(
  rule: EventRule,
  valid: (s: string) => boolean,
  opened: string,
  first: string,
) {
  const validAmount = (n?: number) =>
    n === undefined || (Number.isSafeInteger(n) && n > 0);
  const object = (o: unknown) =>
    !!o && typeof o === "object" && !Array.isArray(o);
  return (
    object(rule) &&
    (rule.everyDays === undefined ||
      (Number.isInteger(rule.everyDays) &&
        rule.everyDays > 0 &&
        rule.everyDays <= 3660)) &&
    (rule.dates === undefined ||
      (!rule.everyDays &&
        Array.isArray(rule.dates) &&
        rule.dates.every((d) => valid(d) && d > first) &&
        new Set(rule.dates).size === rule.dates.length)) &&
    (rule.exceptions === undefined ||
      (object(rule.exceptions) &&
        Object.entries(rule.exceptions).every(
          ([d, c]) =>
            valid(d) &&
            object(c) &&
            validAmount(c.amount) &&
            (c.replaced === undefined ||
              (c.replaced === true && c.skip === true)) &&
            (c.skip === undefined || typeof c.skip === "boolean") &&
            (c.date === undefined || (valid(c.date) && c.date >= opened)),
        ))) &&
    (rule.revisions === undefined ||
      (object(rule.revisions) &&
        Object.entries(rule.revisions).every(
          ([d, c]) =>
            valid(d) &&
            object(c) &&
            validAmount(c.amount) &&
            (c.state === undefined ||
              ["active", "paused", "ended"].includes(c.state)),
        )))
  );
}

function contracts(o: Operation, month: string) {
  const age = index(month) - index(o.date);
  if (!o.plan || o.void || age < 0 || (o.until && month > o.until)) return [];
  if (!o.regular) return age ? [] : [o.date];
  if (o.event?.dates)
    return [o.date, ...o.event.dates].filter(
      (d) => d.startsWith(month) && d >= o.date,
    );
  if (o.event?.everyDays) {
    const step = o.event.everyDays;
    if (!Number.isInteger(step) || step <= 0)
      throw Error("Проверьте шаг повторения");
    const start = month + "-01";
    const diff = (Date.parse(start) - Date.parse(o.date)) / 86400000;
    const days: string[] = [];
    for (
      let d = plusDays(o.date, Math.ceil(diff / step) * step);
      d.startsWith(month);
      d = plusDays(d, step)
    )
      days.push(d);
    return days;
  }
  return age % (o.interval ?? 1)
    ? []
    : [clampedDate(month, Number(o.date.slice(-2)))];
}
export function contracted(o: Operation, nominal: string): Scheduled[] {
  const changes = Object.entries(o.event?.revisions ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return contracts(o, nominal)
    .filter((d) => !o.event?.exceptions?.[d]?.replaced)
    .map((contractDate) => {
      const change = o.event?.exceptions?.[contractDate];
      const current: SeriesChange = {};
      for (const [d, c] of changes)
        if (d <= contractDate) Object.assign(current, c);
      const initialDate = shiftDay(contractDate, o.shift);
      const date = change?.date ?? initialDate;
      const period = o.payroll?.settlementOffset
        ? monthAt(nominal, -1)
        : nominal;
      const reference = o.id + "~" + contractDate;
      // Keep old keys for the monthly journal selector. Explicit links always
      // use a full date, including for daily events colliding on one workday.
      const id =
        o.event?.dates || o.event?.everyDays || change?.date
          ? reference
          : !date.startsWith(nominal)
            ? o.id + "~" + nominal
            : o.id;
      const state =
        current.state && current.state !== "active"
          ? current.state
          : change?.skip
            ? "skipped"
            : "active";
      return {
        ...o,
        id,
        date,
        initialDate,
        contractDate,
        period,
        reference,
        sourceId: o.id,
        state,
        amount: change?.amount ?? current.amount ?? o.amount,
      };
    });
}
export function dueInMonth(
  o: Operation,
  month: string,
  opened = "",
  includeInactive = false,
): Scheduled[] {
  if (o.void || !o.plan) return [];
  const months = new Set([month]);
  if (o.shift === "earlier") months.add(monthAt(month, 1));
  if (o.shift === "later") months.add(monthAt(month, -1));
  for (const [d, c] of Object.entries(o.event?.exceptions ?? {}))
    if (c.date?.startsWith(month)) months.add(d.slice(0, 7));
  return [...months]
    .sort()
    .flatMap((m) => contracted(o, m))
    .filter(
      (p) =>
        p.date.startsWith(month) &&
        p.date >= opened &&
        (includeInactive || p.state === "active"),
    );
}
