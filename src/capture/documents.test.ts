import { describe, it, expect } from "vitest";
import {
  documentText,
  checkedLength,
  kindOf,
  fileBytes,
} from "./localDocuments";
import { csvRows, gridOf, parseGrid, xlsxRows } from "./statements";
const parse = (s: string) => parseGrid(gridOf(csvRows(s))!, "2026-12-29");

describe("Capture · локальные выписки", () => {
  it("поддерживает TSV, дробные значения, кавычки и разные форматы дат", () => {
    const [a, b] = parse(
      'Дата\tОписание\tДебет\tКредит\tВалюта\n03/12/2026\t"Кофе; выпечка"\t1 320,34\t\tRUB\n2026-12-25 16:00\t"Спорт ""фонд"""\t\t2,125.78\tEUR',
    );
    expect(a).toMatchObject({
      kind: "expense",
      amount: 1320.34,
      date: "2026-12-03",
      title: "Кофе; выпечка",
      currency: "RUB",
    });
    expect(b).toMatchObject({
      kind: "income",
      amount: 2125.78,
      date: "2026-12-25",
      title: 'Спорт "фонд"',
      currency: "EUR",
    });
  });
  it("не превращает возвраты, переводы, выдачу кредита и будущие записи в текущий доход", () => {
    const rows = parse(
      "Дата;Описание;Сумма;Валюта\n01.10.2026;Возврат покупки;+900;RUB\n01.10.2026;Перевод;-750;RUB\n01.10.2026;Выдача кредита;+20000;RUB\n01.01.2027;Аренда;-40000;RUB",
    );
    expect(rows.map((r) => r.kind)).toEqual([
      "other",
      "transfer",
      "other",
      "expense",
    ]);
    expect(rows.every((r) => r.issues.length)).toBe(true);
  });
  it("различает задолженность, доступный кредит, льготный период и ноль", () => {
    const [a, b] = parse(
      "Дата;Кредитный лимит;Доступный кредит;Задолженность карты;Льготный период до;Валюта\n01.12.2026;100000;100000;0;23.01.2027;RUB\n01.12.2026;100000;30000;;;RUB",
    );
    expect(a).toMatchObject({
      kind: "card",
      amount: 0,
      fields: {
        availableCredit: "100000",
        limit: "100000",
        graceEnd: "2027-01-23",
      },
    });
    expect(b.amount).toBeUndefined();
    expect(b.issues.length).toBeGreaterThan(0);
  });
  it("не объединяет одинаковые суммы и сохраняет знак остатков", () => {
    const result = parse(
      "Дата;Банк;Остаток на счёте;Валюта\n03.10.2026;Север;-1250,23;USD\n03.10.2026;Юг;-1250,23;USD",
    );
    expect(result.map((r) => [r.fields.bank, r.kind, r.amount])).toEqual([
      ["Север", "account", -1250.23],
      ["Юг", "account", -1250.23],
    ]);
  });
  it("выносит на проверку конфликтующие суммы, знаки и валюты", () => {
    const [a, b, c] = parse(
      "Дата;Описание;Сумма;Дебет;Кредит;Валюта\n31.02.2026;Ошибочная дата;1.456;;;RUB\n03.04.2026;Тест;;40;40;RUB\n01.03.2026;Офис;-80 USD;;;EUR",
    );
    expect(a.date).toBeUndefined();
    expect(a.amount).toBeUndefined();
    expect(b.amount).toBeUndefined();
    expect(c.issues).toContain("Не совпадают валюты");
    expect([a, b, c].every((r) => r.issues.length)).toBe(true);
  });
  it("преобразует лоты и проценты номинала в штуки и рубли без потери точности", () => {
    const [bond] = parse(
      "Дата;Тикер;Класс;Количество лотов;Размер лота;Цена;Номинал;Валюта;НКД;Дата погашения\n12.12.2026;SU26238RMFS4;ОФЗ;2;5;85,12%;1000;RUB;12,56;15.05.2041",
    );
    expect(bond).toMatchObject({
      kind: "asset",
      amount: 8512,
      fields: {
        quantity: "10",
        price: "851.2",
        pricePercent: "85.12",
        calculated: "quantity*price",
        accruedInterest: "12.56",
        maturity: "2041-05-15",
      },
    });
    expect(bond.issues.length).toBeGreaterThan(0);
  });
  it("не подменяет недостающую оценку процентом, а количество бумаг лотами", () => {
    const [bond] = parse(
      "Дата;Тикер;Класс;Количество лотов;Цена;Валюта\n12.12.2026;SU26238RMFS4;ОФЗ;5;85%;RUB",
    );
    expect(bond.amount).toBeUndefined();
    expect(bond.fields.price).toBeUndefined();
    expect(bond.fields.quantity).toBeUndefined();
  });
  it("отклоняет неоднозначный маппинг, повреждённый архив и незакрытые кавычки", () => {
    expect(() => parse("Сумма;Сумма;Валюта\n-15;-14;RUB")).toThrow();
    expect(() => csvRows('Дата;Сумма\n01.05.2026;"12')).toThrow();
    expect(() => xlsxRows(new Uint8Array(30))).toThrow();
    expect(gridOf(csvRows("01.01.2026;100\n01.02.2026;200"))).toBeUndefined();
  });
  it("не включает ненужные реквизиты и исходное имя файла", () => {
    const s =
      "Дата;Описание;Сумма;Валюта;CVV;Номер карты\n22.12.2026;Продукты;-500;RUB;914;4242424242424242";
    const grid = gridOf(csvRows(s))!;
    grid.map[4] = "category";
    const [r] = parseGrid(grid, "2026-12-29");
    expect(JSON.stringify(r)).not.toMatch(/914|42424242/);
    expect(r.fields.last4).toBe("4242");
    expect(kindOf(new File(["ok"], "Иван.csv"))).toBe("CSV");
  });
  it("ограничивает размер входа и различает кодировки", async () => {
    expect(documentText(new Uint8Array([0xd7, 0xe5, 0xea]))).toBe("Чек");
    expect(documentText(new Uint8Array([255, 254, 0x27, 4]))).toBe("Ч");
    expect(() => checkedLength("x".repeat(125001))).toThrow();
    expect(() => documentText(new TextEncoder().encode("<html>"))).toThrow();
    await expect(fileBytes(new File([], "Пустой.csv"))).rejects.toThrow();
  });
});
