import { describe, expect, it } from "vitest";
import { blank, project, type Journal } from "../core/journal";
import { today } from "../core/time";
import { commitRows, makeRows, partitionRows, undo } from "./model";
import { parseCapture, type Candidate } from "./parseCapture";
import { csvRows, gridOf, parseGrid } from "./statements";

const date = "2024-01-02";
const candidate = (
  kind: Candidate["kind"],
  amount: number,
  fields: Record<string, string> = {},
): Candidate => ({
  kind,
  title: "Тест " + kind,
  date,
  currency: "RUB",
  amount,
  fields,
  issues: [],
  snippet: "",
});
const read = (j: Journal, ...candidates: Candidate[]) =>
  makeRows(j, [{ text: "", source: "CSV", candidates }]);
const parse = (csv: string) => parseGrid(gridOf(csvRows(csv))!, today())[0];
async function opened(...other: Candidate[]) {
  const j = blank();
  return commitRows(j, await read(j, candidate("account", 10000), ...other));
}

describe("Capture · consistent financial identifiers", () => {
  it.each<Record<string, string>>([
    { ticker: "LKOH", isin: "SU26238RMFS4" },
    { ticker: "LKOH", isin: "RU0000000000" },
    { ticker: "SU26238RMFS4", issue: "26240" },
  ])("does not discard a second identifier %o", async (fields) => {
    const j = blank();
    const [row] = await read(
      j,
      candidate("asset", 240, { quantity: "2", ...fields }),
    );
    expect(row.conflict).toMatch(/ISIN/);
    await expect(commitRows(j, [{ ...row, accept: true }])).rejects.toThrow(
      /ISIN/,
    );
  });

  it("rechecks identifiers at posting and never selects a conflicting trade or mark", async () => {
    const fields = {
      ticker: "SU26238RMFS4",
      isin: "SU26238RMFS4",
      issue: "26238",
      quantity: "2",
    };
    const j = await opened(candidate("asset", 240, fields));
    const bond = j.items.find((p) => p.kind === "asset")!;
    expect(bond.instrument).toBe("moex:SU26238RMFS4");
    const wrong = { ...fields, isin: "SU26240RMFS0" };
    const [buy, mark, edited] = await read(
      j,
      candidate("buy", 240, wrong),
      candidate("asset", 340, wrong),
      candidate("buy", 240, fields),
    );
    expect(buy.to).toBe("");
    expect(mark.target).toBe("");
    expect(edited.to).toBe(bond.key);
    await expect(
      commitRows(j, [{ ...edited, fields: wrong, accept: true }]),
    ).rejects.toThrow(/ISIN/);
  });
});

