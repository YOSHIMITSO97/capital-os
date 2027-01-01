import { expect, it } from "vitest";
import { compareAllocation } from "./allocation";
import { blank, defaults, project, type Goal, type Position } from "./journal";
import { plan } from "./plan";
import { capitalPath, savingPath } from "./targets";

const start = "2027-01-01";
const account: Position = {
  key: "cash",
  kind: "account",
  type: "Наличные",
  name: "Кошелёк",
  opening: 120_001,
  date: start,
  rate: 0,
  due: "",
  payment: 0,
  term: 0,
  archived: false,
};
const goal: Goal = {
  id: "g",
  name: "Цель",
  target: 100_000,
  saved: 40_000,
  linked: "",
  due: "2027-06-30",
};

it("MATH-25/31 · uses inclusive months, rounds pace up and caps the final deposit", () => {
  const path = savingPath(goal, new Map(), 10_000, start);
  expect(path).toMatchObject({
    required: 10_000,
    months: 6,
    shortfall: 0,
    eta: "2027-06",
  });
  expect(path.point(5).planned - path.saved).toBe(60_000);
  const third = savingPath(
    { ...goal, saved: 90_000 },
    new Map(),
    3_333,
    "2027-04-30",
  );
  expect(third).toMatchObject({ required: 3_334, months: 3, shortfall: 1 });
  expect([0, 1, 2].map((i) => third.point(i).planned)).toEqual([
    93_334, 96_668, 100_000,
  ]);
  const surplus = savingPath({ ...goal, saved: 110_000 }, new Map(), 0, start);
  expect(surplus).toMatchObject({
    required: 0,
    months: 0,
    shortfall: 0,
    saved: 110_000,
  });
});

it.each([1, 3, 5, 10])(
  "MATH-25/31 · reconciles every transfer over %i year(s)",
  (years) => {
    const months = 12 * years;
    const j = blank();
    j.items.push(account, { ...account, key: "fund", opening: 0 });
    const g = {
      ...goal,
      linked: "fund",
      target: 120_001,
      due: 2026 + years + "-12-31",
    };
    j.goals.push(g);
    const opening = project(j, "2027-01", start);
    const payment = Math.ceil(120_001 / months);
    const schedule = savingPath(g, opening.items, payment, start);
    expect(schedule).toMatchObject({
      saved: 0,
      months,
      required: payment,
      shortfall: 0,
    });
    let contributed = 0;
    for (let i = 0; i < months; i++) {
      const month = new Date(Date.UTC(2027, i, 1)).toISOString().slice(0, 7);
      const date = month + "-01";
      const amount = i === months - 1 ? 120_001 - contributed : payment;
      contributed += amount;
      j.ops.push({
        ...defaults,
        kind: "transfer",
        from: "cash",
        to: "fund",
        id: month,
        amount,
        date,
      });
      const report = project(j, month, date);
      expect(report).toMatchObject({
        wealth: 120_001,
        income: 0,
        expenses: 0,
        flow: 0,
      });
      expect(report.items.get("fund")?.balance).toBe(contributed);
      expect(schedule.point(i)).toEqual({
        month,
        planned: contributed,
        projected: contributed,
      });
    }
    const current = () => project(j, g.due.slice(0, 7), g.due);
    expect(savingPath(g, current().items, 0, g.due).required).toBe(0);
    // A voided historical transfer reopens the goal without changing wealth.
    j.ops[0].void = true;
    expect(current().wealth).toBe(120_001);
    expect(savingPath(g, current().items, 0, g.due)).toMatchObject({
      required: payment,
      shortfall: payment,
      saved: 120_001 - payment,
    });
    j.ops[0].void = false;
    expect(savingPath(g, current().items, 0, g.due).required).toBe(0);
  },
);

