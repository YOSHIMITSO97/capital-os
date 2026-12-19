import { sum } from "./journal";
import { monthAt } from "./time";

export type CashEvent = {
  date: string;
  kind: "income" | "expense" | "loan";
  amount: number;
};

// Clamp recurring dates (e.g. 31st) independently for every month.
export function calendar(month: string, opening: number, events: CashEvent[]) {
  const last = new Date(Date.parse(monthAt(month, 1) + "-01") - 86400000)
    .toISOString()
    .slice(0, 10);
  const days = new Map<
    string,
    { income: number; expense: number; loan: number }
  >();
  for (const e of events) {
    if (!e.amount) continue;
    const date =
      month +
      "-" +
      (e.date.slice(-2) > last.slice(-2) ? last : e.date).slice(-2);
    const day = days.get(date) ?? { income: 0, expense: 0, loan: 0 };
    day[e.kind] = sum([day[e.kind], e.amount]);
    days.set(date, day);
  }
  let cash = opening,
    minimum = opening;
  const entries = Array.from(days.keys())
    .sort()
    .map((date) => {
      const day = days.get(date)!;
      const low = sum([cash, -day.expense, -day.loan]);
      minimum = Math.min(minimum, low);
      cash = sum([low, day.income]);
      return { date, ...day, low, closing: cash };
    });
  return { entries, minimum, closing: cash };
}
