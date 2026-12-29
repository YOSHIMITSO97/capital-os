import { describe, expect, it } from "vitest";
import { blank, project } from "../core/journal";
import { today } from "../core/time";
import { parseCapture } from "./parseCapture";
import { makeRows, stage, commitRows, undo, type Row } from "./model";
import { csvRows, gridOf, parseGrid } from "./statements";
import sample from "./beta054.profile.txt?raw";
import { documentText } from "./localDocuments";

const day = today();
// Synthetic only. Neither this input nor its synthetic amounts enter application code.
const profile = sample.trim().split(/\r?\n/);
const text = (lines: string[], source = "Текст или диктовка") => {
  const t = lines.join("\n");
  return { text: t, source, candidates: parseCapture(t, day) };
};
const txtFile = (lines: string[]) =>
  text([documentText(new TextEncoder().encode(lines.join("\n")))], "Файл");
const positions =
  day + ";LKOH;Акции;10;6200;RUB\n" + day + ";SU26238RMFS4;ОФЗ;20;850;RUB";
const csv = "Дата;Тикер;Класс;Количество;Цена;Валюта\n" + positions;
const broker = {
  text: csv,
  source: "CSV",
  candidates: parseGrid(gridOf(csvRows(csv))!, day),
};
const verify = async (rows: Row[]) => {
  const j = blank();
  expect(rows).toHaveLength(16);
  expect(rows.map((r) => r.amount)).toEqual([
    120000, 165000, 540000, 320000, 0, 24000, 15000, 45000, 17500, 6000, 900,
    40000, 62000, 17000, 899000, 2450000,
  ]);
  expect(rows.map((r) => r.kind)).toEqual([
    "account",
    "salary",
    "loan",
    "loan",
    "card",
    "loan",
    "loan",
    "plan",
    "plan",
    "plan",
    "plan",
    "asset",
    "asset",
    "asset",
    "goal",
    "goal",
  ]);
  expect(rows.every((r) => r.currency === "RUB")).toBe(true);
  expect(rows.some((r) => r.skip || r.conflict)).toBe(false);
  const preview = stage(j, rows);
  expect(j).toEqual(blank());
  expect(preview.projection).toMatchObject({
    wealth: -66000000,
    debt: 89900000,
    assets: 23900000,
    income: 0,
    expenses: 0,
  });
  await expect(commitRows(j, rows)).rejects.toThrow("проверьте");
  const saved = await commitRows(
    j,
    rows.map((r) => ({ ...r, accept: true })),
  );
  expect(saved.items).toHaveLength(9);
  expect(saved.ops).toHaveLength(6);
  expect(saved.goals.map((g) => [g.name, g.target, g.due, g.saved])).toEqual([
    ["Погашение задолженности", 89900000, "2028-12-31", 0],
    ["Формирование капитала", 245000000, "2032-12-31", 0],
  ]);
  expect(
    saved.items
      .filter((p) => p.kind === "debt")
      .map((d) => [d.type, d.rate, d.payment]),
  ).toEqual([
    ["Кредит", 3450, 1966100],
    ["Кредит", 1500, 1090000],
    ["Кредитная карта", 0, 0],
    ["Рассрочка", 0, 200000],
    ["Прочий долг", 0, 0],
  ]);
  const card = saved.items.find((p) => p.type === "Кредитная карта")!;
  expect(card.cardTerms).toMatchObject({ limit: 8500000 });
  expect(card.contract?.graceDays).toBe(60);
  expect(card.cardTerms?.graceEnd).toBeUndefined();
  expect(
    saved.ops
      .filter((o) => o.kind === "income")
      .map((o) => [o.plan, o.date.slice(-2), o.amount, o.shift]),
  ).toEqual([
    [true, "23", 5500000, "earlier"],
    [true, "08", 11000000, "earlier"],
  ]);
  expect(
    saved.ops
      .filter((o) => o.kind === "expense")
      .map((o) => [o.plan, o.amount, o.interval || 1]),
  ).toEqual([
    [true, 4500000, 1],
    [true, 1750000, 1],
    [true, 600000, 3],
    [true, 90000, 1],
  ]);
  expect(
    saved.items
      .filter((p) => p.kind === "asset")
      .map((p) => [p.instrument, p.quantity, p.opening]),
  ).toEqual([
    [undefined, undefined, 4000000],
    ["moex:LKOH", "10", 6200000],
    ["moex:SU26238RMFS4", "20", 1700000],
  ]);
  expect(project(JSON.parse(JSON.stringify(saved)))).toMatchObject({
    wealth: -66000000,
  });
  expect(await undo(saved)).toMatchObject({ items: [], goals: [], ops: [] });
  return saved;
};
describe("Personal beta · первоначальное заполнение", () => {
  it("сверяет один текст с эталоном и повтор всего пакета", async () => {
    const raw = text(profile),
      saved = await verify(await makeRows(blank(), [raw]));
    const replay = await makeRows(saved, [raw]);
    expect(replay.filter((r) => r.duplicate && r.skip)).toHaveLength(16);
    expect(() => stage(saved, replay)).toThrow("Нет выбранных записей");
  });
  it("дополняет пакет последовательными сообщениями", async () => {
    let rows: Row[] = [];
    for (const lines of [
      profile.slice(0, 2),
      profile.slice(2, 7),
      profile.slice(7, 11),
      profile.slice(11),
    ])
      rows = await makeRows(blank(), [text(lines)], rows);
    await verify(rows);
  });
  it("декодирует два TXT и таблицу позиций CSV", async () => {
    await verify(
      await makeRows(blank(), [
        txtFile(profile.slice(0, 12)),
        broker,
        txtFile(profile.slice(14)),
      ]),
    );
  });
  it("объединяет речь после диктовки, TXT, скопированный текст и CSV", async () => {
    await verify(
      await makeRows(blank(), [
        text(profile.slice(0, 2)),
        txtFile(profile.slice(2, 7)),
        text(profile.slice(7, 12), "Фото · OCR · вставка"),
        broker,
        text(profile.slice(14)),
      ]),
    );
  });
  it("разбирает разряды без догадок", () => {
    const examples: [string, number][] = [
      ["сто шестьдесят пять тысяч", 165000],
      ["полтора миллиона", 1500000],
      ["двадцать три с половиной тысячи", 23500],
      ["165к", 165000],
      ["1,3 миллиона", 1300000],
      ["2 миллиона 450 тысяч", 2450000],
      ["девятнадцать тысяч шестьсот шестьдесят один", 19661],
    ];
    for (const [x, total] of examples)
      expect(parseCapture("Остаток кредита " + x, day)[0].amount, x).toBe(
        total,
      );
    const bad = parseCapture(
      "Остаток кредита миллион двести пятьдесят",
      day,
    )[0];
    expect(bad.amount).toBeUndefined();
    expect(bad.issues.join("")).toContain("разряд");
  });
});

