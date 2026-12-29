import { parseCapture, type Candidate } from "./parseCapture";

type Expected = {
  kind: Candidate["kind"];
  amount?: number;
  currency?: string;
  date?: string;
  review?: boolean;
};
// Hand-labelled synthetic inputs, including plausible OCR mistakes. No customer data.
// Measure extraction BEFORE any user correction, separately from image OCR and storage.
export const corpus: [string, Expected][] = [
  ["Кофе 319,50 ₽", { kind: "expense", amount: 319.5, currency: "RUB" }],
  [
    "Ужин 1 701 рубль 23 копейки",
    { kind: "expense", amount: 1701.23, currency: "RUB" },
  ],
  [
    "Получила дивиденды 1 207,25 рубля 14.08.2026",
    { kind: "income", amount: 1207.25, currency: "RUB", date: "2026-08-14" },
  ],
  [
    "Получил премию сорок две тысячи двести девяносто семь рублей",
    { kind: "income", amount: 42297, currency: "RUB" },
  ],
  [
    "Мой оклад сто восемьдесят с половиной тысяч",
    { kind: "salary", amount: 180500 },
  ],
  [
    "На счете 2,35 млн рублей",
    { kind: "account", amount: 2350000, currency: "RUB" },
  ],
  [
    "На счёте Альфа-Банка минус три с половиной тысячи рублей",
    { kind: "account", amount: -3500, currency: "RUB" },
  ],
  [
    "Вклад ВТБ 1.234.567,99 RUB на 31.03.2025",
    {
      kind: "account",
      amount: 1234567.99,
      currency: "RUB",
      date: "2025-03-31",
    },
  ],
  [
    "Баланс -407.62 EUR на 2026-02-28",
    { kind: "account", amount: -407.62, currency: "EUR", date: "2026-02-28" },
  ],
  [
    "Сбережения $2,346.12 на 04/09/2026",
    { kind: "account", amount: 2346.12, currency: "USD", date: "2026-09-04" },
  ],
  ["Бензин 4 550 ₸", { kind: "expense", amount: 4550, currency: "KZT" }],
  [
    "Вчера такси 11,76 €",
    { kind: "expense", amount: 11.76, currency: "EUR", date: "2026-12-28" },
  ],
  [
    "Вчера поступило 36,05 доллара",
    { kind: "income", amount: 36.05, currency: "USD", date: "2026-12-28" },
  ],
  [
    "Потратил 200 юаней на проезд 7 декабря 2026",
    { kind: "expense", amount: 200, currency: "CNY", date: "2026-12-07" },
  ],
  [
    "Перевела из Сбера в ВТБ семь тысяч триста рублей",
    { kind: "transfer", amount: 7300, currency: "RUB" },
  ],
  [
    "Перевод между счетами 1 230,01 RUB сегодня",
    { kind: "transfer", amount: 1230.01, currency: "RUB", date: "2026-12-29" },
  ],
  [
    "Погасил ипотеку досрочно 41 000 рублей",
    { kind: "payment", amount: 41000, currency: "RUB" },
  ],
  ["Зарплата на руки 178к", { kind: "salary", amount: 178000 }],
  [
    "Получила зарплату сегодня 87 111,45 ₽",
    { kind: "income", amount: 87111.45, currency: "RUB", date: "2026-12-29" },
  ],
  [
    "На жильё ежемесячно плачу 27,3 тысячи рублей",
    { kind: "plan", amount: 27300, currency: "RUB" },
  ],
  [
    "В следующем месяце нужно заплатить 55 тысяч",
    { kind: "plan", amount: 55000 },
  ],
  [
    "Лимит кредитной карты 135 тысяч. Задолженность 42 100,30 ₽",
    { kind: "card", amount: 42100.3, currency: "RUB" },
  ],
  [
    "Альфа-Банк\nКредитка\nКредитный лимит 130 000 ₽\nДоступно 90 000 ₽\nЗадолженность 40 000 ₽",
    { kind: "card", amount: 40000, currency: "RUB" },
  ],
  [
    "ВТБ кредитка лимит 75 000 ₽, долга нет",
    { kind: "card", amount: 0, currency: "RUB" },
  ],
  [
    "Кредитка в Сбере, лимит 100 тысяч, доступно 54 тысячи",
    { kind: "card", review: true },
  ],
  [
    "Кредитная карта Альфа 83 700 ₽",
    { kind: "card", currency: "RUB", review: true },
  ],
  [
    "Баланс на 31.02.2026 9 250 руб.",
    { kind: "account", amount: 9250, currency: "RUB", review: true },
  ],
  [
    "Кредит остаток 225 800 руб, ставка 19% годовых, ежемесячный платеж 12 300 руб",
    { kind: "loan", amount: 225800, currency: "RUB" },
  ],
  [
    "Ипотека миллион шестьсот тысяч рублей",
    { kind: "loan", amount: 1600000, currency: "RUB" },
  ],
  ["Остаток кредита два миллиона триста", { kind: "loan", review: true }],
  [
    "Остаток кредита 4.500 рублей",
    { kind: "loan", currency: "RUB", review: true },
  ],
  [
    "Платёж по кредиту 2 345,67 руб. 30.12.2026",
    { kind: "payment", amount: 2345.67, currency: "RUB", date: "2026-12-30" },
  ],
  [
    "Продал 10 акций Газпрома по 247,50 ₽",
    { kind: "sell", amount: 2475, currency: "RUB" },
  ],
  [
    "Купил акции Лукойла 15 штук по 6750,90 рублей",
    { kind: "buy", amount: 101263.5, currency: "RUB" },
  ],
  [
    "Купил 4 лота SBER по 340 рублей",
    { kind: "buy", currency: "RUB", review: true },
  ],
  [
    "Облигации ОФЗ 26240 5 шт, цена 94,35% номинала",
    { kind: "asset", review: true },
  ],
  [
    "ОФЗ 26238, 6 шт, номинал 1 000 рублей, цена 91,25% от номинала",
    { kind: "asset", amount: 5475, currency: "RUB", review: true },
  ],
  [
    "Портфель 0,025 BTC стоимость 2 800 USD",
    { kind: "asset", amount: 2800, currency: "USD" },
  ],
  [
    "Купил 0,025 BTC по 96000 долларов",
    { kind: "buy", amount: 2400, currency: "USD" },
  ],
  [
    "Недвижимость стоимость 14,6 млн рублей",
    { kind: "asset", amount: 14600000, currency: "RUB" },
  ],
  [
    "Продал скин CS2 за 5400 ₽ комиссия 2%",
    { kind: "sell", amount: 5400, currency: "RUB", review: true },
  ],
  ["В инвестициях примерно 2,4кк", { kind: "asset", amount: 2400000 }],
  ["Потратил на", { kind: "expense", review: true }],
  ["Задолженность по кредитной карте", { kind: "card", review: true }],
  [
    "Остаток счёта 12 О50 руб.",
    { kind: "account", currency: "RUB", review: true },
  ],
  [
    "Кредитный лимит 17О ООО, задолженность 2О ООО",
    { kind: "card", review: true },
  ],
  [
    "Доход от аренды за октябрь 49000 руб.",
    { kind: "income", amount: 49000, currency: "RUB" },
  ],
  [
    "Столовая четыреста двадцать девять рублей",
    { kind: "expense", amount: 429, currency: "RUB" },
  ],
  ["Перебросил 2к с карты на карту", { kind: "transfer", amount: 2000 }],
  ["Взял продукты на две тыщи", { kind: "expense", amount: 2000 }],
  [
    "Возместили командировочные три с полтиной тысячи",
    { kind: "income", amount: 3500 },
  ],
  [
    "Покупка фонда 9 паёв по 1500 руб. 15 сентября 2026",
    { kind: "buy", amount: 13500, currency: "RUB", date: "2026-09-15" },
  ],
  [
    "Обед на сто пятьдeсят рублей",
    { kind: "expense", amount: 150, currency: "RUB", review: true },
  ],
  [
    "Внес 7000 руб. 24.12.2026 на кредит",
    { kind: "payment", amount: 7000, currency: "RUB", date: "2026-12-24" },
  ],
];
export function benchmark() {
  const stats = {
    kind: [0, 0],
    amount: [0, 0],
    date: [0, 0],
    currency: [0, 0],
    review: [0, 0],
  };
  const failures: { index: number; fields: string[]; issues: string[] }[] = [];
  let needsReview = 0,
    unsafe = 0;
  const start = performance.now();
  corpus.forEach(([text, expected], i) => {
    const candidates = parseCapture(text, "2026-12-29");
    const c = candidates[0],
      problems: string[] = [];
    if (c?.issues.length) needsReview++;
    for (const k of ["kind", "amount", "currency", "date", "review"] as const) {
      if (expected[k] === undefined) continue;
      stats[k][1]++;
      const got = k === "review" ? !!c?.issues.length : c?.[k];
      if (candidates.length === 1 && got === expected[k]) stats[k][0]++;
      else problems.push(k);
    }
    if (problems.length)
      failures.push({
        index: i + 1,
        fields: problems,
        issues: c?.issues || [],
      });
    if (
      !c?.issues.length &&
      (problems.length ||
        (expected.amount === undefined && c?.amount !== undefined))
    )
      unsafe++;
  });
  return {
    samples: corpus.length,
    stats,
    needsReview,
    unsafe,
    failures,
    ms: Math.round((performance.now() - start) * 100) / 100,
  };
}
