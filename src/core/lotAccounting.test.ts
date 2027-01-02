import { describe, it, expect } from "vitest";
import {
  blank,
  project,
  defaults,
  type Position,
  type Operation,
} from "./journal";
import { portfolio } from "./portfolio";
import {
  categories,
  manualInstrument,
  convertQuote,
  units,
  type Group,
} from "./instruments";
import {
  positionDetails,
  operationDetails,
  voidOperation,
  cancellationMessage,
  reconcileInvestmentEdit,
} from "./assetDetails";

const month = "2026-04",
  day = month + "-20";
function fixture() {
  const j = blank();
  const base = {
    rate: 0,
    due: "",
    payment: 0,
    term: 0,
    archived: false,
    date: "2026-03-29",
  };
  const asset: Position = {
    ...base,
    key: "asset",
    kind: "asset",
    name: "Выпуск",
    type: "Инвестиции",
    instrument: "moex:SU26238RMFS4",
    quantity: "2",
    opening: 2000,
  };
  j.items.push(
    {
      ...base,
      key: "cash",
      kind: "account",
      name: "Деньги",
      type: "Наличные",
      opening: 100000,
    },
    asset,
  );
  return j;
}
const trade: Operation = {
  ...defaults,
  id: "buy",
  kind: "buy",
  from: "cash",
  to: "asset",
  amount: 4000,
  quantity: "2",
  date: "2026-04-04",
};
const mark: Operation = {
  ...defaults,
  id: "mark",
  date: "2026-04-05",
  kind: "value",
  from: "asset",
  to: "",
  amount: 12000,
  investment: { source: "Выписка" },
};
const sale: Operation = {
  ...trade,
  id: "sell",
  kind: "sell",
  amount: 6100,
  bookValue: 6000,
  date: "2026-04-07",
};
const fee: Operation = {
  ...defaults,
  id: "buyfee",
  date: trade.date,
  from: "cash",
  to: "",
  amount: 40,
  kind: "expense",
  investment: {
    role: "commission",
    assetId: "asset",
    tradeId: trade.id,
    source: "Вручную",
  },
};
describe("Управленческий учёт", () => {
  it("разделяет FIFO и среднюю, сверяет выплаты и издержки с изменением капитала", () => {
    const j = fixture();
    j.ops.push(
      trade,
      fee,
      mark,
      sale,
      {
        ...fee,
        id: "sellfee",
        date: sale.date,
        amount: 50,
        investment: { ...fee.investment!, tradeId: sale.id },
      },
      {
        ...fee,
        id: "tax",
        date: sale.date,
        amount: 100,
        investment: { ...fee.investment!, tradeId: sale.id, role: "tax" },
      },
      {
        ...fee,
        id: "payout",
        kind: "income",
        category: "Купон",
        date: "2026-04-08",
        amount: 900,
        investment: {
          role: "income",
          withheld: 100,
          assetId: "asset",
          source: "Выписка",
        },
      },
      { ...fee, id: "void", void: true, amount: 200 },
      { ...fee, id: "plan", plan: true, amount: 300, investment: undefined },
      {
        ...fee,
        id: "later",
        date: "2026-04-21",
        amount: 400,
        investment: { ...fee.investment!, tradeId: undefined },
      },
    );
    const p = portfolio(j, month, day);
    expect(p).toMatchObject({
      value: 6000,
      result: 6810,
      change: 6810,
      bought: 4000,
      sold: 6100,
      monthNet: 710,
    });
    expect(p.rows[0]).toMatchObject({
      fees: 90,
      taxes: 100,
      income: 900,
      withheld: 100,
      mark: { source: "Выписка", date: mark.date },
      methods: {
        fifo: { basis: 4040, realised: 3950, unrealised: 1960 },
        average: { basis: 3020, realised: 2930, unrealised: 2980 },
        lots: [
          { remaining: "0", basis: 0 },
          { remaining: "2", basis: 4040 },
        ],
      },
    });
    expect(project(j, month, day).wealth).toBe(102000 + 6810);
    for (const result of [
      p.rows[0].methods!.fifo,
      p.rows[0].methods!.average,
    ]) {
      expect(result.realised + result.unrealised + p.rows[0].income).toBe(
        p.result,
      );
    }
    expect(portfolio(j, month, "2026-04-04").result).toBe(-40);
  });
  it("последняя продажа списывает точный остаток после округлений", () => {
    const j = fixture();
    j.items[1].quantity = "3";
    j.items[1].opening = 100;
    for (const [index, bookValue] of [33, 34, 33].entries())
      j.ops.push({
        ...sale,
        id: "s" + index,
        quantity: "1",
        amount: 40,
        bookValue,
      });
    const row = portfolio(j, month, day).rows[0];
    expect(row.methods?.fifo).toEqual({
      basis: 0,
      realised: 20,
      unrealised: 0,
    });
    expect(row.methods?.average).toEqual(row.methods?.fifo);
    expect(row.result).toBe(20);
  });
  it("переоценивает в валюте с НКД и единым округлением, проверяет дату, источник и правки", () => {
    const j = fixture();
    const quote = { price: 1000, accrued: 1, currency: "USD", fx: "91,126" };
    // 2 × (10 + 0.01) × 91.126 = 1824.34252 RUB
    const amount = 182434;
    expect(
      convertQuote(units(j.items[1].instrument!, "2"), 1000, quote.fx, 1),
    ).toBe(amount);
    const op = {
      ...mark,
      amount,
      investment: { source: "Ручной курс", quote },
    };
    j.ops.push(op);
    expect(portfolio(j, month, day)).toMatchObject({
      value: amount,
      result: 180434,
    });
    expect(
      operationDetails(op, "value", "asset", "", op.date, op.amount, "")
        .investment,
    ).toEqual(op.investment);
    expect(
      operationDetails(op, "value", "asset", "", op.date, op.amount + 1, "")
        .investment,
    ).toEqual({ source: "Вручную" });
    op.amount++;
    expect(() => project(j)).toThrow(/оценку/);
    op.amount--;
    op.investment.source = " ";
    expect(() => project(j)).toThrow(/источник/);
    expect(() => convertQuote(1n, 10, "0")).toThrow();
  });
  it("сохраняет независимые коды выпусков при одинаковом названии и ручном редактировании", () => {
    const j = fixture();
    for (const symbol of ["TEST-11", "TEST-12"]) {
      const customInstrument = manualInstrument("bond", symbol, "Бумага");
      const p = {
        ...j.items[1],
        key: symbol,
        customInstrument,
        instrument: customInstrument.id,
      };
      j.items.push(p);
      expect(positionDetails(p, "3", p.date, 3000)).toMatchObject({
        customInstrument,
        instrument: customInstrument.id,
        quantity: "3",
      });
    }
    expect(
      portfolio(JSON.parse(JSON.stringify(j)), month, day).rows,
    ).toHaveLength(3);
    j.items.push({ ...j.items[2], key: "duplicate" });
    expect(() => project(j)).toThrow(/уже существует/);
    j.items.pop();
    j.items[2].customInstrument!.symbol = "wrong";
    expect(() => project(j)).toThrow(/код/);
    expect(() => manualInstrument("bond", "su26238rmfs4", "Ошибка")).toThrow(
      /каталоге/,
    );
  });
  it.each(Object.keys(categories) as Group[])(
    "проверяет ручной инструмент %s",
    (group) => {
      const j = fixture();
      const customInstrument = manualInstrument(group, "object-1", "Пример");
      Object.assign(j.items[1], {
        customInstrument,
        instrument: customInstrument.id,
      });
      expect(project(j).wealth).toBe(102000);
      if (["stock", "fund", "bond", "cs2"].includes(group))
        expect(() => units(customInstrument.id, "0,5")).toThrow();
      else expect(units(customInstrument.id, "0,5")).toBe(50000000n);
    },
  );
});