describe("Capture · statement units", () => {
  it.each([
    "Списание;Валюта\n10 USD;RUB",
    "Зачисление;Валюта\n€12;RUB",
    "Сумма;Валюта\n-20 CNY;RUB",
    "Сумма;Валюта\n-20;баллы",
    "Сумма;Валюта\n-20 USD ₽;RUB",
    "Тикер;Количество;Цена;Валюта\nLKOH;2;100 USD;RUB",
    "Тикер;Количество;Цена;Валюта;Комиссия\nLKOH;2;120;RUB;1 USD",
  ])("blocks unresolved units even after general approval %s", async (cells) => {
    const j = await opened();
    const [row] = await read(
      j,
      parse("Дата;" + cells.replace("\n", "\n" + date + ";")),
    );
    expect(row.fields.conflict_currency).toBeTruthy();
    await expect(commitRows(j, [{ ...row, accept: true }])).rejects.toThrow(
      /спорных полях|валют/,
    );
  });

  it("does not turn unresolved denomination details into rubles", async () => {
    const j = await opened();
    const [row] = await read(
      j,
      parse("Дата;Списание;Валюта\n2024-01-02;10 USD;RUB"),
    );
    // The conflict editor can move the selected text into structured details.
    const currency = row.fields.conflict_currency;
    const edited = { ...row, fields: { currency }, accept: true };
    await expect(commitRows(j, [edited])).rejects.toThrow(/валют/);
    const rubles = { ...edited, fields: { currency: "RUB" } };
    expect(project(await commitRows(j, [rubles])).wealth).toBe(999000);
  });

  it("keeps explicit foreign units and does not infer rubles from a missing code", async () => {
    const j = await opened();
    const [fx, missing, invalid, future] = await read(
      j,
      parse("Дата;Списание\n2024-01-02;10 USD"),
      parse("Дата;Списание\n2024-01-02;11"),
      parse("Дата;Списание;Валюта\n31.02.2024;12;RUB"),
      parse("Дата;Списание;Валюта\n2099-01-01;13;RUB"),
    );
    expect(fx.currency).toBe("USD");
    expect(missing.currency).toBeUndefined();
    expect(invalid.issues).toContain("Уточните дату операции");
    expect(partitionRows(j, [fx, missing, invalid, future]).ready).toEqual([]);
    await expect(commitRows(j, [{ ...fx, accept: true }])).rejects.toThrow(/валют/);
    await expect(commitRows(j, [{ ...future, accept: true }])).rejects.toThrow(/дату/);
  });

  it("requires correction of an impossible statement date instead of posting today", async () => {
    const j = await opened();
    const [row] = await read(
      j,
      parse("Дата;Списание;Валюта\n31.02.2024;12;RUB"),
    );
    await expect(commitRows(j, [{ ...row, accept: true }])).rejects.toThrow(/дату/);
    const corrected = await commitRows(j, [
      { ...row, date: "2024-02-29", accept: true },
    ]);
    expect(corrected.ops[0]).toMatchObject({ date: "2024-02-29", amount: 1200 });
  });

  it.each([
    "Обед 100 USD ₽",
    "Займы (остаток / ставка / платёж / число)\nБанк Май — 333 EUR ₽ / 0% / 12 / 7",
    "Займы (остаток ₽ / ставка / платёж USD / число)\nБанк Май — 333 / 0% / 12 / 7",
  ])("detects mixed currency even in one cell or header %s", async (text) => {
    const j = await opened();
    const [row] = await read(j, ...parseCapture(text, today()));
    expect(row.fields.conflict_currency).toBeTruthy();
    await expect(commitRows(j, [{ ...row, accept: true }])).rejects.toThrow(/спорных полях/);
  });

  it("does not join two amounts separated by a currency sign", () => {
    expect(parse("Дата;Списание;Валюта\n2024-01-02;10₽20;RUB").amount).toBeUndefined();
  });

  it("never converts percentages in debit or credit columns to money", () => {
    for (const column of ["Списание", "Зачисление"])
      expect(parse("Дата;" + column + ";Валюта\n2024-01-02;13%;RUB").amount).toBeUndefined();
  });

  it("keeps an explicit ruble debit to the kopeck", async () => {
    const j = await opened();
    const [row] = await read(
      j,
      parse("Дата;Списание;Валюта\n2024-01-02;10,19 ₽;RUB"),
    );
    expect(project(await commitRows(j, [row])).wealth).toBe(998981);
  });
});

describe("Capture · replay after correction", () => {
  it("shows a changed payment term on the same account as a conflict", async () => {
    const j = await opened();
    const payment = (early: string) =>
      candidate("payment", 40, { early, externalId: "test-payment" });
    const [, revised] = await read(j, payment("false"), payment("true"));
    expect(revised.skip).toBe(false);
    expect(revised.conflict).toMatch(/ID операции/);
  });

  it("distinguishes corrected and reverted facts without a second debit", async () => {
    const j = await opened();
    const source = candidate("expense", 120, { externalId: "test-debit" });
    const [row] = await read(j, source);
    const saved = await commitRows(j, [{ ...row, amount: 125, accept: true }]);
    expect(project(saved).wealth).toBe(987500);
    const [retry] = await read(saved, source);
    expect(retry).toMatchObject({ skip: false, duplicate: false });
    expect(retry.conflict).toMatch(/ID операции/);
    await expect(commitRows(saved, [{ ...retry, accept: true }])).rejects.toThrow(
      /Повтор источника|ID операции/,
    );
    const reversed = await undo(saved);
    expect(project(reversed).wealth).toBe(1000000);
    const replay = await commitRows(reversed, await read(reversed, source));
    expect(project(replay).wealth).toBe(988000);
    const [again] = await read(replay, source);
    expect(again).toMatchObject({ skip: true, duplicate: true });
  });
});
