import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { blank, project } from "../core/journal";
import { parseCapture } from "./parseCapture";
import { csvRows, gridOf, parseGrid } from "./statements";
import {
  commitReady,
  commitRows,
  makeRows,
  partitionRows,
  stage,
  undo,
} from "./model";

// Entirely synthetic, including the organisations, contacts and payment series.
const example = `Обязательства (остаток / ставка / платёж / число):

Банк Архипелаг кредитка — 7280 / 8,17% / 230 / 12
Банк Архипелаг — 12790 / 5% / 390 / 9
Банк Архипелаг — 550 / 1% / 211 / 9
КБЗ7 — 880 / 7,5% / 30 / 11 (уточнить)
КБЗ8 — 930 / 2% / 78 / 11
КБЗ9 — 672 / 0% / 40 / 11
КБЗ10 — 443 / 7,5% / 31 / 11
Банк Архипелаг — 12790 / 6% / 390 / 9
Банк Склон — 1050 / 3,60% / 48 / 25
Роман — 2850 / 0% / 100 / 7
Павел — 2290 / 0% / 400 / 17

Мир Сплит 0%: январь обеспечен, 02.03 —
784,79 ₽, апрель–сентябрь по 602 ₽ 2-го числа.

Банк Альбатрос кредитка: лимит 40000 ₽, грейс 90 дней,
снятие до 7500 ₽/мес., ставка 52%.
Задолженность погашена.

Банк Север и долг Роме 700 ₽ погашены.

Расходы на жизнь: 53000 ₽/мес.

Инвестиции CS2: ~21000 ₽.`;
const day = "2028-12-27";
const input = (text = example, date = day) => ({
  text,
  source: "Текст или диктовка",
  candidates: parseCapture(text, date),
});

