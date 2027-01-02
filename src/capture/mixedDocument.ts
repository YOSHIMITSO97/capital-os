import { dayNumber } from "./dayNumber";
import type { Candidate } from "./parseCapture";
import { parseMoney } from "../core/ledger";
import { clampedDate } from "../core/schedule";
import { monthAt } from "../core/time";

// Structured blocks consume complete lines. Unmatched text is passed intact to
// the ordinary narrative parser, including its cross-sentence context.
type Column =
  | "name"
  | "amount"
  | "rate"
  | "payment"
  | "dueDay"
  | "limit"
  | "currency"
  | "status";
type Header = {
  columns: Column[];
  currencies: string[];
  personal: boolean;
  card: boolean;
  closed: boolean;
  delimiter?: string;
};
const lower = (s: string) => s.toLowerCase().replace(/ё/g, "е");
const mark = /уточн|проверить|не уверен|\?/i;
const uncertain =
  /\s*(?:\((?:уточн[^)]*|проверить|не уверен|[?])\)|[?]|уточнить|проверить)\s*$/i;
const settled = /^(?:погашен[аоы]?|закрыт[аоы]?|выплачен[аоы]?)$/i;
const privateDebt = "Прочий долг";
const installment = "Рассрочка";
const moneyCodes: [RegExp, string][] = [
  [/₽|руб(?:\.|л[яейь]*)?|rub|rur/i, "RUB"],
  [/\$|доллар[а-я]*|usd/i, "USD"],
  [/€|евро|eur/i, "EUR"],
  [/юан[а-я]*|cny|¥/i, "CNY"],
  [/₸|тенге|kzt/i, "KZT"],
  [/£|gbp/i, "GBP"],
  [/aed/i, "AED"],
  [/byn/i, "BYN"],
  [/chf/i, "CHF"],
];
function currenciesIn(value: string) {
  return moneyCodes.filter(([re]) => re.test(value)).map(([, id]) => id);
}
function currency(value: string) {
  return moneyCodes.find(([re]) => re.test(value))?.[1];
}
function stripCurrency(s: string) {
  for (const [re] of moneyCodes) s = s.replace(re, "");
  return s.trim();
}
function money(input: string) {
  const text = stripCurrency(input)
    .replace(/^(?:[≈~]|около|примерно)\s*/i, "")
    .replace(/\s*\/\s*мес\.?$/i, "")
    .trim();
  if (
    /^\d{1,3}\.\d{3}$/.test(text) ||
    !/^(?:\d{1,13}|\d{1,3}(?:[ .]\d{3})+)(?:[,.]\d{1,2})?$/.test(text)
  )
    return;
  const normalized = text
    .replace(/(?<=\d)[ .](?=\d{3}(?:[ .,\u00a0]|$))/g, "")
    .replace(",", ".");
  if (normalized.split(".")[0].length > 13) return;
  return parseMoney(normalized) / 100;
}
function column(source: string): Column | undefined {
  const v = lower(source)
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[():]/g, "")
    .trim();
  if (
    /^(?:банк|организация|кредитор|название|наименование|продукт|кому|договор|имя|кредит|обязательство)$/.test(
      v,
    )
  )
    return "name";
  if (/^статус|состояние$/.test(v)) return "status";
  if (/^валют/.test(v)) return "currency";
  if (
    /^(?:день|число|дата)(?:\s+(?:(?:следующего|ежемесячного|ближайшего)\s+)?(?:платежа|списания|взноса|месяца))?$/.test(
      v,
    )
  )
    return "dueDay";
  if (/ставк|процент|годов|^%$/.test(v)) return "rate";
  if (/лимит/.test(v)) return "limit";
  if (/платеж|взнос|^в месяц|^ежемес/.test(v)) return "payment";
  if (/остаток|задолженн|основной долг|сумма|^долг/.test(v)) return "amount";
}
function header(line: string): Header | undefined {
  if (
    line.length > 360 ||
    !/(остаток|основной долг|сумма|задолжен|долг)/i.test(line) ||
    /\d/.test(line)
  )
    return;
  const s = lower(line);
  const title = s.replace(
    /^(?:(?:потребительские|банковские|личные|мои|действующие|текущие|погашенные)\s+)?(?:кредиты|долги|займы|обязательства|кредитные карты|рассрочки)\s*(?:[:(]|$)\s*/,
    "",
  );
  const body = title
    .replace(/^\(/, "")
    .replace(/\)?\s*:?$/, "")
    .trim();
  const sep = /[;|/\t—–]|\s-\s/.test(body)
    ? /\s*[;|/\t—–]\s*|\s-\s/
    : body.includes(",")
      ? /\s*,\s*/
      : /\s{2,}/;
  const parts = body.split(sep);
  const cols = parts.map(column);
  if (
    parts.length < 2 ||
    cols.some((c) => !c) ||
    !cols.includes("amount") ||
    !(
      cols.includes("rate") ||
      cols.includes("payment") ||
      cols.includes("dueDay")
    ) ||
    new Set(cols).size !== cols.length
  )
    return;
  if (
    !/долг|ставк|кредит|займ|остаток|обязательств|взнос/.test(s) ||
    /остаток на счете|дата операции|вклад|депозит/.test(s)
  )
    return;
  return {
    columns: cols as Column[],
    currencies: currenciesIn(body),
    personal: /личн|физлиц|частны/.test(s),
    card: /кредитн[а-я]* карт/.test(s),
    closed: /^погашенные/.test(s),
    delimiter: body.includes(",") && !/[;|/\t—–]/.test(body) ? "," : undefined,
  };
}

// Only specialise complete, recognisable debt sheets. Statement mappings
// and hand-picked templates must continue to use their existing parser.
export function debtColumns(headers: string[]) {
  const head = header(headers.join("\t"));
  if (
    !head ||
    headers.length !== head.columns.length ||
    !head.columns.includes("name") ||
    !(head.columns.includes("rate") || head.columns.includes("payment"))
  )
    return;
  return head.columns.map((k) =>
    k === "name"
      ? "title"
      : k === "amount"
        ? "principal"
        : k === "status"
          ? "debtStatus"
          : k,
  );
}
function dayOf(value: string) {
  const s = value.trim().replace(/(?:-?го)?(?:\s*числа)?$/i, "");
  return /^\d{1,2}$/.test(s) && Number(s) >= 1 && Number(s) <= 31
    ? Number(s)
    : undefined;
}
function asDate(text: string) {
  const full = text.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  const d = full
    ? full[3] + "-" + full[2].padStart(2, "0") + "-" + full[1].padStart(2, "0")
    : text;
  if (
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d
  )
    return d;
}
function rate(input: string) {
  const n = input.replace(/\s*%?(?:\s*годовых)?$/i, "").trim();
  return /^\d{1,4}([,.]\d{1,2})?$/.test(n) &&
    Number(n.replace(",", ".")) <= 1000
    ? n.replace(",", ".")
    : undefined;
}
const isCard = (s: string) =>
  /кредитк|кредитн[а-я]*\s+карт|карт[аы]?$/i.test(s);
function party(
  title: string,
  bank: (s: string) => string | undefined,
  personal = false,
  card = false,
) {
  const b = bank(lower(title));
  const creditCard = card || isCard(title);
  const f: Record<string, string> = {};
  if (b && !personal) f.bank = b;
  if (!creditCard) {
    if (
      personal ||
      (!b &&
        !/банк|bank|кредит|мфо|ипотек|рассрочк|сплит/i.test(title) &&
        (/^[А-ЯЁ][а-яё]{2,}(?:\s+[А-ЯЁ][а-яё]+){0,2}$/.test(title) ||
          /частн|физлиц|друг|родител/i.test(title)))
    )
      f.debtType = privateDebt;
    else if (/ипотек/i.test(title)) f.debtType = "Ипотека";
    else if (/рассрочк|сплит/i.test(title)) f.debtType = installment;
  }
  return {
    kind: creditCard ? ("card" as const) : ("loan" as const),
    fields: f,
  };
}
// When the same comma is both a separator and decimal sign, keep only
// unambiguous parses. Never guess which of two valid amount orders was meant.
function splitCommas(line: string, columns: Column[]): string[] | undefined {
  const chunks = line.split(",");
  if (chunks.length === columns.length) return chunks.map((v) => v.trim());
  if (chunks.length > columns.length * 2 || chunks.length < columns.length)
    return;
  const candidates: string[][] = [];
  const walk = (start: number, cells: string[]) => {
    if (candidates.length > 1) return;
    if (cells.length === columns.length) {
      if (start === chunks.length) candidates.push(cells);
      return;
    }
    const col = columns[cells.length];
    for (const count of [1, 2]) {
      if (start + count > chunks.length) continue;
      const v = chunks
        .slice(start, start + count)
        .join(",")
        .trim()
        .replace(uncertain, "");
      if (count === 2 && !/\d,\d/.test(v)) continue;
      if (col === "name" || col === "currency" || col === "status") {
        if (count !== 1) continue;
      } else if (
        col === "rate"
          ? rate(v) == null
          : col === "dueDay"
            ? !dayOf(v) && !asDate(v)
            : money(v) == null
      )
        continue;
      walk(start + count, [
        ...cells,
        chunks
          .slice(start, start + count)
          .join(",")
          .trim(),
      ]);
    }
  };
  walk(0, []);
  if (candidates.length === 1) return candidates[0];
}
function debtRow(
  line: string,
  head: Header,
  today: string,
  bank: (s: string) => string | undefined,
): Candidate | undefined {
  if (line.length > 1400 || !/\d/.test(line)) return;
  const cols: Column[] = head.columns.includes("name")
    ? head.columns
    : ["name", ...head.columns];
  const lead = line.replace(/^\s*(?:[•*]|\d{1,3}[.)]\s+)\s*/, "");
  const body = lead.replace(/\s*(?:[—–]|\s-\s|:\s*)\s*(?=[~≈]?\d)/, "|");
  const delimited = /[|;/\t—–]|\s{2,}|\s-\s/.test(body);
  let parts = body
    .split(/\s*[|;\t—–]\s*|\s+[-]\s+|\s*\/\s*(?!мес)/i)
    .map((s) => s.trim());
  if (parts.length < cols.length && /\s{2,}/.test(body))
    parts = body.split(/\s*[|;\t—–/]\s*|\s{2,}|\s-\s/).map((s) => s.trim());
  if (parts.length < cols.length && body.includes(",")) {
    const split = splitCommas(body.replace("|", ","), cols);
    if (split) parts = split;
  }
  if (parts.length !== cols.length) {
    // Recover a space-separated name when only the numerical cells have delimiters.
    if (!head.columns.includes("name") && parts.length === cols.length - 1) {
      const named = parts[0]?.match(/^(.+?)\s+([≈~]?\d[\d .,]*%?(?:\s*₽)?)$/);
      if (named) parts = [named[1], named[2], ...parts.slice(1)];
    }
  }
  if (parts.length !== cols.length) {
    if (!delimited && !body.includes(",")) return;
    if (
      /(?:сплит|рассрочк|инвестиц|расход|погашен[аоы]?\.?$|зарплат|доход|лимит|грейс)/i.test(
        line,
      )
    )
      return;
    if (
      parts.length < 3 &&
      !(head.delimiter && body.split(",").length >= cols.length)
    )
      return;
    return {
      kind: "other",
      title: "Строка обязательства",
      fields: { table: "unmapped" },
      snippet: line,
      issues: ["Проверьте разделители и порядок столбцов"],
    };
  }
  const cell = Object.fromEntries(
    cols.map((k, i) => [k, parts[i].replace(uncertain, "").trim()]),
  );
  const title = cell.name;
  if (!title || !/[а-яёa-z]/i.test(title)) return;
  const c: Candidate = {
    ...party(title, bank, head.personal, head.card),
    title,
    issues: [],
    snippet: line,
  };
  const f = c.fields;
  f.table = "debt";
  const currencies = new Set([
    ...head.currencies,
    ...[cell.currency, cell.amount, cell.payment, cell.limit]
      .filter(Boolean)
      .flatMap(currenciesIn),
  ]);
  if (currencies.size > 1 || (cell.currency && !currency(cell.currency))) {
    f.conflict_currency =
      cell.currency && !currency(cell.currency)
        ? "Неизвестная валюта"
        : Array.from(currencies).join(" / ");
    c.issues.push("Уточните валюту задолженности и платежа");
  } else c.currency = Array.from(currencies)[0] || "RUB";
  if (!currencies.size && !cell.currency)
    f.currencySource = "Базовая валюта профиля";
  if (head.closed || (cell.status && settled.test(cell.status))) {
    if (head.closed && cell.status && !settled.test(cell.status))
      c.issues.push("Статус расходится с заголовком раздела");
    f.status = "Погашено";
    delete f.table;
  } else if (cell.status && !/действующ|актив/i.test(cell.status))
    c.issues.push("Проверьте статус обязательства");
  c.amount = money(cell.amount);
  if (c.amount == null && f.status !== "Погашено")
    c.issues.push("Укажите остаток задолженности");
  if (cell.rate && cell.rate !== "-") {
    const pct = rate(cell.rate);
    if (pct != null) f.rate = pct;
    else c.issues.push("Проверьте годовую ставку");
  }
  for (const key of ["payment", "limit"] as const)
    if (cell[key] && cell[key] !== "-") {
      const n = money(cell[key]);
      if (n != null) f[key] = String(n);
      else
        c.issues.push(
          key === "payment"
            ? "Проверьте сумму платежа"
            : "Проверьте кредитный лимит",
        );
    }
  if (f.limit && c.kind !== "card")
    c.issues.push("Уточните тип продукта с лимитом");
  if (f.limit && c.amount != null && c.amount > Number(f.limit))
    c.issues.push("Долг выше лимита. Сверьте данные");
  if (cell.dueDay && cell.dueDay !== "-") {
    const d = dayOf(cell.dueDay);
    const explicit = asDate(cell.dueDay);
    if (explicit) {
      f.dueDate = explicit;
      f.dueDay = String(Number(explicit.slice(-2)));
    } else if (d) {
      f.dueDay = String(d);
      let m = today.slice(0, 7);
      if (clampedDate(m, d) < today) m = monthAt(m, 1);
      f.dueDate = clampedDate(m, d);
      f.inferredDate = "true";
      if (+f.dueDate.slice(-2) !== d)
        c.issues.push(
          "В ближайшем месяце нет этого числа. Уточните дату платежа",
        );
    } else c.issues.push("Проверьте число платежа");
  }
  if (mark.test(line))
    c.issues.push(
      mark.test(parts[cols.indexOf("dueDay")] || "")
        ? "Уточните число платежа"
        : "В источнике есть пометка об уточнении",
    );
  if (/≈|~|около|примерно/i.test(line)) c.estimated = true;
  if (line.includes("[скрыто]"))
    c.issues.push("Часть реквизитов скрыта. Сверьте сведения");
  return c;
}

