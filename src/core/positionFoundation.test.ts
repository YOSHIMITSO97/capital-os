import { expect, it } from "vitest";
import { commitRows, makeRows, undo } from "../capture/model";
import type { Candidate } from "../capture/parseCapture";
import { formatUnits, markedValue, proportional, units } from "./instruments";
import {
  blank,
  defaults,
  project,
  validateEdit,
  type Journal,
} from "./journal";
import { portfolio } from "./portfolio";

const stock = "moex:SBER";
const trade = { ...defaults, from: "cash", to: "asset" };
const mark = { ...defaults, from: "asset", to: "", kind: "value" as const };
const february = "2025-02-28";

function purchase(quantity: string, cost: number, instrument = stock) {
  const j = blank();
  const common = {
    date: "2025-01-01",
    rate: 0,
    due: "",
    payment: 0,
    term: 0,
    archived: false,
  };
  j.items.push(
    {
      ...common,
      key: "cash",
      kind: "account",
      type: "Наличные",
      name: "Счёт",
      opening: cost,
    },
    {
      ...common,
      key: "asset",
      kind: "asset",
      type: "Инвестиции",
      name: "Позиция",
      instrument,
      quantity: "0",
      opening: 0,
    },
  );
  j.ops.push({
    ...trade,
    id: "buy",
    date: "2025-01-02",
    kind: "buy",
    quantity,
    amount: cost,
  });
  return j;
}

it("MATH-14 · reconciles cost, marked value, partial sale, closure and reopening", () => {
  const j = purchase("3", 18_000);
  j.ops.push({
    ...mark,
    id: "price",
    date: "2025-01-31",
    amount: markedValue(units(stock, "3"), 7_000),
  });
  expect(portfolio(j, "2025-01", february)).toMatchObject({
    basis: 18_000,
    value: 21_000,
    change: 3_000,
    result: 3_000,
  });
  const held = project(j, "2025-01").items.get("asset")!;
  const bookValue = proportional(
    held.balance,
    units(stock, "1"),
    units(stock, held.quantity!),
  );
  expect(bookValue).toBe(7_000);
  j.ops.push(
    {
      ...trade,
      kind: "sell",
      id: "part",
      date: "2025-02-01",
      quantity: "1",
      amount: 8_000,
      bookValue,
    },
    {
      ...trade,
      kind: "sell",
      id: "rest",
      date: "2025-02-02",
      quantity: "2",
      amount: 15_000,
      bookValue: 14_000,
    },
    {
      ...trade,
      kind: "buy",
      id: "again",
      date: "2025-03-01",
      quantity: "1",
      amount: 6_000,
    },
  );
  const closed = project(j, "2025-02", february);
  expect(closed.items.get("asset")).toMatchObject({
    quantity: "0",
    balance: 0,
  });
  expect(closed).toMatchObject({ liquid: 23_000, wealth: 23_000, income: 0 });
  expect(portfolio(j, "2025-02", february)).toMatchObject({
    start: 21_000,
    sold: 23_000,
    change: 2_000,
    result: 5_000,
    value: 0,
  });
  const reopened = project(j, "2025-03", "2025-03-01");
  expect(reopened).toMatchObject({ liquid: 17_000, wealth: 23_000 });
  expect(reopened.items.get("asset")).toMatchObject({
    quantity: "1",
    balance: 6_000,
  });
  // An amended historical receipt changes the period result and all later cash.
  j.ops[2].amount = 7_500;
  expect(portfolio(j, "2025-02", february)).toMatchObject({
    change: 1_500,
    result: 4_500,
  });
  expect(project(j).wealth).toBe(22_500);
  j.ops.push({ ...j.ops[2] });
  expect(() => project(j)).toThrow(/Повтор идентификатора/);
});