it("MATH-31 · protects a future expense, reserve and shared funds under each priority", () => {
  const j = blank();
  j.items.push(
    { ...account, opening: 9_000 },
    { ...account, key: "fund", opening: 10_000, available: 6_000 },
  );
  j.goals.push(
    { ...goal, id: "a", linked: "fund", target: 7_000 },
    { ...goal, id: "b", linked: "fund", target: 5_000 },
    { ...goal, id: "c", saved: 0, target: 3_000 },
  );
  j.ops.push({
    ...defaults,
    kind: "expense",
    from: "cash",
    to: "",
    amount: 3_000,
    date: "2027-03-20",
    plan: true,
    id: "bill",
  });
  const before = structuredClone(j);
  const results = compareAllocation(j, 2_000, start, ["c", "b", "a"], false);
  for (const result of results) {
    const ordered = result.goals
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id));
    expect(ordered.map((g) => g.existing)).toEqual([7_000, 3_000, 0]);
    expect(ordered.map((g) => g.locked)).toEqual([4_000, 0, 0]);
    expect(ordered.reduce((total, g) => total + g.additional, 0)).toBe(4_000);
    expect(Math.min(...result.periods.map((p) => p.free))).toBe(2_000);
    expect(result.periods.at(-1)?.assigned).toBe(10_000);
    expect(result.unassigned).toBe(0);
  }
  expect(results[0].goals.find((g) => g.id === "c")?.remaining).toBe(1_000);
  expect(results[2].goals.find((g) => g.id === "b")?.remaining).toBe(1_000);
  expect(j).toEqual(before);
});

it("MATH-31 · rejects negative savings, invalid checkpoints and debts as funding sources", () => {
  expect(() =>
    savingPath({ ...goal, saved: -1 }, new Map(), 0, start),
  ).toThrow();
  expect(() =>
    savingPath(goal, new Map(), 0, start, { date: start, saved: -1 }),
  ).toThrow();
  const j = blank();
  j.items.push({ ...account, key: "loan", kind: "debt", type: "Кредит" });
  const { items } = project(j, "2027-01", start);
  expect(() =>
    savingPath({ ...goal, linked: "loan" }, items, 0, start),
  ).toThrow();
});

it("preserves the final kopeck when cumulative extra income exceeds the safe integer limit", () => {
  const j = blank();
  j.items.push({ ...account, opening: 0 });
  j.ops.push({
    ...defaults,
    id: "bill",
    kind: "expense",
    plan: true,
    from: "cash",
    to: "",
    amount: 2,
    date: "2027-02-01",
  });
  const path = capitalPath(
    plan(j, 3, start),
    Number.MAX_SAFE_INTEGER - 2,
    "2027-04",
  );
  expect(path.extra).toBe(3_002_399_751_580_331);
  expect(path.points.at(-1)?.adjusted).toBe(Number.MAX_SAFE_INTEGER);
  // Without negative wealth, the same instalments really do overflow.
  expect(() =>
    capitalPath(plan(blank(), 3, start), Number.MAX_SAFE_INTEGER, "2027-04"),
  ).toThrow();
});

// MATH-26…28 are independent reference scenarios for the prototype. The
// application has no effective-rate, indexed-goal or withdrawal calculator.
function deposit(
  balance: bigint,
  growthPercent: bigint,
  skip: boolean,
  extra: bigint,
) {
  const grown = (balance * (100n + growthPercent) + 50n) / 100n;
  return grown + (skip ? 0n : 10_000n) + extra;
}

it("MATH-26 · a skipped regular payment still permits a one-off deposit", () => {
  expect(deposit(10_000n, 0n, true, 2_500n)).toBe(12_500n);
});

// Recorded prototype outputs in kopecks, with effective 1% monthly growth
// (12.682503013196972% per year), 5% annual inflation, 100 ₽ initially,
// 100 ₽ deposited at each month end except month two, when only 25 ₽ is added.
it.each([
  [1, 129_808, 105_000],
  [3, 434_556, 115_763],
  [5, 821_505, 127_628],
  [10, 2_309_124, 162_889],
])(
  "MATH-26 MATH-27 · exact monthly deposits and annual index after %i year(s)",
  (years, total, target) => {
    let balance = 10_000n;
    for (let m = 1; m <= years * 12; m++) {
      balance = deposit(balance, 1n, m === 2, m === 2 ? 2_500n : 0n);
    }
    expect(balance).toBe(BigInt(total));
    // Index the original price, rounding only the final value.
    const scale = 100n ** BigInt(years);
    const numerator = 100_000n * 105n ** BigInt(years);
    expect((numerator + scale / 2n) / scale).toBe(BigInt(target));
  },
);

it("MATH-28 · checks an illustrative withdrawal against twelve monthly expenses", () => {
  const capital = 3_000_000;
  expect((capital * 4) / 100).toBe(12 * 10_000);
});