describe("Capture · выписки, условия и план", () => {
  it("связывает подпись и значение из отдельных строк снимка без вычисления срока льготы", async () => {
    const lines = [
      "Альфа-Банк",
      "Кредитная карта",
      "Общий кредитный лимит",
      "85 000 ₽",
      "Использованный лимит",
      "12000 ₽",
      "Доступный кредитный лимит",
      "73000 ₽",
      "Задолженность",
      "12 000 ₽",
      "Минимальный платёж",
      "1250 ₽",
      "Дата платежа",
      "15.01.2027",
      "Льготный период 60 дней",
      "Для сохранения льготного периода",
      "8 000 ₽",
      "Льготный период до",
      "01.02.2027",
      "Ставка по покупкам 20,5% годовых",
      "Ставка снятия 44%",
    ];
    const list = await makeRows(blank(), [text(lines, "Фото · вставка")]);
    expect(list).toHaveLength(1);
    expect(list[0].fields.availableCredit).toBe("73000");
    expect(list[0].evidence?.method).toBe("PASTED");
    const j = stage(blank(), list);
    expect(j.next.items[0]).toMatchObject({
      opening: 1200000,
      payment: 125000,
      due: "2027-01-15",
      cardTerms: {
        limit: 8500000,
        graceAmount: 800000,
        graceEnd: "2027-02-01",
      },
      contract: {
        graceDays: 60,
        purchaseRate: 2050,
        cashRate: 4400,
        usedLimit: 1200000,
      },
    });
    expect(j.projection.wealth).toBe(-1200000);
  });
  it("разделяет исходную сумму, текущий основной долг, проценты и ПСК", async () => {
    const raw = text([
      "Кредит. Первоначальная сумма кредита 600000 ₽. Текущий основной долг 450000 ₽. Начисленные проценты 5000 ₽. Ставка 18%. ПСК 20%. Ежемесячный платёж 10000 рублей. Дата следующего платежа 15.01.2027.",
    ]);
    const rows = await makeRows(blank(), [raw]);
    expect(rows).toHaveLength(1);
    const j = stage(blank(), rows);
    expect(j.projection.debt).toBe(45500000);
    expect(j.next.items[0]).toMatchObject({
      opening: 45000000,
      rate: 1800,
      contract: { original: 60000000, fullCost: 2000, initialInterest: 500000 },
    });
    const incomplete = text([
      "Кредитная карта, задолженность 12000 рублей, начисленные проценты 500 ₽",
    ]);
    expect(incomplete.candidates[0].amount).toBeUndefined();
  });
  it("сопоставляет колонки CSV по кредитной карте и не вычисляет задолженность из лимита", () => {
    const grid = gridOf(
      csvRows(
        "Дата;Кредитный лимит;Использованный лимит;Льготный период в днях;Ставка за снятие;Ставка по покупкам;Валюта\n" +
          day +
          ";85000;12000;60;44%;20,5%;RUB",
      ),
    );
    const [card] = parseGrid(grid!, day);
    expect(card.fields).toMatchObject({
      limit: "85000",
      usedLimit: "12000",
      cashRate: "44",
      purchaseRate: "20.5",
      graceDays: "60",
    });
    expect(card.amount).toBeUndefined();
  });
  it("разрешает пару дней только при наличии признака аванса, блокирует пересечение планов", async () => {
    const [unclear] = parseCapture(
      "Зарплата 165 тысяч рублей. Выплаты 8 и 23 числа.",
      day,
    );
    expect(unclear.fields.payDay).toBeUndefined();
    expect(unclear.issues.join("")).toContain("день аванса");
    const salary =
      "Зарплата 165 тысяч рублей. Выплаты 8 и 23 числа. Аванс 23 числа 55000 рублей.";
    const rows = await makeRows(blank(), [text([profile[0], salary])]);
    expect(rows[1].fields).toMatchObject({
      payDay: "8",
      advanceDay: "23",
      advanceAmount: "55000",
    });
    const j = stage(blank(), rows).next;
    const second = await makeRows(j, [text(["Зарплата 165к рублей 8 числа."])]);
    expect(() => stage(j, second)).toThrow("пересекающийся план");
  });
});
it("не переносит сумму до удержаний в прогноз и не принимает спорные ставки", async () => {
  const rows = await makeRows(blank(), [
    text([profile[0], "Зарплата 210000 рублей до удержаний 8 числа."]),
  ]);
  expect(rows[1].amount).toBeUndefined();
  expect(rows[1].fields.before).toBe("210000");
  rows[1].amount = 180000;
  const next = stage(blank(), rows).next;
  expect(next.ops[0].payroll).toMatchObject({
    monthly: 18000000,
    before: 21000000,
    withheld: 3000000,
  });
  const conflict = await makeRows(blank(), [
    text(["Кредит 500000 рублей. Ставка 15%. Ставка 20%."]),
  ]);
  expect(() => stage(blank(), conflict)).toThrow("спорных полях");
});