it("MATH-14/15 · a sale for 120 leaves the other unit at 100 until explicitly revalued", () => {
  const j = purchase("2", 20_000);
  j.ops.push({
    ...trade,
    kind: "sell",
    id: "part",
    date: "2025-02-01",
    quantity: "1",
    amount: 12_000,
    bookValue: proportional(20_000, 1n, 2n),
  });
  const after = project(j, "2025-02", february);
  expect(after.items.get("asset")).toMatchObject({
    quantity: "1",
    balance: 10_000,
  });
  expect(after).toMatchObject({ wealth: 22_000, liquid: 12_000 });
  expect(portfolio(j, "2025-02", february)).toMatchObject({
    result: 2_000,
    change: 2_000,
  });
  j.ops.push({ ...mark, id: "explicit", date: "2025-02-02", amount: 12_000 });
  expect(project(j).wealth).toBe(24_000);
  j.ops[2].void = true;
  expect(project(j).wealth).toBe(22_000);
});

it("MATH-15 · warns on historical mispricing and blocks new or changed discrepancies", () => {
  const initial = purchase("2", 20_000);
  const old = structuredClone(initial);
  old.ops.push({
    ...trade,
    kind: "sell",
    id: "part",
    date: "2025-02-01",
    quantity: "1",
    amount: 12_000,
    bookValue: 0,
  });
  const snapshot = structuredClone(old);
  expect(project(old).saleConflicts).toEqual(new Map([["part", 10_000]]));
  expect(portfolio(old, "2025-01", february).saleConflictCount).toBe(0);
  expect(portfolio(old, "2025-02", february).saleConflictCount).toBe(1);
  expect(old).toEqual(snapshot);
  expect(() => validateEdit(old, initial)).toThrow(/оценк/);
  const edit = structuredClone(old);
  edit.items[0].name = "Наличные";
  expect(() => validateEdit(edit, old)).not.toThrow();
  edit.ops[1].bookValue = 1;
  expect(() => validateEdit(edit, old)).toThrow(/оценк/);
  edit.ops[1].bookValue = 10_000;
  expect(() => validateEdit(edit, old)).not.toThrow();
  expect(portfolio(edit, "2025-02", february).saleConflictCount).toBe(0);
  expect(project(edit).wealth).toBe(22_000);
});

it("MATH-15 · detects stale disposal values after a backdated mark, including zero", () => {
  const initial = purchase("2", 20_000);
  initial.ops.push({
    ...trade,
    kind: "sell",
    id: "part",
    date: "2025-02-01",
    quantity: "1",
    amount: 12_000,
    bookValue: 10_000,
  });
  const edit = structuredClone(initial);
  edit.ops.push({ ...mark, id: "prior", date: "2025-01-31", amount: 24_000 });
  expect(project(edit).saleConflicts.get("part")).toBe(12_000);
  expect(() => validateEdit(edit, initial)).toThrow(/оценк/);
  edit.ops[1].bookValue = 12_000;
  expect(() => validateEdit(edit, initial)).not.toThrow();
  expect(project(edit).wealth).toBe(24_000);
  // An actual write-down to zero permits a zero-cost sale.
  edit.ops[2].amount = 0;
  edit.ops[1].bookValue = 0;
  expect(() => validateEdit(edit, initial)).not.toThrow();
  expect(project(edit).saleConflicts.size).toBe(0);
  expect(project(edit).wealth).toBe(12_000);
});

it("MATH-15 · separates sale proceeds, commission, manually recorded tax and coupon", () => {
  const j = purchase("1", 9_000, "moex:SU26238RMFS4");
  const cash = { ...defaults, from: "cash", to: "", date: "2025-02-01" };
  j.ops.push(
    {
      ...trade,
      kind: "sell",
      id: "sale",
      date: cash.date,
      quantity: "1",
      amount: 12_000,
      bookValue: 9_000,
    },
    { ...cash, kind: "expense", id: "fee", category: "Комиссия", amount: 200 },
    { ...cash, kind: "expense", id: "tax", category: "Налог", amount: 300 },
    {
      ...cash,
      kind: "income",
      id: "coupon",
      category: "Купон",
      amount: 500,
      date: "2025-03-01",
    },
  );
  const sale = project(j, "2025-02", february);
  expect(sale).toMatchObject({
    income: 0,
    expenses: 500,
    investments: 12_000,
    liquid: 11_500,
  });
  expect(sale.wealth - j.items[0].opening).toBe(2_500);
  const withCoupon = project(j, "2025-03", "2025-03-01");
  expect(withCoupon).toMatchObject({
    income: 500,
    investments: 0,
    wealth: 12_000,
  });
  // Portfolio tracks gross performance. Cash costs and coupons are separate entries.
  expect(portfolio(j, "2025-03", "2025-03-01")).toMatchObject({
    result: 3_000,
    change: 0,
  });
});

