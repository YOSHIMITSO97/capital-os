import { manualInstrument } from "../core/instruments";
import { portfolio } from "../core/portfolio";
import { test, expect, beforeEach, afterEach, vi } from "vitest";
import { blank, project } from "../core/journal";
import {
  makeRows,
  partitionRows,
  commitRows,
  commitReady,
  undo,
} from "./model";
import { changeScheduleYear, reviseSchedule } from "./editSchedule";
import { parseCapture } from "./parseCapture";

const day = "2028-01-21";
const doc = (text: string) => ({
  text,
  source: "Текст или диктовка",
  candidates: parseCapture(text, day),
});
const example = `Кредитор | Платёж | Ставка | Остаток | Число
Банк Еловый | 410 | 7,85% | 5200 | 29
Банк Еловый | 280 | 9% | 3100 | 3
Мария | 100 | 0% | 500 | 21

Рассрочка 0%:
03.03 — 1200,29 ₽,
апрель–июнь по 400 ₽ третьего числа.

Кредитная карта:
лимит 25000 ₽, льготный период 42 дня.
Задолженность погашена.
Закрытый кредит 1100 ₽ погашен.

Расходы на жизнь 3700 ₽ в месяц.
Интернет 234 ₽ четвёртого числа.
Мобильная связь 190 ₽ двадцать второго числа.
Инвестиции CS2 около 8700 ₽.`;
const account = () => {
  const j = blank();
  j.items.push({
    key: "cash",
    kind: "account",
    type: "Наличные",
    name: "Счёт",
    opening: 1000000,
    date: "2027-01-21",
    rate: 0,
    due: "",
    term: 0,
    payment: 0,
    archived: false,
  });
  return j;
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(day + "T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

test("раздельные планы, одобрение всей пачки, повтор и отмена", async () => {
  const j = account();
  const rows = await makeRows(j, [doc(example)]);
  expect(rows).toHaveLength(10);
  expect(
    rows.filter((r) => r.title === "Банк Еловый").map((r) => r.amount),
  ).toEqual([5200, 3100]);
  const schedule = rows.find((r) => r.schedule)!;
  expect(schedule.amount).toBe(2400.29);
  expect(schedule.schedule?.map((p) => p.date)).toEqual([
    "2028-03-03",
    "2028-04-03",
    "2028-05-03",
    "2028-06-03",
  ]);
  const reviewed = rows.map((r) => ({ ...r, accept: true }));
  expect(partitionRows(j, rows).review).toContain(schedule);
  expect(partitionRows(j, reviewed).ready).toHaveLength(10);
  const saved = await commitReady(j, reviewed);
  expect(saved.ops.every((o) => o.plan && o.kind === "expense")).toBe(true);
  expect(
    saved.ops
      .filter((o) => o.regular)
      .map((o) => [o.category, o.amount, o.date]),
  ).toEqual([
    ["Расходы на жизнь", 370000, "2028-01-21"],
    ["Мобильная связь", 19000, "2028-01-22"],
    ["Интернет", 23400, "2028-02-04"],
  ]);
  expect(project(saved)).toMatchObject({
    wealth: 990000,
    debt: 880000,
    liquid: 1000000,
    expenses: 0,
  });
  expect(saved.items.find((i) => i.type === "Кредитная карта")).toMatchObject({
    opening: 0,
    cardTerms: { limit: 2500000 },
    contract: { graceDays: 42 },
  });
  expect(saved.items.find((i) => i.kind === "asset")).toMatchObject({
    opening: 870000,
    valuation: { source: "CAPITAL Capture", approximate: true },
  });
  const replay = await makeRows(saved, [doc(example)]);
  expect(replay.every((r) => r.duplicate && r.skip)).toBe(true);
  await expect(commitReady(saved, replay)).rejects.toThrow();
  const reversed = await undo(JSON.parse(JSON.stringify(saved)));
  expect(reversed.ops).toEqual([]);
  expect(reversed.items).toEqual(j.items);
  expect(
    (await makeRows(reversed, [doc(example)])).some((r) => r.duplicate),
  ).toBe(false);
});
test("индивидуальный график долга 0% только после подтверждения, год и суммы редактируются", async () => {
  const j = account();
  const [row] = await makeRows(j, [
    doc(
      "Рассрочка 0%:\n03.12 — 250 ₽,\nянварь–март по 100 ₽ двадцать первого числа.",
    ),
  ]);
  const shifted = { ...row, ...changeScheduleYear(row, 2030) };
  expect(shifted.schedule!.map((p) => p.date)).toEqual([
    "2030-12-03",
    "2031-01-21",
    "2031-02-21",
    "2031-03-21",
  ]);
  const edit = {
    ...shifted,
    ...reviseSchedule(
      shifted,
      shifted.schedule!.map((p, i) => (i ? p : { ...p, amount: 225.75 })),
    ),
  };
  edit.fields.scheduleDebt = "true";
  await expect(commitRows(j, [edit])).rejects.toThrow();
  const saved = await commitRows(j, [{ ...edit, accept: true }]);
  expect(project(saved)).toMatchObject({
    debt: 52575,
    liquid: 1000000,
    wealth: 947425,
  });
  expect(saved.ops).toHaveLength(4);
  expect(
    saved.ops.every((o) => o.plan && o.kind === "payment" && o.to === edit.id),
  ).toBe(true);
  expect(saved.ops.reduce((n, o) => n + o.amount, 0)).toBe(52575);
  expect((await undo(saved)).items).toEqual(j.items);
  await expect(
    commitRows(j, [
      { ...edit, accept: true, fields: { ...edit.fields, rate: "8" } },
    ]),
  ).rejects.toThrow(/0%/);
});
test("явно оплаченная услуга не становится регулярным планом", () => {
  const [paid] = parseCapture("Оплатил интернет 700 ₽ пятого числа.", day);
  expect(paid.kind).toBe("expense");
  expect(paid.fields.monthly).toBeUndefined();
});
test("невалидное дополнительное денежное поле нельзя подтвердить", async () => {
  const j = account();
  const [row] = await makeRows(j, [doc("Инвестиции CS2 около 8300 ₽.")]);
  row.fields.price = "invalid:1.123.21";
  await expect(commitRows(j, [{ ...row, accept: true }])).rejects.toThrow(
    /суммы/,
  );
});

test("связывает сделку с ручным выпуском и чистую выплату с инструментом только по выбору", async () => {
  const j = account();
  const customInstrument = manualInstrument("bond", "TEST7", "Тестовый выпуск");
  j.items.push({
    key: "bond",
    kind: "asset",
    type: "Инвестиции",
    instrument: customInstrument.id,
    customInstrument,
    quantity: "2",
    opening: 200000,
    name: "Бумага",
    date: day,
    rate: 0,
    due: "",
    payment: 0,
    term: 0,
    archived: false,
  });
  const rows = await makeRows(j, [
    {
      text: "запись",
      source: "Таблица",
      candidates: [
        {
          kind: "buy",
          title: "Покупка",
          amount: 1100,
          currency: "RUB",
          date: day,
          fields: { ticker: "TEST7", quantity: "1", fee: "4" },
          issues: [],
          snippet: "",
        },
        {
          kind: "income",
          title: "Купон",
          amount: 87,
          currency: "RUB",
          date: day,
          fields: { incomeType: "Купон" },
          issues: [],
          snippet: "",
        },
      ],
    },
  ]);
  expect(rows[0].to).toBe("bond");
  expect(rows[1].to).toBe("");
  rows[1].to = "bond";
  rows[1].fields.withheld = "13";
  const saved = await commitRows(
    j,
    rows.map((r) => ({ ...r, accept: true })),
  );
  expect(project(saved).wealth).toBe(1208300);
  expect(portfolio(saved, day.slice(0, 7), day).rows[0]).toMatchObject({
    income: 8700,
    fees: 400,
    withheld: 1300,
    result: 8300,
  });
});
