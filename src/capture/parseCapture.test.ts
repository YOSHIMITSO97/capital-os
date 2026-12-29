import { describe, it, expect } from "vitest";
import { parseCapture, sanitizeCapture } from "./parseCapture";
import { benchmark } from "./corpus";
const read = (text: string) => parseCapture(text, "2026-12-29");
describe("CAPITAL Capture • локальный разбор", () => {
  it("разделяет график зарплаты, долг, кредитный лимит и планы", () => {
    const rows = read(
      "Моя зарплата 165 тысяч рублей на руки. Аванс приходит 23 числа, зарплата 8 числа. Если дата приходится на выходной, платят раньше. Есть кредит Совкомбанка с остатком 540 тысяч и платежом 19 661 рубль. Кредитная карта Альфа-Банка с лимитом 85 тысяч, задолженность отсутствует. На продукты трачу примерно 45 тысяч в месяц. На жильё 17 500. В инвестициях около 160 тысяч рублей.",
    );
    expect(rows.map((r) => [r.kind, r.amount])).toEqual([
      ["salary", 165000],
      ["loan", 540000],
      ["card", 0],
      ["plan", 45000],
      ["plan", 17500],
      ["asset", 160000],
    ]);
    expect(rows[0].fields).toMatchObject({
      payDay: "8",
      advanceDay: "23",
      weekendShift: "earlier",
      net: "true",
    });
    expect(rows[1].fields.payment).toBe("19661");
    expect(rows[2].fields.limit).toBe("85000");
    expect(rows[5].estimated).toBe(true);
    expect(rows.flatMap((r) => r.issues)).toEqual([]);
  });
  it("не заменяет доступный лимит собственными деньгами и долгом", () => {
    const [x] = read(
      "Кредитная карта. Общий лимит 90000. Доступный кредитный лимит 30000. Минимальный платеж 750. Льготный период до 11.02.2027.",
    );
    expect(x.amount).toBeUndefined();
    expect(x.fields).toMatchObject({
      limit: "90000",
      availableCredit: "30000",
      minPayment: "750",
      graceEnd: "2027-02-11",
    });
    expect(x.issues.length).toBeGreaterThan(0);
    expect(
      read(
        "Кредитка на восемьдесят пять тысяч. По кредитке сейчас ничего не должен.",
      )[0].amount,
    ).toBe(0);
  });
  it("сохраняет уточнение без домысливания разряда", () => {
    const [x] = read(
      "Остаток кредита миллион двести. Каждый месяц плачу девятнадцать тысяч шестьсот.",
    );
    expect(x.fields.payment).toBe("19600");
    expect(x.amount).toBeUndefined();
    expect(x.issues.length).toBeGreaterThan(0);
  });
  it("разбирает отдельные операции, перевод, комиссию и покупку", () => {
    expect(
      read(
        "Продукты 3200, транспорт 500. Купил десять акций Лукойла по 6200.",
      ).map((x) => [x.kind, x.amount]),
    ).toEqual([
      ["expense", 3200],
      ["expense", 500],
      ["buy", 62000],
    ]);
    expect(read("Перевёл 20 тысяч со Сбера на ВТБ")[0].fields).toMatchObject({
      from: "Сбербанк",
      to: "ВТБ",
    });
    expect(
      read("Продал предмет CS2 за 15 тысяч с комиссией 5%")[0],
    ).toMatchObject({
      kind: "sell",
      amount: 15000,
      fields: { feePercent: "5" },
    });
  });
  it("не смешивает лоты, бумаги, проценты от номинала и сумму", () => {
    const [x] = read(
      "ОФЗ 26238, 2 лота, размер лота 10, цена 92,4% от номинала, номинал 1 000 ₽, НКД 12 ₽, погашение 15.05.2041",
    );
    expect(x).toMatchObject({
      kind: "asset",
      amount: 18480,
      fields: {
        quantity: "20",
        pricePercent: "92.4",
        nominal: "1000",
        issue: "26238",
        accruedInterest: "12",
        maturity: "2041-05-15",
      },
    });
    expect(x.issues.length).toBeGreaterThan(0);
    expect(read("ОФЗ 26240, цена 93%")[0].amount).toBeUndefined();
  });
  it("скрывает чувствительные последовательности до разбора", () => {
    for (const s of [
      "пароль sample-secret",
      "одноразовый код 012345",
      "CVC 123",
      "ПИН-код 9172",
      "seed phrase: example words",
      "+7 (900) 000-00-00",
      "4000 0000 0000 0000",
      "a@test.example",
    ]) {
      expect(sanitizeCapture(s)).toContain("[скрыто]");
      expect(sanitizeCapture(s)).not.toContain(s.split(" ").at(-1));
    }
  });
  it("корпус синтетических фраз отслеживает ошибки отдельно от OCR", () => {
    const r = benchmark();
    expect(r.samples).toBe(54);
    expect(r.stats.kind[0]).toBeGreaterThanOrEqual(53);
    expect(r.stats.amount[0]).toBeGreaterThanOrEqual(42);
    expect(r.stats.review[0]).toBe(r.stats.review[1]);
    expect(r.unsafe).toBe(0);
  });
});
it("прикрепляет заголовок банка и дату OCR к одному продукту без автоматического выбора организации", () => {
  const results = read(
    "Банк Север\n\nКредитная карта\n\nЛимит 95 000 рублей\nЗадолженность 12 360 рублей\nДанные на 12.12.2026",
  );
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({
    kind: "card",
    amount: 12360,
    date: "2026-12-12",
    fields: { bank: "Банк Север", limit: "95000" },
  });
  expect(results[0].issues.length).toBeGreaterThan(0);
});
