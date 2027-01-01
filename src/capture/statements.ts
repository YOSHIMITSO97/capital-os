import { inflateSync } from "fflate";
import type { Candidate } from "./parseCapture";
import { parseCapture, sanitizeCapture } from "./parseCapture";
import { debtColumns } from "./mixedDocument";
import { CaptureFileError, MAX_CHARS } from "./localDocuments";

const tooBig = () =>
  new CaptureFileError(
    "Для одного листа допустимо до 1 000 записей, 80 колонок и 125 000 символов. Разделите таблицу на части.",
  );
const invalid = () =>
  new CaptureFileError(
    "Не удалось проверить структуру XLSX. Сохраните таблицу в CSV без формул.",
  );
const normal = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^а-яa-z0-9%]+/g, " ")
    .trim();
const short = (v: string) => sanitizeCapture(v).trim().slice(0, 120);
function checkedRows(rows: string[][]) {
  if (
    rows.length > 1001 ||
    rows.some((r) => r.length > 80 || r.some((cell) => cell.length > 4096)) ||
    rows.flat().join("").length > MAX_CHARS
  )
    throw tooBig();
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}
// Parse one worksheet at a time. Do not execute macros, formulas, hyperlinks or relationships.
export function xlsxRows(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const int = (i: number) => view.getUint32(i, true),
    word = (i: number) => view.getUint16(i, true);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const files = new Map<string, () => string>();
  let end = bytes.length - 22;
  while (end >= Math.max(bytes.length - 65558, 0) && int(end) !== 0x06054b50)
    end--;
  if (
    end < 0 ||
    int(end) !== 0x06054b50 ||
    word(end + 10) > 256 ||
    word(end + 4) ||
    word(end + 6)
  )
    throw invalid();
  let offset = int(end + 16),
    size = 0;
  for (let n = 0; n < word(end + 10); n++) {
    if (int(offset) !== 0x02014b50) throw invalid();
    const checksum = int(offset + 16),
      pos = int(offset + 42),
      method = word(offset + 10),
      len = word(offset + 28),
      cs = int(offset + 20),
      us = int(offset + 24);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + len));
    if (
      word(offset + 8) & 1 ||
      int(pos) !== 0x04034b50 ||
      /vbaProject|macrosheets/i.test(name)
    )
      throw invalid();
    if (
      /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/i.test(name)
    ) {
      const start = pos + 30 + word(pos + 26) + word(pos + 28);
      if (
        start + cs > bytes.length ||
        files.has(name) ||
        ![0, 8].includes(method)
      )
        throw invalid();
      size += us;
      if (us > 4_000_000 || size > 9_000_000) throw tooBig();
      files.set(name, () => {
        const compressed = bytes.subarray(start, start + cs);
        const data =
          method === 0
            ? compressed
            : inflateSync(compressed, { out: new Uint8Array(us + 1) });
        if (data.length !== us) throw invalid();
        // Check the CRC of the actual uncompressed worksheet.
        let crc = 0xffffffff;
        for (const v of data) {
          crc ^= v;
          for (let j = 0; j < 8; j++)
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
        if (~crc >>> 0 !== checksum) throw invalid();
        return decoder.decode(data);
      });
    }
    offset += 46 + len + word(offset + 30) + word(offset + 32);
  }
  function xml(key: string) {
    const str = files.get(key)?.();
    if (!str || /<!DOCTYPE|<!ENTITY/i.test(str)) throw invalid();
    const doc = new DOMParser().parseFromString(str, "application/xml");
    if (doc.querySelector("parsererror")) throw invalid();
    return doc;
  }
  const texts = (e: Element) =>
    Array.from(
      e.getElementsByTagNameNS("*", "t"),
      (t) => t.textContent || "",
    ).join("");
  const shared = files.has("xl/sharedStrings.xml")
    ? Array.from(
        xml("xl/sharedStrings.xml").getElementsByTagNameNS("*", "si"),
        texts,
      )
    : [];
  const workbook = xml("xl/workbook.xml");
  const is1904 = /^(true|1)$/.test(
    workbook.querySelector("workbookPr")?.getAttribute("date1904") || "",
  );
  const sheets = [...files.keys()].filter((k) =>
    k.startsWith("xl/worksheets/"),
  );
  if (
    sheets.length !== 1 ||
    workbook.getElementsByTagNameNS("*", "sheet").length !== 1
  )
    throw new CaptureFileError(
      "У книги несколько листов. Сохраните нужный лист отдельно в XLSX или CSV.",
    );
  const rows: string[][] = [];
  const ws = xml(sheets[0]);
  for (const row of Array.from(ws.getElementsByTagNameNS("*", "row"))) {
    const cells: string[] = [];
    for (const cell of Array.from(row.getElementsByTagNameNS("*", "c"))) {
      if (cell.getElementsByTagNameNS("*", "f").length)
        throw new CaptureFileError(
          "Обнаружена формула. Для импорта сохраните копию только со значениями.",
        );
      const col = (cell.getAttribute("r") || "").match(/^[A-Z]+/)?.[0];
      const i = col
        ? [...col].reduce((r, c) => r * 26 + c.charCodeAt(0) - 64, 0) - 1
        : cells.length;
      if (i >= 80) throw tooBig();
      if (i < cells.length) throw invalid();
      const type = cell.getAttribute("t");
      const v = cell.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
      if (
        type === "e" ||
        (type === "s" && (!/^\d+$/.test(v) || shared[Number(v)] === undefined))
      )
        throw invalid();
      while (cells.length < i) cells.push("");
      cells.push(
        type === "s"
          ? shared[Number(v)]
          : type === "inlineStr"
            ? texts(cell)
            : v,
      );
    }
    if (cells.length) rows.push(cells);
    if (rows.length > 1001) throw tooBig();
  }
  return { rows: checkedRows(rows), is1904 };
}
export function csvRows(s: string) {
  const first = s.split(/\r?\n/, 12).map((l) => l.replace(/"[^"]*"/g, ""));
  const score = (c: string) =>
    first.reduce((n, r) => n + Math.min(r.split(c).length - 1, 5), 0);
  const sep = [";", "\t", "|", ","]
    .filter((c) => score(c) > 0)
    .sort((a, b) => {
      const count = (c: string) => first.filter((s) => s.includes(c)).length;
      return count(b) - count(a);
    })[0];
  if (!sep) return [];
  const rows: string[][] = [];
  let col = "",
    row: string[] = [],
    quoted = false;
  for (let i = 0; i <= s.length; i++) {
    const c = s[i];
    if (c === '"' && (quoted || !col)) {
      if (quoted && s[i + 1] === '"') {
        col += '"';
        i++;
      } else quoted = !quoted;
    } else if (
      !quoted &&
      (c === sep || c === "\n" || c === "\r" || c === undefined)
    ) {
      row.push(col.trim());
      col = "";
      if (c !== sep) {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (c === "\r" && s[i + 1] === "\n") i++;
      }
      if (row.length > 80 || rows.length > 1001) throw tooBig();
    } else if (c !== undefined) col += c;
  }
  if (quoted)
    throw new CaptureFileError(
      "Незакрытые кавычки. Проверьте разделители в CSV.",
    );
  return checkedRows(rows);
}
export const columnNames = {
  skip: "Пропустить",
  date: "Дата",
  title: "Описание",
  type: "Вид операции",
  amount: "Сумма со знаком",
  currency: "Валюта",
  debit: "Списание",
  credit: "Зачисление",
  bank: "Банк",
  last4: "Счёт ••••",
  externalId: "ID операции",
  category: "Категория",
  balance: "Собственные средства",
  limit: "Кредитный лимит",
  debt: "Задолженность карты",
  principal: "Основной долг",
  initialPrincipal: "Первоначальная сумма кредита",
  issued: "Дата выдачи",
  graceStart: "Начало льготного периода",
  graceDays: "Льготный период, дней",
  usedLimit: "Использованный лимит",
  cashRate: "Ставка за снятие, %",
  purchaseRate: "Ставка по покупкам, %",
  payment: "Платёж в месяц",
  dueDay: "Число платежа",
  debtStatus: "Статус обязательства",
  rate: "Ставка, %",
  graceEnd: "Льготный период до",
  dueDate: "Дата следующего платежа",
  minPayment: "Минимальный платёж",
  graceAmount: "Сумма для льготного периода",
  availableCredit: "Доступный кредит",
  blocked: "Заблокировано",
  payoff: "Досрочное погашение",
  fullCost: "ПСК, %",
  interest: "Проценты",
  termMonths: "Срок в месяцах",
  coupon: "Купон",
  maturity: "Погашение облигации",
  offerDate: "Дата оферты",
  amortization: "Амортизация",
  broker: "Брокер",
  assetClass: "Класс актива",
  ticker: "Тикер",
  isin: "ISIN",
  quantity: "Количество бумаг",
  lots: "Лоты",
  lotSize: "Размер лота",
  price: "Цена в деньгах",
  pricePercent: "Цена в %",
  nominal: "Номинал",
  accruedInterest: "НКД",
  fee: "Комиссия",
  averageCost: "Цена покупки",
  market: "Оценка позиции",
  result: "Финрезультат",
};
export type Col = keyof typeof columnNames;
const aliases: Partial<Record<Col, RegExp>> = {
  date: /^(дата( операции| платежа| оценки| сделки| и время)?|date|datetime|trade date)$/,
  title:
    /^(описание( операции)?|назначение( платежа)?|комментарий|description|name|наименование( инструмента)?|инструмент|получатель|примечание|контрагент|счет|название)$/,
  type: /^(вид|тип|операция|тип операции|вид операции|сделка|type|side)$/,
  amount:
    /^(сумма( в валюте счета| операции| платежа| сделки| со знаком)?|amount|сумма руб|сумма rub|изменение)$/,
  debit: /^(расход|списание|дебет|debit|сумма списания)$/,
  credit:
    /^(доход|зачисление|приход|поступление|кредит|credit|сумма зачисления)$/,
  currency: /^(валюта( операции| счета| платежа| цены| сделки)?|currency|ccy)$/,
  bank: /^(банк|bank)$/,
  last4: /^(последние цифры|номер счета|номер карты|last4)$/,
  category: /^(категория|category)$/,
  externalId: /^(id|id операции|идентификатор операции|transaction id)$/,
  balance: /^(собственные средства|остаток на счете|balance)$/,
  debt: /^(долг по карте|задолженность карты)$/,
  limit: /^(лимит карты|кредитный лимит)$/,
  principal: /^(основной долг|остаток основного долга)$/,
  initialPrincipal: /^(первоначальная сумма кредита|сумма выдачи)$/,
  issued: /^(дата выдачи|дата выдачи кредита)$/,
  graceStart: /^(начало льготного периода|льготный период с)$/,
  graceDays:
    /^(льготный период дней|длительность льготного периода дней|льготный период в днях)$/,
  usedLimit: /^(использованный лимит|использованный кредитный лимит)$/,
  cashRate: /^(ставка по снятию наличных|ставка за снятие)( %)?$/,
  purchaseRate: /^ставка по покупкам( %)?$/,
  payment: /^(платеж в месяц|ежемесячный платеж)$/,
  rate: /^(ставка %|годовая ставка|ставка)$/,
  graceEnd: /^(конец льготного периода|льготный период до)$/,
  dueDate: /^(ближайший платеж до|дата следующего платежа|срок платежа)$/,
  minPayment: /^(минимальный платеж|минимальный взнос)$/,
  graceAmount:
    /^(сумма для льготного периода|для сохранения льготного периода)$/,
  availableCredit:
    /^(доступный кредит|доступный лимит|доступный кредитный лимит)$/,
  blocked: /^(заблокировано|заблокированная сумма)$/,
  payoff: /^(сумма досрочного погашения|досрочное погашение)$/,
  fullCost: /^(пск|пск %|полная стоимость кредита %)$/,
  interest: /^(проценты|начисленные проценты)$/,
  termMonths: /^(срок кредита мес|срок в месяцах|срок мес)$/,
  coupon: /^(купон|размер купона|купон руб)$/,
  maturity: /^(дата погашения|срок погашения)$/,
  offerDate: /^(дата оферты|оферта)$/,
  amortization: /^(амортизация|амортизация руб)$/,
  ticker: /^(тикер|ticker|symbol|код бумаги|код цб|код инструмента)$/,
  isin: /^(isin|исин|isin код)$/,
  quantity: /^(количество( шт| бумаг| цб)?|штук|qty|quantity|units|шт)$/,
  lots: /^(лоты|количество лотов|лотов|lots)$/,
  lotSize: /^(размер лота|лотность|бумаг в лоте|lot size)$/,
  pricePercent:
    /^(цена %|цена в %|цена в % от номинала|процент от номинала|цена % от номинала)$/,
  broker: /^(брокер|broker)$/,
  assetClass: /^(класс актива|тип инструмента|класс|тип актива)$/,
  nominal: /^(номинал|face value)$/,
  accruedInterest: /^(нкд|нкд руб)$/,
  price: /^(цена( в деньгах| за штуку| сделки| руб)?|текущая цена|price)$/,
  averageCost:
    /^(средняя цена|средняя стоимость|цена покупки|средняя цена покупки)$/,
  market:
    /^(рыночная стоимость( позиции)?|стоимость позиции|оценка позиции|стоимость портфеля|market value)$/,
  fee: /^(комиссия( брокера)?|fee|commission)$/,
  result: /^(финансовый результат|прибыль|финрезультат)$/,
};
function infer(s: string): Col {
  return (
    (Object.keys(aliases) as Col[]).find((k) => aliases[k]!.test(normal(s))) ||
    "skip"
  );
}
export type Grid = {
  headers: string[];
  rows: string[][];
  map: Col[];
  excel: boolean;
  is1904: boolean;
};
export function gridOf(
  rows: string[][],
  excel = false,
  is1904 = false,
): Grid | undefined {
  const header = rows
    .slice(0, 20)
    .findIndex(
      (r) => debtColumns(r) || r.filter((c) => infer(c) !== "skip").length >= 2,
    );
  const idx = Math.max(0, header);
  if (header < 0 && rows[idx]?.some((c) => /^[+-]?\d/.test(c))) return;
  if (!rows[idx] || rows[idx].length < 2 || rows.length <= idx + 1) return;
  return {
    headers: rows[idx].map(short),
    rows: rows.slice(idx + 1),
    map: debtColumns(rows[idx]) || rows[idx].map(infer),
    excel,
    is1904,
  };
}
function dateValue(raw: string, excel: boolean, y1904: boolean) {
  if (excel && /^\d{4,5}(?:\.\d+)?$/.test(raw)) {
    const days = Math.trunc(Number(raw));
    if (days > 60)
      return new Date(
        Date.UTC(y1904 ? 1904 : 1899, y1904 ? 0 : 11, y1904 ? 1 : 30) +
          days * 86400000,
      )
        .toISOString()
        .slice(0, 10);
  }
  const s = raw.trim().split(/[ T]/)[0];
  const parts = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  const iso = parts
    ? parts[3] +
      "-" +
      parts[2].padStart(2, "0") +
      "-" +
      parts[1].padStart(2, "0")
    : s;
  if (
    /^\d{4}-\d{2}-\d{2}$/.test(iso) &&
    isFinite(Date.parse(iso)) &&
    new Date(iso).toISOString().slice(0, 10) === iso
  )
    return iso;
}
const currencyToken = /₽|€|\$|руб(?:лей|ля|ль)?\.?|rub|usd|eur|cny/gi;
// A single 3-digit separator is ambiguous for imported money. No silent rounding.
function decimal(raw: string, places = 2, excel = false) {
  // A currency marker between two numbers is not a thousands separator.
  if (raw.split(currencyToken).filter((part) => /\d/.test(part)).length > 1)
    return;
  let s = raw
    .toLowerCase()
    .trim()
    .replace(currencyToken, "")
    .replace(/%/g, "")
    .trim()
    .replace(/−/g, "-")
    .replace(/^\(([^()]+)\)$/, "-$1");
  if (/\s/.test(s)) {
    if (!/^[+\-]?\d{1,3}(?:\s+\d{3})+(?:[,.]\d+)?$/.test(s)) return;
    s = s.replace(/\s/g, "");
  }
  if (/^[+\-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(s)) s = s.replace(/,/g, "");
  if (/^[+\-]?\d{1,3}(?:\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".").replace(/^\+/, "");
  if (!/^-?\d{1,12}(?:\.\d{1,12})?$/.test(s)) return;
  const dec = s.split(".")[1] || "";
  if (dec.length > places || (!excel && places === 2 && dec.length === 3))
    return;
  return s;
}
function product(a: string, b: string, shift = 0) {
  const scale =
    (a.split(".")[1]?.length || 0) + (b.split(".")[1]?.length || 0) + shift;
  const digits = String(
    BigInt(a.replace(".", "")) * BigInt(b.replace(".", "")),
  ).padStart(scale + 1, "0");
  return scale
    ? (digits.slice(0, -scale) + "." + digits.slice(-scale))
        .replace(/0+$/, "")
        .replace(/\.$/, "")
    : digits;
}
function detectCurrency(s: string) {
  if (!s) return;
  const x = s.toUpperCase().replace(/\s|\./g, "");
  if (/^РУБ(?:ЛЕЙ|ЛЯ|ЛЬ)?$/.test(x)) return "RUB";
  return (
    (
      { "₽": "RUB", RUR: "RUB", "€": "EUR", $: "USD" } as Record<
        string,
        string
      >
    )[x] || (/^[A-Z]{3}$/.test(x) ? x : undefined)
  );
}
function typeOf(s: string) {
  const t = normal(s);
  if (
    /возврат|отмена|сторно|реверс|план|ожид|hold|refund|предстоящ|заблокир|начальный остаток|итог|отклон/.test(
      t,
    )
  )
    return "other";
  if (/пополнение брокер|перевод|transfer/.test(t)) return "transfer";
  if (/кредитн|погашени|взятие кредит|выдача кредит/.test(t)) return "other";
  if (/продажа|sell/.test(t)) return "sell";
  if (/покупка (акци|бумаг|облигац|фонда)|^покупка$|^buy$/.test(t))
    return "buy";
  if (/расход|дебет|списани|debit|оплата/.test(t)) return "expense";
  if (/доход|^кредит$|зачислен|поступлен|^credit$|дивиденд|купон/.test(t))
    return "income";
}
function assetOf(s: string) {
  const t = normal(s);
  return /облигац|офз|bond/.test(t)
    ? "bond"
    : /фонд|etf|fund/.test(t)
      ? "fund"
      : /акци|stock/.test(t)
        ? "stock"
        : /крипт|crypto/.test(t)
          ? "crypto"
          : /cs2/.test(t)
            ? "cs2"
            : /валют|currency/.test(t)
              ? "currency"
              : /недвиж|property/.test(t)
                ? "property"
                : /цифров|digital/.test(t)
                  ? "digital"
                  : undefined;
}
export function parseGrid(grid: Grid, today: string): Candidate[] {
  const { headers, rows, map, excel, is1904 } = grid;
  const used = map.filter((k) => k !== "skip");
  if (!used.length || new Set(used).size !== used.length)
    throw new CaptureFileError(
      "Проверьте назначение столбцов. Каждое поле можно выбрать только один раз.",
    );
  const results: Candidate[] = [];
  const debtMap = debtColumns(headers);
  const debtSheet = debtMap && map.every((key, i) => debtMap[i] === key);
  for (const [idx, row] of rows.entries()) {
    if (row.length > headers.length && row.slice(headers.length).some(Boolean))
      throw new CaptureFileError(
        "Число столбцов меняется. Проверьте разделитель и заголовки таблицы.",
      );
    const values: Partial<Record<Col, string>> = {};
    for (let j = 0; j < row.length; j++)
      if (
        row[j] &&
        map[j] &&
        map[j] !== "skip" &&
        !headers[j]?.includes("[скрыто]")
      )
        values[map[j]] = row[j].trim();
    if (!Object.keys(values).length) continue;
    if (map.every((item, i) => item === "skip" || infer(row[i] || "") === item))
      continue;
    if (debtSheet) {
      if (headers.every((v, i) => normal(v) === normal(row[i] || ""))) continue;
      const cells = headers.map((_, i) => row[i]?.trim() || "-");
      if (excel) {
        const due = map.indexOf("dueDay");
        if (due >= 0 && /^\d{4,5}$/.test(cells[due]))
          cells[due] = dateValue(cells[due], true, is1904) || cells[due];
      }
      const parsed = parseCapture(
        headers.join("|") + "\n" + cells.join("|"),
        today,
      );
      if (
        parsed.length !== 1 ||
        !["loan", "card"].includes(parsed[0].kind) ||
        (!parsed[0].fields.table && parsed[0].fields.status !== "Погашено")
      )
        throw new CaptureFileError(
          "Проверьте поля обязательства в строке " + (idx + 2),
        );
      const candidate = parsed[0];
      // The spreadsheet reader gets raw cell values without display formats.
      // A decimal fraction could represent either a unit rate or an Excel percent.
      if (
        excel &&
        values.rate &&
        !values.rate.includes("%") &&
        Number(candidate.fields.rate) > 0 &&
        Number(candidate.fields.rate) <= 1
      )
        candidate.issues.push(
          "Сверьте ставку с отображением процентов в Excel",
        );
      results.push(candidate);
      continue;
    }
    if (values.dueDay || values.debtStatus)
      throw new CaptureFileError(
        "Для числа платежа и статуса нужна таблица обязательств с указанием названия и остатка",
      );
    const c: Candidate = {
      title: short(
        values.title ||
          values.ticker ||
          values.isin ||
          values.type ||
          values.bank ||
          "Строка " + (idx + 2),
      ),
      kind: "other",
      fields: {},
      issues: [],
      snippet: "",
    };
    const issue = (s: string) => {
      if (!c.issues.includes(s)) c.issues.push(s);
    };
    if (
      values.amount &&
      [values.debt, values.limit, values.principal, values.balance].some(
        Boolean,
      )
    )
      issue(
        "В строке указаны и сумма операции, и остаток. Уточните назначение столбцов",
      );
    if (values.date) {
      c.date = dateValue(values.date, excel, is1904);
      if (!c.date) c.invalidDate = true;
    }
    if (!c.date)
      issue(values.date ? "Уточните дату операции" : "Нужна дата записи");
    if (c.date && c.date > today)
      issue("Будущая дата. Проверьте, является ли это планом");
    // Gather units before parsing strips currency tokens or computes the
    // total from quantity and price. Descriptions and tickers are not units.
    const currencies = new Set<string>();
    const declared = detectCurrency(values.currency || "");
    if (declared) currencies.add(declared);
    const collectCurrency = (value?: string) => {
      for (const token of value?.match(currencyToken) || []) {
        const code = detectCurrency(token);
        if (code) currencies.add(code);
      }
    };
    for (const key of [
      "amount",
      "debit",
      "credit",
      "balance",
      "debt",
      "market",
    ] as const)
      collectCurrency(values[key]);
    for (const k of [
      "bank",
      "broker",
      "ticker",
      "isin",
      "category",
      "externalId",
    ] as const) {
      if (values[k]) c.fields[k] = short(values[k]!);
    }
    if (c.fields.isin && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(c.fields.isin))
      issue("Проверьте ISIN");
    if (values.last4) {
      const last = values.last4.replace(/\D/g, "").slice(-4);
      if (last.length === 4) c.fields.last4 = last;
    }
    if (values.assetClass || values.ticker || values.isin || values.market) {
      const ac = assetOf((values.assetClass || "") + " " + c.title);
      if (ac) c.fields.assetClass = ac;
      if (!ac) issue("Уточните класс инструмента");
    }
    for (const k of [
      "dueDate",
      "graceEnd",
      "maturity",
      "offerDate",
      "issued",
      "graceStart",
    ] as const) {
      if (!values[k]) continue;
      const value = dateValue(values[k], excel, is1904);
      if (value) c.fields[k] = value;
      else issue("Уточните дату в поле «" + columnNames[k] + "»");
    }
    for (const k of [
      "quantity",
      "lots",
      "lotSize",
      "price",
      "pricePercent",
      "nominal",
      "averageCost",
      "fee",
      "rate",
      "result",
      "payment",
      "initialPrincipal",
      "graceDays",
      "usedLimit",
      "purchaseRate",
      "cashRate",
      "limit",
      "principal",
      "accruedInterest",
      "minPayment",
      "graceAmount",
      "availableCredit",
      "blocked",
      "payoff",
      "fullCost",
      "interest",
      "termMonths",
      "coupon",
      "amortization",
    ] as const) {
      if (!values[k]) continue;
      collectCurrency(values[k]);
      if (
        values[k].includes("%") &&
        ![
          "price",
          "pricePercent",
          "rate",
          "fullCost",
          "cashRate",
          "purchaseRate",
        ].includes(k)
      ) {
        issue("Проверьте единицу измерения поля «" + columnNames[k] + "»");
        continue;
      }
      const val = decimal(
        values[k],
        ["price", "averageCost", "pricePercent", "rate", "fullCost"].includes(k)
          ? 12
          : k === "quantity"
            ? 8
            : k === "lots" ||
                k === "lotSize" ||
                k === "termMonths" ||
                k === "graceDays"
              ? 0
              : 2,
        excel,
      );
      if (val === undefined || (val.startsWith("-") && k !== "result"))
        issue("Проверьте поле «" + columnNames[k] + "»");
      else c.fields[k] = val;
    }
    if (c.fields.lots) {
      if (!c.fields.lotSize || Number(c.fields.lotSize) <= 0)
        issue("Укажите размер лота");
      else {
        const units = BigInt(c.fields.lotSize) * BigInt(c.fields.lots);
        if (
          units > BigInt(Number.MAX_SAFE_INTEGER) ||
          (c.fields.quantity && Number(c.fields.quantity) !== Number(units))
        )
          issue("Число бумаг не совпадает с количеством лотов");
        else if (!c.fields.quantity) c.fields.quantity = String(units);
      }
    }
    if (values.price?.includes("%")) {
      delete c.fields.price;
      const pct = decimal(values.price, 8);
      if (pct && !c.fields.pricePercent) c.fields.pricePercent = pct;
      else if (c.fields.pricePercent !== pct)
        issue("Уточните цену в процентах");
    }
    if (c.fields.pricePercent) {
      if (!c.fields.nominal || !Number(c.fields.nominal))
        issue("Для цены в процентах нужен номинал");
      else {
        const price = product(c.fields.nominal, c.fields.pricePercent, 2);
        if (!c.fields.price) c.fields.price = price;
        else if (Number(price) !== Number(c.fields.price))
          issue("Номинал и процент расходятся с денежной ценой");
      }
      if (excel)
        issue(
          "Проверьте формат процентов в Excel. Ячейка может хранить долю единицы",
        );
    }
    if (
      excel &&
      (c.fields.rate ||
        c.fields.fullCost ||
        c.fields.purchaseRate ||
        c.fields.cashRate)
    )
      issue("Сверьте процентную ставку с форматом Excel");
    const named = typeOf(values.type || "");
    const category = typeOf(c.title);
    const security = !!(
      values.ticker ||
      values.isin ||
      values.market ||
      values.assetClass
    );
    let raw = values.amount,
      sign = 0;
    if (
      values.debt ||
      values.limit ||
      values.availableCredit ||
      values.graceDays ||
      values.usedLimit ||
      values.graceStart ||
      values.cashRate ||
      values.purchaseRate ||
      values.graceEnd
    ) {
      c.kind = "card";
      raw = values.principal || values.debt;
      if (
        values.principal &&
        values.debt &&
        decimal(values.principal) !== decimal(values.debt)
      )
        issue("Сверьте основной долг и общую задолженность карты");
      if (!values.principal && Number(c.fields.interest) > 0) {
        issue("Укажите основной долг без начисленных процентов");
        raw = "";
      }
    } else if (values.principal || values.initialPrincipal) {
      c.kind = "loan";
      raw = values.principal;
    } else if (values.balance) {
      c.kind = "account";
      raw = values.balance;
    } else if (security && (!named || named === "buy" || named === "sell")) {
      c.kind = named || "asset";
      raw = c.kind === "asset" ? values.market || values.amount : values.amount;
      if (!c.fields.quantity) issue("Уточните количество бумаг");
      if (c.fields.price && c.fields.quantity) {
        const total = product(c.fields.price, c.fields.quantity);
        if (!raw) {
          raw = total;
          c.fields.calculated = "quantity*price";
          issue("Стоимость рассчитана по цене и количеству. Сверьте сумму");
        } else if (Number(total) !== Math.abs(Number(decimal(raw))))
          issue(
            "Количество и цена расходятся с суммой. Проверьте комиссии и НКД",
          );
      }
      if (c.fields.assetClass === "bond")
        issue("Проверьте, включён ли накопленный купонный доход");
    } else {
      const dr = values.debit ? decimal(values.debit) : undefined,
        cr = values.credit ? decimal(values.credit) : undefined;
      if ((values.debit && !dr) || (values.credit && !cr))
        issue("Проверьте колонки списания и зачисления");
      if (values.credit?.includes("%") || values.debit?.includes("%"))
        issue("Проверьте единицы измерения");
      if (Number(dr) && Number(cr))
        issue("Списание и зачисление указаны одновременно");
      else if (Number(dr) || Number(cr)) {
        raw = Number(dr) ? values.debit : values.credit;
        sign = Number(dr) ? -1 : 1;
        if (values.amount) issue("Выберите источник суммы операции");
      }
      if (named === "other" || category === "other") c.kind = "other";
      else if (category === "transfer" || named === "transfer")
        c.kind = "transfer";
      else if (named === "buy" && !security) c.kind = "expense";
      else if (named === "sell" && !security) c.kind = "other";
      else if (named) c.kind = named;
      else if (sign) c.kind = sign < 0 ? "expense" : "income";
      else if (raw) c.kind = /^\s*[-−(]/.test(raw) ? "expense" : "income";
      if (c.kind === "income" && !named && !sign && !raw?.startsWith("+"))
        issue("Проверьте направление операции");
      if (c.kind === "other") issue("Уточните вид операции");
      if (c.kind === "transfer") issue("Уточните счета перевода");
      if (values.type && !named) issue("Проверьте вид операции");
    }
    if (raw) {
      const n = decimal(raw);
      if (n !== undefined && !raw.includes("%")) {
        const v = Number(n);
        if (
          (c.kind === "income" && v < 0) ||
          (c.kind === "expense" && sign > 0) ||
          (c.kind === "income" && sign < 0)
        )
          issue("Проверьте знак суммы");
        if (["card", "loan", "asset"].includes(c.kind) && v < 0)
          issue("Уточните знак остатка");
        c.amount = c.kind === "account" ? v : Math.abs(v);
        if (c.kind === "account" && v < 0)
          issue(
            "Проверьте овердрафт. Сохраните отрицательный остаток в черновике для сверки",
          );
      }
    }
    if (
      c.kind === "card" &&
      c.amount !== undefined &&
      c.fields.limit &&
      c.amount > Number(c.fields.limit)
    )
      issue("Долг выше лимита. Сверьте данные");
    if (c.amount === undefined) issue("Проверьте денежную сумму");
    if (currencies.size > 1 || (values.currency && !declared)) {
      c.fields.conflict_currency =
        currencies.size > 1 ? [...currencies].join(" / ") : "Неизвестная валюта";
      if (currencies.size > 1) issue("Не совпадают валюты");
    } else c.currency = [...currencies][0];
    if (!c.currency) issue("Уточните валюту");
    c.snippet = short(
      "Строка " +
        (idx + 2) +
        " · " +
        [c.date, c.title, raw, c.currency].filter(Boolean).join(" · "),
    );
    results.push(c);
  }
  if (!results.length)
    throw new CaptureFileError(
      "Нет строк для распознавания. Проверьте заголовок и выбранные поля.",
    );
  return results;
}
