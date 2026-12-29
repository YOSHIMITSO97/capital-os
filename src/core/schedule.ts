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

// Return instances by effective cash date. December can contain two paydays
// from one schedule. Keep the nominal month in the cross-month match key.
export function dueInMonth(
  o: Operation,
  month: string,
  opened = "",
): Operation[] {
  if (o.void || !o.plan) return [];
  const offsets =
    o.shift === "earlier" ? [0, 1] : o.shift === "later" ? [-1, 0] : [0];
  const result: Operation[] = [];
  for (const offset of offsets) {
    const nominal = offset ? monthAt(month, offset) : month;
    const age = index(nominal) - index(o.date);
    if (
      age < 0 ||
      (!o.regular && age !== 0) ||
      age % (o.interval ?? 1) !== 0 ||
      (o.until && nominal > o.until)
    )
      continue;
    const date = shiftDay(
      clampedDate(nominal, Number(o.date.slice(-2))),
      o.shift,
    );
    if (date.startsWith(month) && date >= opened)
      result.push({ ...o, date, id: offset ? o.id + "~" + nominal : o.id });
  }
  return result;
}