const months =
  "январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь".split(
    " ",
  );
const monthOf = (s: string) =>
  months.findIndex((m) => s.startsWith(m.slice(0, -1))) + 1;
function knownSchedule(line: string, today: string): Candidate | undefined {
  const s = lower(line);
  const title = line.match(
    /^(.{0,80}?(?:сплит|рассрочк[аи]|долями|split))(?=\s|[:—-]|$)/i,
  )?.[1];
  if (!title || !/\d{1,2}\.\d{1,2}\b/.test(s)) return;
  const f: Record<string, string> = {
    debtType: installment,
    category: installment,
    calculated: "Сумма известных платежей",
  };
  const schedule: NonNullable<Candidate["schedule"]> = [];
  const c: Candidate = {
    kind: "plan",
    title,
    fields: f,
    snippet: line,
    issues: [],
    currency: currency(line) || "RUB",
    schedule,
  };
  const pct = s.match(/(\d+(?:[.,]\d{1,2})?)\s*%/);
  if (pct) f.rate = pct[1].replace(",", ".");
  const series = s.match(
    /([а-я]+)\s*(?:-|—|–|по)\s*([а-я]+)\s+по\s+(\d+(?: \d{3})*(?:[,.]\d{1,2})?)(?:\s*(?:₽|руб[а-я]*\.?|usd|\$|eur|€)\s*|\s+)(?:каждого\s+)?(\d{1,2}|(?:(?:двадцать|тридцать) )?[а-я]+(?:ого|его))(?!\d)(?:-?го)?(?:\s*числа)?/,
  );
  const covered = s.match(
    /([а-я]+)\s+(?:финансово\s+)?(?:обеспечен|зарезервирован)/,
  )?.[1];
  let cursor = today.slice(0, 7);
  const nextMonth = (month: number, begin = cursor) => {
    const year = +begin.slice(0, 4) + Number(month < +begin.slice(5, 7));
    return year + "-" + String(month).padStart(2, "0");
  };
  if (covered && monthOf(covered)) f.fundedMonth = nextMonth(monthOf(covered));
  let sum = 0;
  const push = (month: string, day: number, n: number | undefined) => {
    if (
      !day ||
      !n ||
      day > 31 ||
      day < 1 ||
      +clampedDate(month, day).slice(-2) !== day
    ) {
      c.issues.push("Уточните дату или сумму платежа");
      return;
    }
    const date = clampedDate(month, day);
    if (schedule.some((item) => item.date === date)) {
      c.issues.push("Повторяющаяся дата в графике");
      return;
    }
    if (date < today) c.issues.push("Сверьте платёж, дата которого уже прошла");
    const total = sum + parseMoney(String(n));
    if (!Number.isSafeInteger(total)) {
      c.issues.push("Проверьте размер суммы");
      return;
    }
    sum = total;
    schedule.push({ date, amount: n });
    cursor = month;
  };
  const dated = [
    ...s.matchAll(
      /(?:^|[^\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s*(?:[-:—–]|по)\s*(\d[\d ]*(?:[,.]\d{1,2})?)/g,
    ),
  ];
  if (!dated.length) return;
  for (const [, d, m, y, value] of dated) {
    if (+m < 1 || +m > 12 || (y && (+y < 1900 || +y > 2200))) {
      c.issues.push("Уточните месяц платежа");
      continue;
    }
    let month = y ? y + "-" + m.padStart(2, "0") : nextMonth(+m);
    if (!y) {
      if (month === today.slice(0, 7) && +d < +today.slice(-2))
        month = monthAt(month, 12);
      f.inferredYear = "true";
    }
    push(month, +d, money(value));
  }
  if (series && monthOf(series[1]) && monthOf(series[2])) {
    const [, a, b, value, d] = series;
    let m = nextMonth(monthOf(a));
    const last = nextMonth(monthOf(b), m);
    for (let i = 0; i < 12 && m <= last; i++, m = monthAt(m, 1))
      push(m, dayNumber(d), money(value));
  } else if (/(?:\sпо\s+\d+|[-—–]\s*[а-я]+\s+по)/.test(s))
    c.issues.push("Уточните диапазон повторных платежей");
  if (f.inferredYear)
    c.issues.push("Год платежей определён по дате разбора. Сверьте график");
  if (!schedule.length) c.issues.push("График неполный");
  else {
    c.amount = sum / 100;
    f.dueDate = schedule[0].date;
  }
  const currencies = currenciesIn(s);
  if (currencies.length > 1) {
    c.currency = undefined;
    f.conflict_currency = currencies.join(" / ");
    c.issues.push("Смешанные валюты в графике");
  }
  return c;
}
function closedEntries(
  line: string,
  bank: (s: string) => string | undefined,
): Candidate[] | undefined {
  const match = line.match(
    /^(.+?)\s+(?:уже\s+)?(?:полностью\s+)?(?:погашен[аоы]?|закрыт[аоы]?|выплачен[аоы]?)\.?$/i,
  );
  if (
    !match ||
    /не\s*$|частичн|задолженность|кредитк|кредитн[а-я]* карт|плат[её]ж|расход|зарплат|списан|операци/i.test(
      match[1],
    )
  )
    return;
  const result: Candidate[] = [];
  for (const text of match[1].split(/\s+и\s+|,\s+/i)) {
    const original = text.trim();
    const n = original.match(
      /\s+(\d[\d ]*(?:[,.]\d{1,2})?)\s*(?:₽|руб[а-я.]*|\$|usd|eur|€)?$/i,
    );
    const title = original
      .slice(0, n?.index ?? original.length)
      .replace(/^(?:личный\s+)?(?:кредит|долг|за[её]м)(?:\s+перед)?\s+/i, "")
      .trim();
    const personal =
      /долг\s|частн|физлиц/i.test(original) &&
      !bank(lower(title)) &&
      !/банк/i.test(title);
    if (
      !title ||
      (!personal &&
        !bank(lower(title)) &&
        !/банк|кредит|долг|ипотек|за[её]м/i.test(original))
    )
      return;
    const info = party(title, bank, personal);
    info.fields.status = "Погашено";
    result.push({
      ...info,
      kind: "loan",
      title,
      amount: n ? money(n[1]) : undefined,
      currency: currency(text) || "RUB",
      snippet: original,
      issues: [],
    });
  }
  return result;
}
function closedCard(
  line: string,
  bank: (s: string) => string | undefined,
): Candidate | undefined {
  const s = lower(line);
  if (
    !/кредитк|кредитн[а-я]* карт/.test(s) ||
    !/(?:задолженность|долг)\s+(?:полностью\s+)?погашен[ао]?(?:[.!]|$)/.test(
      s,
    ) ||
    /погашен[ао]?\s+(?:не\s+полностью|частично)/.test(s) ||
    /зарплат|доход|расход|инвестиц|преми|[.!]\s+(?:потратил|купил|внес|получил)/.test(
      s,
    )
  )
    return;
  const title = line.split(/[:—]/)[0].trim();
  const f: Record<string, string> = { debt: "0" };
  const b = bank(s);
  if (b) f.bank = b;
  const c: Candidate = {
    kind: "card",
    title:
      title.length <= 50 && isCard(title)
        ? title
        : "Кредитная карта" + (b ? " · " + b : ""),
    currency: currency(line) || "RUB",
    amount: 0,
    fields: f,
    snippet: line,
    issues: [],
  };
  const limit = s.match(
    /(?:^|[:;, ]+)(?:общий |кредитный )?лимит\s*(?:[—:-]\s*)?(\d[\d ]*(?:[,.]\d{1,2})?)/,
  );
  const cash = s.match(
    /сняти[яе]\s*(?:наличн[а-я]*\s*)?(?:до\s*)?(\d[\d ]*(?:[.,]\d{1,2})?)\s*(?:₽|руб[а-я.]*|\$|usd|eur|€)?\s*(?:\/\s*мес|в месяц)/,
  );
  const grace = s.match(/(?:грейс|льготный период)\s*[:—-]?\s*(\d{1,4})\s*д/);
  const percent = s.match(/ставк[аи]\s*[:—-]?\s*(\d+(?:[.,]\d+)?)\s*%/);
  const existing = s.match(
    /(?:задолженность|долг)\s*[:—-]?\s*(\d[\d ]*(?:[.,]\d{1,2})?)/,
  )?.[1];
  if (existing && Number(money(existing)) > 0) {
    delete c.amount;
    delete f.debt;
    c.issues.push(
      "Сверьте задолженность. В тексте есть сумма долга и отметка о погашении",
    );
  }
  if (
    limit &&
    money(limit[1]) != null &&
    !/доступн[а-я]*\s+(?:кредитный )?лимит/.test(s)
  )
    f.limit = String(money(limit[1]));
  if (cash && money(cash[1]) != null) f.cashLimit = String(money(cash[1]));
  if (grace) f.graceDays = grace[1];
  if (percent && rate(percent[1])) f.rate = rate(percent[1])!;
  const currencies = currenciesIn(s);
  if (currencies.length > 1) {
    c.currency = undefined;
    f.conflict_currency = currencies.join(" / ");
    c.issues.push("Лимиты в разных валютах. Исправьте текст перед импортом");
  }
  if (s.includes("лимит") && !f.limit)
    c.issues.push("Сверьте общий кредитный лимит");
  if (/сняти/.test(s) && !f.cashLimit)
    c.issues.push("Уточните ограничение снятия");
  return c;
}
function labelRelated(rows: Candidate[]) {
  for (const entry of rows) {
    if (
      entry.fields.status !== "Погашено" ||
      entry.fields.debtType !== privateDebt
    )
      continue;
    const old = lower(entry.title);
    const related = rows.find(
      (c) =>
        c.fields.debtType === privateDebt &&
        c.fields.status !== "Погашено" &&
        old.length >= 3 &&
        lower(c.title).startsWith(old.slice(0, 3)),
    );
    if (related)
      entry.issues.push(
        "Похожее имя в действующих долгах. Подтвердите отдельную запись в истории без изменения остатка",
      );
  }
}
const heading =
  /^(?:(?:мои|личные|текущие|плановые|регулярные|погашенные|действующие|финансовые)\s+)?(?:долги|займы|кредиты|обязательства|расходы|доходы|инвестиции|финансы|активы|платежи|кредитные карты|рассрочки|цели|счета)\s*:?$/i;
export function mixedDocument(
  text: string,
  today: string,
  parse: (s: string, d: string) => Candidate[],
  bank: (s: string) => string | undefined,
): Candidate[] {
  const lines = text
    .split(/\r\n?|\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  let table: Header | undefined;
  const rows: Candidate[] = [];
  let pending: string[] = [];
  const flush = () => {
    if (pending.length) rows.push(...parse(pending.join("\n"), today));
    pending = [];
  };
  let section = "";
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (
      /^конец (?:исходного )?(?:текста|документа|таблицы|списка)[.]?$/i.test(
        line,
      )
    ) {
      table = undefined;
      section = "";
      continue;
    }
    if (
      table &&
      /^(?:итого|всего|контрольная сумма|сумма по таблице)(?:$|[\s:;|,\/—–-])/i.test(
        line,
      )
    )
      continue;
    if (heading.test(line)) {
      flush();
      table = undefined;
      section = lower(line);
      continue;
    }
    let cols = header(line);
    if (!cols && !/\d/.test(line) && column(line)) {
      let end = i;
      while (
        end < i + 7 &&
        end + 1 < lines.length &&
        !/\d/.test(lines[end + 1]) &&
        column(lines[end + 1])
      )
        end++;
      if (end > i) {
        cols = header(lines.slice(i, end + 1).join("\t"));
        if (cols) i = end;
      }
    }
    if (cols) {
      flush();
      table = cols;
      table.card ||= section.includes("кредитные карты");
      table.personal ||= section.includes("личные");
      table.closed ||= section.includes("погашенные");
      section = "";
      continue;
    }
    if (/сплит|рассрочк|долями|split/i.test(line)) {
      while (
        i + 1 < lines.length &&
        line.length < 1000 &&
        (/[,—–-]$/.test(line) ||
          /^\d\d?\.\d\d?(?:\.\d{4})?\s*[-:–—]/.test(lines[i + 1]) ||
          /^[а-яё]+\s*(?:-|—|–|по)\s*[а-яё]+\s+по\s+\d/i.test(lines[i + 1]))
      )
        line += " " + lines[++i];
      const c = knownSchedule(line, today);
      if (c) {
        flush();
        rows.push(c);
        table = undefined;
        continue;
      }
    }
    if (/кредитк|кредитн[а-я]* карт/i.test(line)) {
      while (
        i + 1 < lines.length &&
        line.length < 1200 &&
        (/^(?:долг|задолженность)\s+(?:полностью\s+)?погашен[ао]?[.]?$/i.test(
          lines[i + 1],
        ) ||
          (/^(?:сняти|грейс|льготн|ставка|лимит)\S*/i.test(lines[i + 1]) &&
            /[,:;]$/.test(line)))
      )
        line += " " + lines[++i];
      const c = closedCard(line, bank);
      if (c) {
        flush();
        rows.push(c);
        table = undefined;
        continue;
      }
    }
    if (table) {
      let row = debtRow(line, table, today, bank);
      // Broken lines from Notes, copied PDFs and wrapped cells.
      if (!row || row.kind === "other") {
        let joined = line;
        for (
          let k = i + 1;
          k < lines.length &&
          k <= i + table.columns.length &&
          joined.length < 900;
          k++
        ) {
          if (
            !/^(?:[—–/|;~≈\d]|[$€₽])/.test(lines[k]) &&
            !currency(lines[k]) &&
            !settled.test(lines[k])
          )
            break;
          joined += "|" + lines[k];
          const combined = debtRow(
            joined.replace(/[|/;—–]\s*\|\s*/g, "|"),
            table,
            today,
            bank,
          );
          if (combined && combined.kind !== "other") {
            row = combined;
            i = k;
            break;
          }
        }
      }
      if (row) {
        flush();
        rows.push(row);
        continue;
      }
      table = undefined;
    }
    const closed = closedEntries(line, bank);
    if (closed) {
      flush();
      rows.push(...closed);
      continue;
    }
    if (/\/\s*мес/i.test(line))
      line = line.replace(/\/\s*мес[.]?/gi, " в месяц");
    if (
      /^(плановые|регулярные) расходы/.test(section) &&
      !/планов|в месяц|ежемесяч|ежегод|квартал/i.test(line)
    )
      line = "Плановые расходы " + line;
    pending.push(line);
  }
  flush();
  labelRelated(rows);
  return rows;
}
