import { today } from "../core/time";
const round = (v: number) => Math.round(v * 100) / 100;
export type Observation = {
  date: string;
  value: number;
  base?: number;
  note?: string;
};
export const asOf = today();
export const dateOf = (d: Date) => d.toISOString().slice(0, 10);
export const day = (s: string) => Date.parse(s + "T00:00:00Z") / 86400000;
export const minus = (n: number, s = asOf) =>
  dateOf(new Date((day(s) - n) * 86400000));
export const monthEnd = (s: string) => {
  const [yr, m] = s.split("-").map(Number);
  return dateOf(new Date(Date.UTC(yr, m, 0)));
};
const dateFormat = (year: boolean) => new Intl.DateTimeFormat("ru-RU", {
  timeZone: "UTC", day: "numeric", month: "short", year: year ? "numeric" : undefined,
});
const longDate = dateFormat(true), shortDate = dateFormat(false);
export function displayDate(s: string, year = true) {
  return (year ? longDate : shortDate).format(day(s) * 86400000)
    .replace(" г.", "")
    .replace(". ", " ");
}
export const bands = [
  "День",
  "Неделя",
  "Месяц",
  "Квартал",
  "Год",
  "Всё время",
  "Полугодие",
  "С начала года",
  "3 года",
  "5 лет",
];
export const brief = [
  "1Д",
  "1Н",
  "1М",
  "3М",
  "1Г",
  "Всё",
  "6М",
  "YTD",
  "3Г",
  "5Л",
];
export const days = [1, 7, 30, 90, 365, Infinity, 182, 0, 1095, 1826];
export function startDate(period: number, end = asOf) {
  return period === 5
    ? "0001-01-01"
    : period === 7
      ? String(Number(end.slice(0, 4)) - 1) + "-12-31"
      : minus(days[period] || 30, end);
}
export const change = (a: number, b: number) => ({
  diff: round(b - a),
  percent: a > 0 ? round(((b - a) * 100) / a) : null,
});
export const signPct = (p: number | null) =>
  p === null
    ? "—"
    : (p > 0 ? "+" : "") + String(p).replace(".", ",").replace("-", "−") + "%";