it("отмена сделки атомарна, при переносе даты и счёта история расходов сохраняется", () => {
  const j = fixture();
  j.items.push({ ...j.items[0], key: "cash2", name: "Карта" });
  j.ops.push(trade, fee);
  const old = structuredClone(j);
  const edited = { ...trade, date: "2026-04-09", from: "cash2", amount: 4100 };
  expect(reconcileInvestmentEdit(j, trade, edited, () => false)).toBe(false);
  expect(j).toEqual(old);
  expect(() =>
    reconcileInvestmentEdit(j, trade, { ...edited, kind: "sell" }, () => true),
  ).toThrow(/комисси/);
  expect(() =>
    reconcileInvestmentEdit(j, fee, { ...fee, from: "cash2" }, () => true),
  ).toThrow(/сделке/);
  expect(reconcileInvestmentEdit(j, trade, edited, () => true)).toBe(true);
  expect(j.history).toEqual([fee]);
  expect(() => project(j)).toThrow(/связь расхода/);
  j.ops[0] = edited;
  expect(project(j).items.get("cash2")?.balance).toBe(95860);
  expect(cancellationMessage(j, edited)).toContain("комиссии");
  const cancelled = voidOperation(j, edited);
  expect(cancelled.ops.every((o) => o.void)).toBe(true);
  expect(cancelled.history).toHaveLength(3);
  expect(project(cancelled).items.get("cash2")?.balance).toBe(100000);
  expect(portfolio(cancelled, month, day).result).toBe(0);
  expect(j.ops.some((o) => o.void)).toBe(false);
});
