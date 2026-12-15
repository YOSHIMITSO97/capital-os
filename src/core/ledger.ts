export const kinds = {
  account: "Счёт",
  asset: "Актив",
  debt: "Обязательство",
} as const;
export const movements = {
  income: "Доход",
  expense: "Расход",
  transfer: "Перевод",
  payment: "Платёж по кредиту",
} as const;
export type Kind = keyof typeof kinds;
export type Movement = keyof typeof movements;
export type Item = { kind: Kind; key: string; name: string; opening: number };
type Stamp = { id: string; date: string };
export type Entry = Stamp &
  (
    | Item
    | {
        kind: Movement;
        from: string;
        to: string;
        amount: number;
        interest: number;
      }
  );
export type Book = { version: 1; entries: Entry[] };
export const empty = (): Book => ({ version: 1, entries: [] });
export function today() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function check(valid: unknown, message = "Некорректная запись"): asserts valid {
  if (!valid) throw Error(message);
}
function cents(value: number) {
  check(
    Number.isSafeInteger(value) && value >= 0,
    "Недопустимая сумма или превышен лимит",
  );
  return value;
}
export function parseMoney(input: string) {
  const match = /^(\d{1,14})(?:[,.](\d{1,2}))?$/.exec(input.trim());
  check(match, "Введите сумму в рублях с точностью до копейки");
  return cents(Number(match[1] + (match[2] ?? "").padEnd(2, "0")));
}
export function decimal(value: number) {
  const n = Math.abs(value);
  return (
    (value < 0 ? "-" : "") +
    Math.floor(n / 100) +
    "," +
    String(n % 100).padStart(2, "0")
  );
}
export function rubles(value: number) {
  const [whole, fraction] = decimal(value).split(",");
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ") +
    (fraction === "00" ? "" : "," + fraction) +
    " ₽"
  );
}
function fields(obj: object, expected: string) {
  check(
    obj && Object.keys(obj).sort().join(" ") === expected,
    "Неизвестный формат записи",
  );
}
function identifier(value: string) {
  check(
    typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value),
    "Некорректный идентификатор",
  );
}
// Recompute from opening values and dated movements. Edits replace only opening values.
export function summarize(book: Book, month = today().slice(0, 7)) {
  fields(book, "entries version");
  check(
    book.version === 1 &&
      Array.isArray(book.entries) &&
      book.entries.length <= 10000,
    "Неподдерживаемая версия или размер журнала",
  );
  const ids = new Set<string>();
  const items = new Map<string, Item & { balance: number }>();
  const operations: Extract<Entry, { from: string }>[] = [];
  for (const event of book.entries) {
    identifier(event.id);
    check(!ids.has(event.id), "Повтор идентификатора");
    ids.add(event.id);
    check(
      typeof event.date === "string" &&
        /^\d{4}-\d\d-\d\d$/.test(event.date) &&
        Number.isFinite(Date.parse(event.date)) &&
        new Date(event.date).toISOString().slice(0, 10) === event.date,
      "Некорректная дата",
    );
    check(typeof event.kind === "string");
    if ("key" in event) {
      fields(event, "date id key kind name opening");
      identifier(event.key);
      check(Object.hasOwn(kinds, event.kind));
      check(
        typeof event.name === "string" &&
          event.name.trim() === event.name &&
          event.name.length > 0 &&
          event.name.length <= 60,
        "Укажите название до 60 символов",
      );
      const old = items.get(event.key);
      check(
        old ? old.kind === event.kind : event.key === event.id,
        "Некорректное изменение",
      );
      items.set(event.key, { ...event, balance: cents(event.opening) });
    } else {
      fields(event, "amount date from id interest kind to");
      check(Object.hasOwn(movements, event.kind));
      check(items.get(event.from)?.kind === "account", "Выберите счёт");
      cents(event.amount);
      cents(event.interest);
      check(
        cents(event.amount + event.interest) > 0,
        "Сумма должна быть больше нуля",
      );
      if (event.kind !== "payment") check(event.interest === 0);
      if (event.kind === "transfer")
        check(
          items.get(event.to)?.kind === "account" && event.to !== event.from,
          "Выберите другой счёт",
        );
      else if (event.kind === "payment")
        check(items.get(event.to)?.kind === "debt", "Выберите обязательство");
      else check(event.to === "");
      operations.push(event);
    }
  }
  const names = new Set<string>();
  for (const item of items.values()) {
    const label = item.kind + ":" + item.name.toLowerCase();
    check(!names.has(label), "Такое название уже есть");
    names.add(label);
  }
  let income = 0,
    expenses = 0,
    principal = 0;
  const months = new Map<string, { credit: number; debit: number }>();
  for (const op of operations.sort((a, b) => a.date.localeCompare(b.date))) {
    const account = items.get(op.from)!;
    const total = op.amount + op.interest;
    if (op.kind === "income") account.balance = cents(account.balance + total);
    else {
      check(
        account.balance >= total,
        "Недостаточно средств на счёте на " + op.date,
      );
      account.balance -= total;
    }
    if (op.kind === "transfer") {
      const dest = items.get(op.to)!;
      dest.balance = cents(dest.balance + total);
      continue;
    }
    if (op.kind === "payment") {
      const debt = items.get(op.to)!;
      check(debt.balance >= op.amount, "Погашение превышает остаток долга");
      debt.balance -= op.amount;
    }
    const period = op.date.slice(0, 7);
    const flow = months.get(period) ?? { credit: 0, debit: 0 };
    if (op.kind === "income") flow.credit = cents(flow.credit + total);
    else flow.debit = cents(flow.debit + total);
    months.set(period, flow);
    if (period === month) {
      if (op.kind === "income") income += total;
      if (op.kind === "expense") expenses += total;
      if (op.kind === "payment") {
        principal += op.amount;
        expenses += op.interest;
      }
    }
  }
  let assets = 0,
    debt = 0;
  for (const item of items.values()) {
    if (item.kind === "debt") debt = cents(debt + item.balance);
    else assets = cents(assets + item.balance);
  }
  return {
    items,
    assets,
    debt,
    wealth: assets - debt,
    income,
    expenses,
    principal,
    flow: income - expenses - principal,
  };
}
