import { project, sum, type Journal } from "../core/journal";
import { minus } from "./series21";
export function historyOf(j: Journal, end: string) {
  const first = j.items.map((p) => p.date).sort()[0] || end;
  const dates = [
    ...new Set([
      end,
      ...j.items.map((p) => p.date),
      ...j.ops.filter((o) => !o.plan && !o.void).map((o) => o.date),
      ...Array.from({ length: 31 }, (_, i) => minus(i, end)),
      ...[90, 182, 365, 1095, 1826].map((k) => minus(k, end)),
    ]),
  ]
    .filter((s) => s >= first && s <= end)
    .sort();
  // Historical points are projections of dated events, never interpolated prices.
  const samples = dates.filter(
    (_, i) =>
      i >= dates.length - 62 ||
      i % Math.max(1, Math.ceil(dates.length / 38)) === 0,
  );
  const points: { date: string; exists: boolean[]; values: number[] }[] = [];
  project(j, end.slice(0, 7), end, {
    dates: samples,
    emit(date, rows) {
      const cash = rows.filter((p) => p.kind === "account");
      const portfolio = rows.filter(
        (p) => p.kind === "asset" && p.type === "Инвестиции",
      );
      points.push({
        date,
        exists: [!!rows.length, !!cash.length, !!portfolio.length],
        values: [
          sum(rows.filter((p) => p.kind !== "debt").map((p) => p.balance)) -
            sum(
              rows
                .filter((p) => p.kind === "debt")
                .map((p) => p.balance + p.accrued),
            ),
          sum(cash.map((p) => p.balance)),
          sum(portfolio.map((p) => p.balance)),
        ],
      });
    },
  });
  return points;
}
