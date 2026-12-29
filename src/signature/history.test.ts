import { it, expect } from "vitest";
import { historyOf } from "./history";
import { sample } from "../core/sample";
import { project, defaults, sum } from "../core/journal";
it("один проход совпадает с независимым срезом каждого дня, без будущих счетов и движений", () => {
  const end = "2026-12-29";
  const j = sample(end);
  j.items.push({
    ...j.items[0],
    key: "later",
    date: "2026-12-17",
    opening: 2100,
  });
  j.ops.push({
    ...defaults,
    id: "interest",
    kind: "accrue",
    date: "2026-12-18",
    from: "loan",
    to: "",
    amount: 157,
  });
  j.ops.push({
    ...defaults,
    id: "m",
    kind: "income",
    date: "2026-12-18",
    from: "later",
    to: "",
    amount: 111,
  });
  j.ops.push({
    ...defaults,
    id: "sale",
    kind: "sell",
    from: "card",
    to: "bond",
    quantity: "50",
    amount: 4300000,
    bookValue: 4000000,
    date: "2026-12-20",
  });
  j.ops.push({
    ...defaults,
    id: "future",
    kind: "income",
    date: "2027-01-02",
    from: "later",
    to: "",
    amount: 99999,
  });
  const points = historyOf(j, end);
  expect(points.at(-1)?.date).toBe(end);
  for (const p of points) {
    const r = project(j, p.date.slice(0, 7), p.date);
    expect(p.values).toEqual([
      r.wealth,
      sum(r.list.filter((x) => x.kind === "account").map((x) => x.balance)),
      sum(
        r.list
          .filter((x) => x.kind === "asset" && x.type === "Инвестиции")
          .map((x) => x.balance),
      ),
    ]);
  }
});