describe("Capture · mixed input", () => {
  it("blocks invalid edits and mixed currencies even with an explicit approval", async () => {
    const [row, mixed] = await makeRows(blank(), [
      input(
        "Займы (остаток / ставка / платёж / число)\nБанк Май — 780 / 3% / 79 / 4\nБанк Июнь — 333 EUR / 0% / 12 ₽ / 7",
      ),
    ]);
    const edits: Record<string, string>[] = [
      { dueDay: "55" },
      { rate: "abc" },
      { payment: "?" },
    ];
    for (const edit of edits) {
      expect(() =>
        stage(blank(), [
          { ...row, accept: true, fields: { ...row.fields, ...edit } },
        ]),
      ).toThrow();
    }
    expect(() => stage(blank(), [{ ...mixed, accept: true }])).toThrow();
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(day + "T09:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("inherits the header, preserves suffixes, interest, payment, personal loans and review flags", () => {
    const { candidates } = input();
    expect(candidates).toHaveLength(17);
    const table = candidates.filter((c) => c.fields.table === "debt");
    expect(table).toHaveLength(11);
    expect(table.reduce((sum, c) => sum + c.amount!, 0)).toBe(42525);
    expect(table.reduce((sum, c) => sum + Number(c.fields.payment), 0)).toBe(
      1948,
    );
    expect(table[0]).toMatchObject({
      kind: "card",
      amount: 7280,
      fields: {
        rate: "8.17",
        payment: "230",
        dueDay: "12",
        dueDate: "2029-01-12",
      },
    });
    expect(table[0].fields.limit).toBeUndefined();
    expect(table.slice(3, 7).map((c) => c.title)).toEqual([
      "КБЗ7",
      "КБЗ8",
      "КБЗ9",
      "КБЗ10",
    ]);
    expect(table.filter((c) => c.issues.length)).toEqual([table[3]]);
    expect(table[3].fields.dueDay).toBe("11");
    expect(
      table.slice(-2).every((c) => c.fields.debtType === "Прочий долг"),
    ).toBe(true);
    const [schedule, card, bank, contact, plan, asset] = candidates.slice(-6);
    expect(schedule).toMatchObject({
      kind: "plan",
      title: "Мир Сплит",
      amount: 4396.79,
      fields: {
        debtType: "Рассрочка",
        rate: "0",
        fundedMonth: "2029-01",
        inferredYear: "true",
      },
    });
    expect(schedule.schedule).toEqual(
      Array.from({ length: 7 }, (_, i) => ({
        date: "2029-0" + (3 + i) + "-02",
        amount: i ? 602 : 784.79,
      })),
    );
    expect(card).toMatchObject({
      kind: "card",
      amount: 0,
      fields: {
        limit: "40000",
        cashLimit: "7500",
        graceDays: "90",
        rate: "52",
      },
    });
    expect(card.fields.graceEnd).toBeUndefined();
    expect(bank.fields.status).toBe("Погашено");
    expect(bank.amount).toBeUndefined();
    expect(contact).toMatchObject({
      amount: 700,
      fields: { status: "Погашено" },
    });
    expect(contact.issues.join(" ")).toContain("Похожее имя");
    expect(plan).toMatchObject({
      kind: "plan",
      amount: 53000,
      fields: { monthly: "true" },
    });
    expect(asset).toMatchObject({
      kind: "asset",
      amount: 21000,
      estimated: true,
      fields: { assetClass: "cs2" },
    });
  });

  it("posts only ready entries in one batch, keeps a review draft and blocks replay after reopening", async () => {
    const j = blank(),
      rows = await makeRows(j, [input()]);
    const { ready, review, reasons } = partitionRows(j, rows);
    expect(ready).toHaveLength(12);
    expect(review.map((r) => rows.indexOf(r))).toEqual([3, 11, 14, 15, 16]);
    expect(Object.keys(reasons)).toHaveLength(5);
    const before = stage(j, ready);
    expect(j).toEqual(blank());
    const saved = await commitReady(j, rows);
    const restored = JSON.parse(JSON.stringify(saved));
    expect(project(restored).wealth).toBe(before.projection.wealth);
    expect(project(restored).wealth).toBe(-(42525 - 880) * 100);
    expect(saved.ops).toHaveLength(0);
    expect(saved.capture?.draft?.map((r) => r.id)).toEqual(
      review.map((r) => r.id),
    );
    expect(saved.capture?.draft?.every((r) => !r.snippet && !r.original)).toBe(
      true,
    );
    expect(saved.capture?.entries[0].rows).toHaveLength(12);
    expect(saved.items).toHaveLength(11);
    expect(
      saved.items.filter((p) => p.name === "Банк Архипелаг").map((p) => p.rate),
    ).toEqual([500, 100, 600]);
    expect(
      saved.items.find((p) => p.name === "Банк Альбатрос кредитка"),
    ).toMatchObject({
      opening: 0,
      cardTerms: { limit: 4000000 },
      contract: { graceDays: 90, cashTerms: "Снятие до 7500 ₽ в месяц" },
    });
    const replay = await makeRows(restored, [input()], restored.capture.draft);
    expect(replay.slice(-17).every((r) => r.skip && r.duplicate)).toBe(true);
    expect(partitionRows(restored, replay).ready).toHaveLength(0);
    await expect(commitReady(restored, replay)).rejects.toThrow();
    const undoJournal = await undo(restored);
    expect(project(undoJournal).wealth).toBe(0);
    expect(undoJournal.capture?.draft).toHaveLength(5);
  });

  it("posts an explicitly reviewed schedule as planned payments, without changing today's cash", async () => {
    const j = blank();
    const rows = await makeRows(j, [input("Наличные 9900 ₽"), input()]);
    const approvals = rows.map((r) => ({ ...r, accept: true }));
    const { review, reasons } = partitionRows(j, approvals);
    expect(review.map((r) => reasons[r.id])).toEqual([]);
    const saved = await commitRows(j, approvals);
    expect(project(saved).wealth).toBe((9900 + 21000 - 42525) * 100);
    expect(saved.ops).toHaveLength(8);
    expect(saved.ops.every((o) => o.plan && o.kind === "expense")).toBe(true);
    const once = saved.ops.filter((o) => !o.regular);
    expect(once.map((o) => o.date)).toEqual(
      rows.find((r) => r.schedule)!.schedule!.map((x) => x.date),
    );
    expect(once.reduce((sum, o) => sum + o.amount, 0)).toBe(439679);
    expect(saved.ops.filter((o) => o.regular).map((o) => o.amount)).toEqual([
      5300000,
    ]);
    expect(saved.capture?.draft).toBeUndefined();
    const replay = await makeRows(saved, [input()]);
    expect(replay.every((r) => r.duplicate && r.skip)).toBe(true);
    const changed = approvals.map((r) =>
      r.schedule ? { ...r, amount: 1 } : r,
    );
    await expect(commitRows(j, changed)).rejects.toThrow(/графиком/);
    expect(j).toEqual(blank());
  });

  it.each([" / ", " — ", " – ", " - ", ";", "|", "\t", "   ", ", "])(
    "reads reordered columns and decimal commas with %j",
    (sep) => {
      const title = ["Банк", "Платёж", "Число", "Остаток", "Ставка"].join(sep);
      const values = [
        "Банк Попутный",
        "177,45",
        "16",
        "12 789,55",
        "4,25%",
      ].join(sep);
      const single = parseCapture(title + "\n" + values, day);
      expect(single).toHaveLength(1);
      expect(single[0]).toMatchObject({
        kind: "loan",
        title: "Банк Попутный",
        amount: 12789.55,
        fields: { payment: "177.45", rate: "4.25", dueDay: "16" },
      });
    },
  );
  it("reads wrapped cells, amount separators, date, and foreign currencies without posting them as rubles", async () => {
    const text =
      "Кредиты\nБанк | Остаток | Дата платежа | Платёж | Ставка | Валюта\nБанк Февраль\n2 340,50\n23.01.2029\n133,20\n5,6%\nEUR";
    const rows = await makeRows(blank(), [input(text)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "loan",
      currency: "EUR",
      amount: 2340.5,
      fields: {
        payment: "133.2",
        dueDay: "23",
        dueDate: "2029-01-23",
        rate: "5.6",
      },
    });
    expect(partitionRows(blank(), rows).ready).toHaveLength(0);
    await expect(
      commitRows(blank(), [{ ...rows[0], accept: true }]),
    ).rejects.toThrow(/рублях/);
  });
  it("shares the debt column mapping with CSV and imported spreadsheet rows", () => {
    const rows = csvRows(
      "Банк;Платёж;Число;Остаток;Ставка;Статус\nБанк Муза;198,32;16;2900;4,82%;активен\nМария;103;12;1920;0%;погашено",
    );
    const grid = gridOf(rows)!;
    expect(grid.map).toEqual([
      "title",
      "payment",
      "dueDay",
      "principal",
      "rate",
      "debtStatus",
    ]);
    const [loan, history] = parseGrid(grid, day);
    expect(loan).toMatchObject({
      kind: "loan",
      amount: 2900,
      fields: { table: "debt", rate: "4.82", payment: "198.32", dueDay: "16" },
    });
    expect(history.fields.status).toBe("Погашено");
    expect(history.fields.table).toBeUndefined();
    rows[1][4] = "0.0482";
    expect(
      parseGrid(gridOf(rows, true)!, day)[0].issues.length,
    ).toBeGreaterThan(0);
  });
  it("keeps section context across wrapped headings and separates already paid loans", () => {
    const rows = parseCapture(
      "Погашенные обязательства\nБанк\nСтавка\nОстаток\nЧисло\nБанк Круг\n2,25%\n3000\n2\nРегулярные расходы\nПродукты 14500 ₽/мес.",
      day,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      kind: "loan",
      fields: { status: "Погашено", rate: "2.25" },
    });
    expect(rows[1]).toMatchObject({
      kind: "plan",
      fields: { monthly: "true" },
    });
  });

  it("flags two identical products within one table, never auto-merges them, and recognises reordered replay", async () => {
    const title = "Кредиты (остаток / ставка / платёж / число):";
    const first = "Банк Юпитер — 7077 / 3,04% / 130 / 16";
    const second = "Банк Юпитер — 7077 / 7,04% / 130 / 16";
    const j = blank(),
      rows = await makeRows(j, [
        input([title, first, first, second].join("\n")),
      ]);
    expect(rows).toHaveLength(3);
    expect(rows[1].conflict).toBeTruthy();
    expect(rows[1].skip).toBe(false);
    expect(partitionRows(j, rows).review).toEqual([rows[1]]);
    const saved = await commitReady(j, rows);
    expect(saved.items).toHaveLength(2);
    const replay = await makeRows(saved, [
      input([title, second, first].join("\n"), "2029-02-01"),
    ]);
    expect(replay.every((r) => r.duplicate)).toBe(true);
  });

  it("does not discharge debt or create fictitious transactions for a similarly named historical notice", async () => {
    const j = blank(),
      rows = await makeRows(j, [
        input(
          "Личные долги (остаток / ставка / платёж / число)\nВасилий — 501 / 0% / 100 / 7",
        ),
      ]);
    const saved = await commitReady(j, rows);
    const [history] = await makeRows(saved, [
      input("Долг Васе 123 ₽ погашен."),
    ]);
    expect(history.conflict).toBeTruthy();
    expect(partitionRows(saved, [history]).ready).toHaveLength(0);
    const accepted = await commitReady(saved, [{ ...history, accept: true }]);
    expect(accepted.items).toEqual(saved.items);
    expect(accepted.ops).toHaveLength(0);
    expect(project(accepted).wealth).toBe(-50100);
  });

  it("keeps a failed operation as a draft without dropping its new account link", async () => {
    const j = blank(),
      rows = await makeRows(j, [
        input("Наличные 122 ₽\nОбед 733 ₽\nПремия 100 ₽"),
      ]);
    const result = await commitReady(j, rows);
    expect(result.capture?.draft?.find((r) => r.amount === 733)?.from).toBe(
      result.items[0].key,
    );
    expect(result.ops.every((o) => o.amount !== 73300)).toBe(true);
  });

  it("does not force a missing column, invalid day or conflicting debt into the ledger", async () => {
    const doc = input(
      "Займы (остаток / ставка / платёж / число)\nБанк Май — 780 / 3% / 79\nБанк Июнь — 333 / 0% / 12 / 32\nБанк Тест кредитка: лимит 7200 ₽, долг 100 ₽. Задолженность погашена.",
    );
    expect(doc.candidates).toHaveLength(3);
    expect(doc.candidates.every((c) => c.issues.length)).toBe(true);
    const rows = await makeRows(blank(), [doc]);
    expect(partitionRows(blank(), rows).ready).toHaveLength(0);
  });
});