it("MATH-15 · Capture rounds half a kopeck once, refuses replay and reverses both entries", async () => {
  const j = purchase("2", 20_000);
  const candidate: Candidate = {
    kind: "sell",
    amount: 121,
    date: "2025-02-01",
    title: "Продажа",
    fields: { ticker: "SBER", quantity: "1", feePercent: "0.5" },
    currency: "RUB",
    snippet: "",
    issues: [],
  };
  const doc = {
    source: "Текст",
    text: "Продажа 1 SBER",
    candidates: [candidate],
  };
  const [row] = await makeRows(j, [doc]);
  const posted = await commitRows(j, [{ ...row, accept: true }]);
  const reopened: Journal = JSON.parse(JSON.stringify(posted));
  expect(project(reopened, "2025-02")).toMatchObject({
    wealth: 22_039,
    liquid: 12_039,
    expenses: 61,
  });
  expect(reopened.ops).toHaveLength(3);
  const [again] = await makeRows(reopened, [doc]);
  expect(again).toMatchObject({ duplicate: true, skip: true });
  await expect(
    commitRows(reopened, [{ ...again, skip: false, accept: true }]),
  ).rejects.toThrow();
  const reversed = project(await undo(reopened), "2025-02");
  expect(reversed).toMatchObject({ wealth: 20_000, liquid: 0, expenses: 0 });
  expect(reversed.items.get("asset")).toMatchObject({
    quantity: "2",
    balance: 20_000,
  });
});

it("MATH-15 · conserves all kopecks across successive partial disposals", () => {
  const first = proportional(10_000, 1n, 3n);
  const second = proportional(10_000 - first, 1n, 2n);
  const last = proportional(10_000 - first - second, 1n, 1n);
  expect([first, second, last]).toEqual([3_333, 3_334, 3_333]);
  expect(first + second + last).toBe(10_000);
  expect(proportional(0, 1n, 2n)).toBe(0);
  expect(() => proportional(10_000, 4n, 3n)).toThrow();
});

it("MATH-15 · rejects invalid book values and malformed negative quantities", () => {
  expect(() => proportional(-1, 1n, 2n)).toThrow();
  expect(() => proportional(Number.MAX_SAFE_INTEGER + 1, 1n, 2n)).toThrow();
  expect(() => formatUnits(-1n)).toThrow();
});

it("MATH-16 · uses manually entered RUB prices and keeps revaluation out of cash flow", () => {
  // 2 × USD 10 is a USD 20 holding. The supplied rates are RUB per USD.
  const quantity = units("fx:USD", "20");
  const initial = markedValue(quantity, 9_000);
  expect(initial).toBe(180_000);
  const j = purchase("20", initial, "fx:USD");
  j.ops.push({
    ...mark,
    id: "fx",
    date: "2025-02-01",
    amount: markedValue(quantity, 9_500),
  });
  expect(project(j, "2025-01", "2025-01-31").wealth).toBe(180_000);
  expect(project(j, "2025-02", february)).toMatchObject({
    wealth: 190_000,
    income: 0,
    flow: 0,
  });
  expect(portfolio(j, "2025-02", february)).toMatchObject({
    change: 10_000,
    result: 10_000,
  });
  expect(() => markedValue(quantity, Number.NaN)).toThrow();
  expect(() => units("fx:USD", "20.001")).toThrow();
});

it("MATH-14 · blocks accumulation beyond the supported quantity precision before commit", () => {
  const j = purchase("99999999999999", 10000);
  j.items[0].opening += 1;
  const next = structuredClone(j);
  next.ops.push({
    ...trade,
    id: "overflow",
    kind: "buy",
    date: "2025-01-03",
    amount: 1,
    quantity: "1",
  });
  expect(() => validateEdit(next, j)).toThrow(/количество/);
  expect(() => validateEdit(j, j)).not.toThrow();
  expect(() => validateEdit(next, next)).not.toThrow();
});
