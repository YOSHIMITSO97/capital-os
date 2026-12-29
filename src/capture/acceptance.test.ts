import { it, expect } from "vitest";
import { parseCapture, type Candidate } from "./parseCapture";

// Additional, separately labelled phrases first evaluated after bb363c3.
// The USD purchase labels refer to the outgoing RUB leg, not the acquired USD.
const cases: [string, Candidate["kind"], number, string?, string?][] = [
  [
    "16 декабря 2026 на обед потратил 724 рубля",
    "expense",
    724,
    "RUB",
    "2026-12-16",
  ],
  ["За такси вчера 419,70 ₽", "expense", 419.7, "RUB", "2026-12-28"],
  [
    "Получил дивиденды 1 270,35 рубля 13.11.2026",
    "income",
    1270.35,
    "RUB",
    "2026-11-13",
  ],
  ["Карта ВТБ. Кредитный лимит 43 000 ₽, долг 1 760 ₽", "card", 1760, "RUB"],
  [
    "На счёте Т-Банка 81 200,01 руб. на 03.10.2026",
    "account",
    81200.01,
    "RUB",
    "2026-10-03",
  ],
  [
    "4 декабря 2026 получил премию тридцать шесть тысяч рублей",
    "income",
    36000,
    "RUB",
    "2026-12-04",
  ],
  ["Зарплата 142к в месяц на руки", "salary", 142000],
  ["Потратил тысячу двести сорок рублей на бензин", "expense", 1240, "RUB"],
  ["Перевёл шесть тысяч рублей между своими счетами", "transfer", 6000, "RUB"],
  ["Обед 1 098,05 ₽", "expense", 1098.05, "RUB"],
  ["Наличные 1 005 EUR", "account", 1005, "EUR"],
  ["В инвестициях сто сорок три тысячи евро", "asset", 143000, "EUR"],
  ["На карте Сбербанка осталось 2 509 руб. 75 коп.", "account", 2509.75, "RUB"],
  ["Получил купон 499,05 ₽", "income", 499.05, "RUB"],
  ["Продал 3 акции Лукойла по 6510,20 ₽", "sell", 19530.6, "RUB"],
  ["Купил 22 акции Сбербанка по 285,05 рублей", "buy", 6271.1, "RUB"],
  [
    "Остаток кредита 323 600 руб. на 20.12.2026, ставка 15% годовых",
    "loan",
    323600,
    "RUB",
    "2026-12-20",
  ],
  ["Съём квартиры 32500 рублей ежемесячно", "plan", 32500, "RUB"],
  ["Потратил сегодня двадцать два доллара", "expense", 22, "USD", "2026-12-29"],
  ["Досрочно погасил 30 500 рублей кредита", "payment", 30500, "RUB"],
  ["На кредитке долг ноль рублей, лимит 105 000 рублей", "card", 0, "RUB"],
  ["Перевод 3 023,05 ₽ со Сбера на ВТБ", "transfer", 3023.05, "RUB"],
  ["В инвестициях около 1,3 млн ₽", "asset", 1300000, "RUB"],
  [
    "Планирую потратить 9000 ₽ на страховку в следующем месяце",
    "plan",
    9000,
    "RUB",
  ],
  [
    "Кредитная карта: задолженность 1950 ₽, доступно 28050 ₽",
    "card",
    1950,
    "RUB",
  ],
  ["Транспорт 850 рублей, 15.12.2026", "expense", 850, "RUB", "2026-12-15"],
  ["Купил полторы тысячи долларов по 82 рубля", "buy", 123000, "RUB"],
  [
    "Получил зарплату 117 098 рублей 27 декабря 2026",
    "income",
    117098,
    "RUB",
    "2026-12-27",
  ],
  ["Кофе 249 ₽", "expense", 249, "RUB"],
  [
    "Заплатил за продукты три с половиной тысячи рублей",
    "expense",
    3500,
    "RUB",
  ],
];

it("checks unseen text and requires an explicit warning when an expected field is lost", () => {
  const counts = { kind: 0, amount: 0, currency: 0, date: 0 };
  let clean = 0;
  for (const [text, kind, amount, currency, date] of cases) {
    const rows = parseCapture(text, "2026-12-29");
    const expected = { kind, amount, currency, date };
    let ok = rows.length === 1;
    for (const k of Object.keys(expected) as (keyof typeof expected)[]) {
      if (expected[k] === undefined) continue;
      if (rows.length === 1 && rows[0][k] === expected[k]) counts[k]++;
      else ok = false;
    }
    if (!ok)
      expect(
        rows.some((r) => r.issues.length > 0),
        text,
      ).toBe(true);
    else clean++;
  }
  expect(cases.length).toBe(30);
  expect(clean).toBeGreaterThanOrEqual(28);
  expect(counts.kind).toBeGreaterThanOrEqual(28);
  expect(counts.amount).toBeGreaterThanOrEqual(29);
  expect(counts.currency).toBeGreaterThanOrEqual(28);
  expect(counts.date).toBe(9);
});
