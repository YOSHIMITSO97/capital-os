import { describe, expect, it } from "vitest";
import { blank, defaults, project } from "../core/journal";
import { decimal } from "../core/ledger";
import {
  availableBy,
  addOnly,
  nextUse,
  debitPlan,
  tariff,
  decisionInputs,
  parts,
  sum22,
} from "./math22";
const day = "2026-01-01";
describe("Financial scenarios · journal amounts in kopecks", () => {
  it("takes a dated read-only snapshot, counts linked goals once and respects bank restrictions", () => {
    const j = blank();
    const common = {
      opening: 10000,
      date: day,
      rate: 0,
      due: "",
      payment: 0,
      term: 0,
      archived: false,
    };
    j.items.push(
      {
        ...common,
        kind: "account",
        name: "Card",
        type: "Дебетовая карта",
        key: "a",
        available: 5000,
      },
      { ...common, kind: "account", name: "Deposit", type: "Вклад", key: "b" },
      {
        ...common,
        kind: "asset",
        name: "Portfolio",
        type: "Инвестиции",
        key: "p",
      },
      {
        ...common,
        kind: "debt",
        name: "Loan",
        type: "Кредит",
        key: "d",
        payment: 100,
      },
      {
        ...common,
        kind: "debt",
        name: "Repaid",
        type: "Кредит",
        key: "d2",
        payment: 100,
        opening: 0,
      },
      {
        ...common,
        kind: "account",
        name: "Future",
        type: "Банковский счёт",
        key: "f",
        date: "2026-03-01",
      },
    );
    j.goals.push({
      name: "Goal",
      target: 30000,
      linked: "a",
      id: "g",
      due: "2026-03-01",
      saved: 500,
    });
    const income = {
      ...defaults,
      kind: "income" as const,
      from: "a",
      to: "",
      amount: 1000,
      date: day,
    };
    j.ops.push(
      { ...income, id: "salary" },
      { ...income, id: "planned", plan: true },
      { ...income, id: "future", date: "2026-03-01" },
    );
    const copy = structuredClone(j);
    const p = decisionInputs(j, day);
    expect(p.accounts).toEqual([
      { name: "Card", accessible: 5000, locked: 6000 },
      { name: "Deposit", accessible: 0, locked: 10000 },
    ]);
    expect(sum22(p.accounts.map((a) => a.accessible))).toBe(
      project(j, "2026-01", day).liquid,
    );
    expect(p.goals).toEqual([{ name: "Goal", gap: 19000 }]);
    expect(p.investments).toEqual([{ name: "Portfolio", amount: 10000 }]);
    expect(p.debts).toEqual([{ name: "Loan", payment: 100 }]);
    p.accounts[0].accessible = 1;
    expect(j).toEqual(copy);
  });
  it("keeps an empty profile empty", () =>
    expect(decisionInputs(blank(), day)).toEqual({
      date: day,
      accounts: [],
      goals: [],
      investments: [],
      debts: [],
    }));
  it("uses the journal parser for exact inputs and rejects ambiguous decimals", () => {
    expect(parts("0,01")).toBe(1);
    expect(parts("1.234")).toBeUndefined();
    expect(parts("")).toBeUndefined();
    expect(parts(decimal(Number.MAX_SAFE_INTEGER))).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(parts("90071992547409,92")).toBeUndefined();
  });
  it("groups same-day unlocks and locates the first day of coverage", () => {
    const date = "2026-01-11",
      last = "2026-01-27";
    const rows = [
      { date: last, amount: 6500000 },
      { date, amount: 1000000 },
      { date: day, amount: 31850000 },
      { date, amount: 8000000 },
    ];
    expect(availableBy(rows, date, 42000000)).toMatchObject({
      available: 40850000,
      gap: -1150000,
      found: last,
      total: 47350000,
    });
    expect(availableBy(rows, last, 42000000)?.gap).toBe(5350000);
    expect(availableBy(rows, "2026-02-29", 1)).toBeUndefined();
    expect(availableBy([{ date: "", amount: 50 }], date, 20)).toBeUndefined();
  });
  it("allocates released payments once and observes priority", () => {
    expect(nextUse(1850000, 12, 5000000, 20000000, false)).toEqual({
      total: 22200000,
      reserve: 5000000,
      goal: 17200000,
      remainder: 0,
    });
    expect(nextUse(1850000, 12, 5000000, 20000000, true)?.reserve).toBe(
      2200000,
    );
    expect(nextUse(100, 12, 0, 500, false)?.remainder).toBe(700);
    expect(nextUse(Number.MAX_SAFE_INTEGER, 2, 0, 0, false)).toBeUndefined();
  });
  it("respects protected balances even if combined funds fall short", () => {
    const rows = [
      { balance: 23850000, floor: 5000000 },
      { balance: 8000000, floor: 0 },
    ];
    expect(debitPlan(rows, 22000000)?.draws).toEqual([
      { debit: 18850000, after: 5000000 },
      { debit: 3150000, after: 4850000 },
    ]);
    expect(debitPlan(rows, 30000000)?.left).toBe(3150000);
    expect(debitPlan([{ balance: 1, floor: 2 }], 1)).toBeUndefined();
  });
  it("includes switching fees and rounds the monthly charge half up", () => {
    expect(tariff(25000000, 49000, 150, 129000, 90, 250000, 12)).toEqual({
      current: 424000,
      next: 354000,
      saving: 70000,
      net: 590000,
      breakEven: 4,
    });
    expect(tariff(50, 0, 100, 0, 0, 0, 1)?.current).toBe(1);
    expect(tariff(1, 0, 0, 1, 0, 0, 12)?.breakEven).toBeNull();
    expect(tariff(1, 0, 0, 0, 0, 1, 12)?.breakEven).toBeNull();
    expect(
      tariff(
        1,
        Number.MAX_SAFE_INTEGER,
        10000,
        Number.MAX_SAFE_INTEGER,
        10000,
        0,
        1,
      ),
    ).toBeUndefined();
  });
  it("allocates only fresh cash to underweight positions, preserving every kopeck", () => {
    expect(
      addOnly([42000000, 27000000, 14500000], [4000, 4000, 2000], 10000000)
        ?.buys,
    ).toEqual([0, 7123288, 2876712]);
    expect(addOnly([0, 0], [5000, 5000], 1)?.buys).toEqual([1, 0]);
    expect(addOnly([0, 0], [5000, 4999], 1)).toBeUndefined();
    for (let i = 1; i <= 128; i++) {
      const r = addOnly([100, 0, 50], [4000, 4000, 2000], i)!;
      expect(sum22(r.buys)).toBe(i);
      expect(r.buys.every((v) => Number.isSafeInteger(v) && v >= 0)).toBe(true);
      expect(sum22(r.result)).toBe(150 + i);
    }
  });
});
