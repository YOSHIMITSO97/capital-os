import { dayNumber } from "./dayNumber";
import { mixedDocument } from "./mixedDocument";
/** Pure extraction. No I/O, no balance writes, no automatic posting.
 * Major-unit amounts. A missing value is distinct from an explicit zero.
 * today is a local calendar day supplied by the calling profile (YYYY-MM-DD).
 */
export type Candidate = {
  kind:
    | "income"
    | "expense"
    | "transfer"
    | "salary"
    | "plan"
    | "loan"
    | "card"
    | "payment"
    | "account"
    | "asset"
    | "buy"
    | "sell"
    | "goal"
    | "other";
  title: string;
  amount?: number;
  currency?: string;
  date?: string;
  invalidDate?: boolean; // Transient: a supplied but invalid statement date.
  fields: Record<string, string>;
  estimated?: boolean;
  schedule?: { date: string; amount: number }[];
  issues: string[];
  snippet: string;
};

type Kind = Candidate["kind"];
type Reading = { start: number; end: number; value?: string; error?: string };
const words: Record<string, number> = {
  ноль: 0,
  нуль: 0,
  один: 1,
  одна: 1,
  одну: 1,
  одно: 1,
  два: 2,
  две: 2,
  три: 3,
  четыре: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  восемь: 8,
  девять: 9,
  десять: 10,
  одиннадцать: 11,
  двенадцать: 12,
  тринадцать: 13,
  четырнадцать: 14,
  пятнадцать: 15,
  шестнадцать: 16,
  семнадцать: 17,
  восемнадцать: 18,
  девятнадцать: 19,
  двадцать: 20,
  тридцать: 30,
  сорок: 40,
  пятьдесят: 50,
  шестьдесят: 60,
  семьдесят: 70,
  восемьдесят: 80,
  девяносто: 90,
  сто: 100,
  двести: 200,
  триста: 300,
  четыреста: 400,
  пятьсот: 500,
  шестьсот: 600,
  семьсот: 700,
  восемьсот: 800,
  девятьсот: 900,
  полтора: 1.5,
  полторы: 1.5,
  половина: 0.5,
  полмиллиона: 500000,
};
const factors: Record<string, number> = {
  тыща: 1000,
  тыщи: 1000,
  тыщ: 1000,
  тыщу: 1000,
  тысяча: 1000,
  тысячи: 1000,
  тысячу: 1000,
  тысяч: 1000,
  тыс: 1000,
  к: 1000,
  k: 1000,
  млн: 1e6,
  миллион: 1e6,
  миллиона: 1e6,
  миллионов: 1e6,
  кк: 1e6,
  kk: 1e6,
  млрд: 1e9,
  миллиард: 1e9,
  миллиарда: 1e9,
  миллиардов: 1e9,
};
const own = (dict: Record<string, number>, key: string) =>
  Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined;
const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[\u00a0\u202f\t]/g, " ")
    .replace(/[−–]/g, "-");
const noSpace = (s: string) => s.replace(/\s/g, "");
const exact = (n: bigint, scale: number) => {
  const raw = n.toString().padStart(scale + 1, "0");
  return scale === 0
    ? raw
    : (raw.slice(0, -scale) + "." + raw.slice(-scale))
        .replace(/0+$/, "")
        .replace(/\.$/, "");
};
function product(a: string, b: string, divide = 0) {
  const digits = (s: string) => s.split(".")[1]?.length || 0;
  return exact(
    BigInt(a.replace(".", "")) * BigInt(b.replace(".", "")),
    digits(a) + digits(b) + divide,
  );
}
function decimal(s: string) {
  const v = noSpace(s);
  if (v.length > 26) return;
  const i = Math.max(v.lastIndexOf("."), v.lastIndexOf(","));
  if (i < 0) return v.replace(/^0+(?=\d)/, "");
  if (
    /^\d{1,3}([.,]\d{3}){2,}$/.test(v) &&
    !(v.includes(",") && v.includes("."))
  )
    return v.replace(/[.,]/g, "");
  const pre = v.slice(0, i),
    post = v.slice(i + 1);
  if (pre.includes(v[i])) return;
  if (/[.,]/.test(pre) && !/^\d{1,3}([.,]\d{3})+$/.test(pre)) return;
  return exact(BigInt(pre.replace(/[.,]/g, "") + post), post.length);
}
/** Tokens retain offsets for field extraction, without replacing the evidence text. */
function readings(s: string): Reading[] {
  // Explicit place labels only. "Миллион двести" stays ambiguous.
  s = s.replace(
    /(^|[^а-яa-z\d.,])(\d{1,3})\s*(?:миллион(?:а|ов)?|млн)\s+(\d{1,3})\s*(?:тысяч[аиу]?|тыс)(?![а-яa-z])/g,
    (m, prefix, millions, thousands) =>
      prefix +
      String(Number(millions) * 1e6 + Number(thousands) * 1000).padEnd(
        m.length - prefix.length,
      ),
  );
  const tokens = Array.from(
    s.matchAll(/\d{1,3}(?: \d{3})+(?:[,.]\d+)?|\d+(?:[.,]\d+)*|[a-zа-я]+/g),
    (m) => ({ key: m[0], start: m.index!, end: m.index! + m[0].length }),
  );
  const result: Reading[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i],
      numeric = /^\d/.test(t.key);
    if (
      !numeric &&
      own(words, t.key) === undefined &&
      !/^(?:тысяч[ау]|миллион|миллиард)$/.test(t.key)
    )
      continue;
    if (numeric && /[a-zа-я]/.test(s[t.start - 1] || "")) continue;
    let j = i,
      sum = 0,
      group = 0,
      previous = Infinity,
      previousScale = Infinity,
      final: string | undefined,
      error: string | undefined;
    const adjacent = (k: number) =>
      k < tokens.length && !s.slice(tokens[k - 1].end, tokens[k].start).trim();
    for (; j < tokens.length && (j === i || adjacent(j)); j++) {
      const h = tokens[j],
        word = own(words, h.key),
        factor = own(factors, h.key);
      if (/^\d/.test(h.key)) {
        if (j !== i) break;
        final = decimal(h.key);
        if (final === undefined) {
          error = "Уточните десятичные и разрядные разделители";
          j++;
          break;
        }
        previous = -1;
        continue;
      }
      if (word !== undefined) {
        if (
          previous < 20 ||
          word >= previous ||
          (previous < 100 && word >= 10) ||
          (previous < 1000 && word >= 100)
        )
          break;
        group += word;
        previous = word;
        continue;
      }
      if (
        h.key === "с" &&
        adjacent(j + 1) &&
        tokens[j + 1].key === "половиной" &&
        j > i
      ) {
        if (final !== undefined && final.includes("."))
          error = "Уточните дробную часть суммы";
        else if (final !== undefined) final = final + ".5";
        else group += 0.5;
        previous = -1;
        j++;
        continue;
      }
      if (factor !== undefined && factor < previousScale) {
        if (
          /^[кk]$/.test(h.key) &&
          h.start !== tokens[j - 1].end &&
          adjacent(j + 1) &&
          !/^(?:руб|на|за|доллар|в|ежемесячно|тыс)/.test(tokens[j + 1].key)
        )
          break;
        if (final !== undefined) {
          final = product(final, String(factor));
          j++;
          break;
        }
        sum += (group || 1) * factor;
        group = 0;
        previous = Infinity;
        previousScale = factor;
        if (
          factor === 1000 &&
          adjacent(j + 1) &&
          /^\d/.test(tokens[j + 1].key)
        ) {
          j++;
          break;
        }
        continue;
      }
      break;
    }
    if (j === i) continue;
    let value = final ?? String(sum + group);
    if (sum && group > 0 && previousScale >= 1e6)
      error = "Неясен разряд после слова «миллион». Укажите сумму цифрами";
    const start = t.start,
      end = tokens[j - 1].end;
    if (
      /(?:^|\s|[:(])(?:минус|-)\s*$/.test(
        s.slice(Math.max(0, start - 16), start),
      )
    )
      value = "-" + value;
    if (value.split(".")[0].replace("-", "").length > 13)
      error = "Проверьте сумму или идентификатор";
    result.push({ start, end, value: error ? undefined : value, error });
    i = j - 1;
  }
  return result;
}

const months = [
  "янв",
  "фев",
  "мар",
  "апр",
  "май",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];
const pad = (n: number) => String(n).padStart(2, "0");
function iso(y: number, m: number, d: number) {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? dt.toISOString().slice(0, 10) : undefined;
}
const blank = (s: string) => " ".repeat(s.length);
const blanks = (v: string, re: RegExp) => v.replace(re, blank);
function note(c: Candidate, s: string) {
  if (!c.issues.includes(s)) c.issues.push(s);
}
function set(c: Candidate, k: string, v?: string) {
  if (v === undefined || v === "") return;
  if (c.fields[k] !== undefined && c.fields[k] !== v) {
    note(c, "В одном источнике найдены разные значения одного поля");
    c.fields["conflict_" + k] = v;
  } else c.fields[k] = v;
}
function dates(c: Candidate, s: string, today: string) {
  const [year, month] = today.split("-").map(Number);
  function write(before: string, date?: string) {
    if (!date) {
      note(c, "Уточните календарную дату");
      return;
    }
    const k =
      c.kind === "goal"
        ? "goalDate"
        : /дата выдачи|выдан/.test(before)
          ? "issued"
          : /(?:с |начало ).*(?:льгот|грейс)|льготн[а-я]* период с\s*$/.test(
                before,
              )
            ? "graceStart"
            : /^(?:\s*(?:по|до|[-—])\s*)$/.test(before) &&
                c.fields.graceStart &&
                !c.fields.graceEnd
              ? "graceEnd"
              : /льгот|грейс|беспроцент/.test(before)
                ? "graceEnd"
                : /оферт/.test(before)
                  ? "offerDate"
                  : /погашени/.test(before) && c.kind === "asset"
                    ? "maturity"
                    : /платеж|взнос|оплатить|платить|внести|платежа|платежу/.test(
                          before,
                        )
                      ? "dueDate"
                      : "";
    if (k) set(c, k, date);
    else if (c.date && c.date !== date)
      note(c, "Проверьте даты источника и операции");
    else c.date = date;
  }
  const ctx = (v: string, n: number) =>
    v
      .slice(Math.max(0, n - 40), n)
      .split(/[,;|\d]/)
      .at(-1) || "";
  let out = s.replace(
    /(?:^|[^\d.,])(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-](?:20\d\d|19\d\d|\d{2}))(?![\d.,]\d|\d)/g,
    (m: string, raw: string, i: number) => {
      let [y, mo, d] = raw.split(/[-./]/);
      if (y.length !== 4) {
        const old = y;
        y = d;
        d = old;
      }
      write(
        ctx(s, i),
        iso(
          y.length === 2 ? 2000 + Number(y) : Number(y),
          Number(mo),
          Number(d),
        ),
      );
      return blank(m);
    },
  );
  out = out.replace(
    /(?:^|[^а-я])(сегодня|вчера|завтра|через неделю)(?![а-я])/g,
    (m: string, d: string, i: number) => {
      const n =
        d === "сегодня" ? 0 : d === "завтра" ? 1 : d === "вчера" ? -1 : 7;
      const dt = new Date(today + "T00:00:00Z");
      dt.setUTCDate(dt.getUTCDate() + n);
      write(
        ctx(s, i),
        isNaN(dt.getTime()) ? undefined : dt.toISOString().slice(0, 10),
      );
      return blank(m);
    },
  );
  let payDays: string[] | undefined;
  if (c.kind === "salary")
    out = out.replace(
      /(?:^|[^\d])(\d{1,2})\s*(?:и|,)\s*(\d{1,2})\s*(?:числа|чисел)/g,
      (m, a, b) => {
        if (+a < 1 || +b < 1 || +a > 31 || +b > 31 || +a === +b || payDays)
          note(c, "Проверьте дни поступлений");
        else payDays = [String(+a), String(+b)];
        return blank(m);
      },
    );
  out = out.replace(
    /(?:^|[^а-я0-9])((?:(?:двадцать|тридцать) )?[а-я]+(?:ого|его)|\d{1,2})(?:-го)?\s+(числа|январ[ьяе]|феврал[ьяе]|март[ае]?|апрел[ьяе]|ма[йяе]|июн[ьяе]|июл[ьяе]|август[ае]?|сентябр[ьяе]|октябр[ьяе]|ноябр[ьяе]|декабр[ьяе])(?:\s+(20\d{2})(?!\d))?(?![а-я])/g,
    (m: string, d: string, when: string, yr: string, i: number) => {
      const day = dayNumber(d);
      if (!day || day > 31) {
        note(c, "Уточните день месяца");
        return blank(m);
      }
      const before = ctx(s, i);
      if (when === "числа")
        set(
          c,
          /аванс/.test(before) ||
            (c.kind === "salary" &&
              /аванс[^|;,]*$/.test(s.slice(Math.max(0, i - 90), i)))
            ? "advanceDay"
            : c.kind === "salary"
              ? "payDay"
              : "dueDay",
          String(day),
        );
      else {
        const mo =
          when.startsWith("ма") && !when.startsWith("мар")
            ? 5
            : months.indexOf(when.slice(0, 3)) + 1;
        if (yr) write(before, iso(+yr, mo, day));
        else {
          set(c, "monthDay", pad(mo) + "-" + pad(day));
          note(c, "Укажите год для календарной даты");
        }
      }
      return blank(m);
    },
  );
  if (payDays) {
    if (c.fields.advanceDay && payDays.includes(c.fields.advanceDay))
      set(
        c,
        "payDay",
        payDays.find((d) => d !== c.fields.advanceDay),
      );
    else if (c.fields.payDay && payDays.includes(c.fields.payDay))
      set(
        c,
        "advanceDay",
        payDays.find((d) => d !== c.fields.payDay),
      );
    else
      note(
        c,
        "Выплаты " +
          payDays.join(" и ") +
          " числа. Укажите день аванса и день окончательного расчёта.",
      );
  }
  if (/в следующем месяце/.test(out))
    set(
      c,
      "targetMonth",
      String(year + Number(month === 12)) + "-" + pad((month % 12) + 1),
    );
  else {
    const match = out.match(
      /(?:^|\s)в (январе|феврале|марте|апреле|мае|июне|июле|августе|сентябре|октябре|ноябре|декабре)(?![а-я])(?: (20\d\d))?/,
    );
    if (match) {
      const mo =
        match[1] === "мае" ? 5 : months.indexOf(match[1].slice(0, 3)) + 1;
      if (match[2]) {
        set(c, "targetMonth", match[2] + "-" + pad(mo));
        out = out.replace(match[0], blank(match[0]));
      } else {
        set(c, "targetMonth", pad(mo));
        note(c, "Укажите год для планового платежа");
      }
    }
  }
  return blanks(out, /\d{1,2}:\d{2}(?::\d{2})?/g);
}

/** Fail closed for labelled secrets. The caller must also avoid retaining raw files,
 * log messages and unconfirmed source text. Not all secrets can be recognized by syntax. */
export function sanitizeCapture(text: string): string {
  const hidden = "[скрыто]";
  return text
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(
      /(?:seed[- ]?(?:phrase|фраз[аы])?|сид[- ]?фраз[аы]|фраза восстановления|private[-_ ]?key|секретный ключ|приватный ключ|мнемоническая фраза|-----BEGIN [^\n]*PRIVATE KEY)[\s\S]*/gi,
      hidden,
    )
    .replace(
      /(?:парол[ья]|password|passphrase|api[-_ ]?key|ключ api|token\s*[:=]|bearer |(?:смс|sms|одноразовый)[ -]?код|код (?:из |для )?(?:смс|sms|подтверждения|безопасности|входа)|(?:^|[^а-яa-z])(?:cvv2?|cvc2?|cvс|otp|pin|пин)(?:[- ]?код)?(?=[ :\d=\n]|$))[^\r\n]*(?:\r?\n[ \t]*(?:[\da-zA-Z_-]{3,})[ \t]*(?=\n|$))?/gi,
      hidden,
    )
    .replace(
      /(?:sk-(?:proj-)?|gh[pousr]_|AKIA)[a-zA-Z0-9_\-]{12,}|[A-Fa-f0-9]{40,}|(?:0x)?[0-9a-f]{64,}/g,
      hidden,
    )
    .replace(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/gi, hidden)
    .replace(
      /(?:\+\d{1,3}[ (.-]*\d|[78][ (.-]*9)(?:[\s().-]*\d){9}(?!\d)/g,
      hidden,
    )
    .replace(/(?:\d[ \u00a0-]?){12,}\d/g, hidden)
    .replace(
      /((?:договор(?:а)?|номер карты|номер счета|номер счёта)\s*(?:№|#|N|:)?\s*)(?:[а-яa-z\d/-]{3,})(\d{4})(?!\d)/gi,
      "$1••••$2",
    )
    .replace(
      /(^|\n)(?:[a-z]{3,12}[ \t]+){11,23}[a-z]{3,12}(?=$|\n)/gi,
      "$1" + hidden,
    );
}
const banks: [RegExp, string][] = [
  [/совком/, "Совкомбанк"],
  [/альф/, "Альфа-Банк"],
  [/сбер/, "Сбербанк"],
  [/втб/, "ВТБ"],
  [/т[ -]?банк|тинькофф/, "Т-Банк"],
  [/промсвязь|псб/, "ПСБ"],
  [/газпромбанк/, "Газпромбанк"],
  [/озон банк/, "Озон Банк"],
  [/райффайзен/, "Райффайзенбанк"],
  [/яндекс банк/, "Яндекс Банк"],
  [/бкс/, "БКС"],
];
const bank = (s: string) => banks.find(([re]) => re.test(s))?.[1];
// Unknown brands can be read from an explicit OCR heading only. Keep the
// heading separate from the product and require a human to confirm it.
const bankHeading =
  /^банк\s+[«"]?[а-яёa-z-]{2,18}(?:\s+[а-яёa-z-]{2,16})?[»"]?$/i;
const currencyMap: [RegExp, string][] = [
  [/₽|руб|(?:^|[^a-z])(?:rub|rur)(?:$|[^a-z])|р\.(?:$|\s)/, "RUB"],
  [/\$|доллар|(?:^|[^a-z])usd(?:$|[^a-z])/, "USD"],
  [/€|евро|eur/, "EUR"],
  [/юан|cny/, "CNY"],
  [/тенге|₸|kzt/, "KZT"],
  [/фунт|£|gbp/, "GBP"],
  [/дирхам|aed/, "AED"],
  [/швейцарск|chf/, "CHF"],
  [/usdt/, "USDT"],
  [/(?:^|[^a-z])btc(?:$|[^a-z])/, "BTC"],
  [/эфир|ethereum|(?:^|[^a-z])eth(?:$|[^a-z])/, "ETH"],
];
const classes: [RegExp, string][] = [
  [/офз|облигац|bond|su\d{5}/, "bond"],
  [/акци[яиейю]|акций|лукойл|sber|lkoh|gazp|yndx|ydex|rosn/, "stock"],
  [/фонд|etf|бпиф|пай[а-я]*/, "fund"],
  [/валют/, "currency"],
  [
    /крипт|биткоин|эфир|btc|usdt|ethereum|bitcoin|solana|(?:^|[^a-z])eth(?:$|[^a-z])/,
    "crypto",
  ],
  [/cs ?2|скин|предмет кс/, "cs2"],
  [/цифров|nft/, "digital"],
  [/квартир|недвижим|жилой дом/, "property"],
  [/транспортное средство|автомобил[ья]/, "vehicle"],
];
const cats: [RegExp, string][] = [
  [/жиль[еея]|квартир|аренд|ипотек/, "Жильё"],
  [/столовая|ресторан|кофе|обед|ужин|завтрак|кафе/, "Кафе и рестораны"],
  [/продукт|еда|супермаркет|магазин/, "Продукты"],
  [/метро|проезд|такси|транспорт|бензин/, "Транспорт"],
  [/здоровье|аптек|лекарств|медицин/, "Здоровье"],
  [/связь|телефон|интернет/, "Связь"],
  [/коммуналь|жкх/, "Коммунальные услуги"],
  [/спорт|фитнес/, "Спорт"],
  [/подписк/, "Подписки"],
  [/одежд|обувь/, "Одежда"],
  [/налог/, "Налоги"],
  [/образован|курс/, "Образование"],
];
const expenseCategory = (s: string) => cats.find(([re]) => re.test(s))?.[1];
const cardRE =
  /кредитный лимит|кредитк|кредитн[а-я]* (?:банковск[а-я]* )?карт|лимит (?:по )?карт|льготн[а-я]* период|грейс|беспроцентн[а-я]* период/;
const privateDebt =
  /личн[а-я]* долг|долг перед|я должен (?:другу|родител|знаком)|должен другу|долг физлицу/;
const debtRE =
  /кредит|ипотек|рассрочк|заем|займ|основн[а-я]* долг|долг перед|личн[а-я]* долг|должен (?:другу|родител|знаком)|долг физлицу/;
const accountRE =
  /остаток (?:по )?счет[ау]|на счет[еу]|(?:^|[^а-я])счет(?:\s|$)|вклад|депозит|наличн|дебетов[а-я]* карт|кошел[ье]|сбережени|баланс|собственн[а-я]* средств/;
const salaried = /зарплат|заработн[а-я]* плат|(?:^|[^а-я])оклад|аванс/;
const paid =
  /получил[аи]?|пришл[аио]|поступил[аои]?|зачисл[а-я]*|начислил[а-я]*/;
const quarterly =
  /ежеквартал|раз в квартал|каждый квартал|раз в (?:три|3) месяца/;
const yearly = /ежегод|раз в год|каждый год/;
const recurring =
  /ежемесяч|кажд[а-я]* месяц|в месяц|(?:^|[^а-я])трачу|выплачиваю|регулярн/;
const future =
  /планир|(?:нужно|надо|предстоит) (?:за|о|вы|по)?платить|планов|предстоящ|заплачу|должен заплатить|в следующем месяце/;
const transfer =
  /перебросил[аи]?|перев[ео]л[аи]?|перевод |перевести |между (?:своими )?счетами/;
const isPlan = (s: string) =>
  recurring.test(s) || future.test(s) || quarterly.test(s) || yearly.test(s);
const repayment =
  /внес[лаи]* [^|;]+на (?:кредит|ипотек)|погасил|внес[лаи]* (?:досрочн[а-я]* )?(?:платеж|взнос)|заплатил[аи]? по кредит|досрочн[а-я]* погашени|платеж по кредиту/;
const cashCategory =
  /столовая|обед|продукт|кофе|кафе|завтрак|ужин|транспорт|такси|кино|аптек|аренд|метро|интернет|жиль[ея]|коммуналь|обувь|одежд|связь|проезд|бензин|здоровье/;
function classify(s: string): Kind {
  const cls = classes.find(([re]) => re.test(s))?.[1];
  if (
    /не (?:покупал|переводил|получал|платил|тратил|вносил|продавал)|отменен|отказано|неуспешн|операция отклонена/.test(
      s,
    )
  )
    return "other";
  if (/^(?:моя |долгосрочная )?(?:финансовая )?цель(?:\s|[:—-]|$)/.test(s))
    return "goal";
  if (/^премия(?: |$)/.test(s)) return "income";
  if (transfer.test(s)) return future.test(s) ? "other" : "transfer";
  if (repayment.test(s)) return future.test(s) ? "plan" : "payment";
  if (
    (paid.test(s) || /^доход/.test(s)) &&
    /купон|дивиденд|зарплат|преми|аванс|процент|возврат|аренд|доход/.test(s) &&
    !debtRE.test(s)
  )
    return "income";
  if (cardRE.test(s)) return "card";
  if (debtRE.test(s)) return "loan";
  if (salaried.test(s)) return "salary";
  if (/продал[аи]?|продажа /.test(s))
    return cls || /позици|актив|бумаг/.test(s) ? "sell" : "other";
  if (/купил[аи]?|покупк[аиу]/.test(s) && cls) return "buy";
  if (
    /инвестиц|портфел|брокер|(?:^|[^а-я])иис(?:$|[^а-я])|ценн[а-я]* бумаг|(?:^|[^а-я])актив(?:[а-я]+|$| )|isin/.test(
      s,
    ) ||
    (cls && cls !== "property" && cls !== "vehicle" && cls !== "currency")
  )
    return "asset";
  if (/снял[аи]? наличн|сняти[ея] наличн|внес[лаи]* наличн/.test(s))
    return "transfer";
  if (/расход|потратил|заплатил|оплатил|списан|купил|израсходовал/.test(s))
    return isPlan(s) ? "plan" : "expense";
  if (paid.test(s) && !/не получил/.test(s)) return "income";
  if (/платеж|плачу/.test(s) && !cashCategory.test(s) && !future.test(s))
    return "other";
  if (isPlan(s)) return "plan";
  if (/^недвижимость|^квартира\s+(?:за|на|стоимостью|ценой)/.test(s))
    return "asset";
  if (accountRE.test(s)) return "account";
  if (/(?:стоимость|оценка|стоит|оценил|владею|у меня есть)/.test(s) && cls)
    return "asset";
  if (cashCategory.test(s)) return "expense";
  return "other";
}

function segments(text: string) {
  const parts: string[] = [];
  let pending = "";
  // Preserve dates and decimal points. Keep adjacent fields in a product block.
  const rough = text
    .replace(/([0-9])\s*руб\.\s*(?=\d+\s*коп)/gi, "$1 руб ")
    .replace(
      /(руб|шт)\.(?=\s+\d{1,2}(?:[.\/-]\d{1,2}[.\/-]\d{2,4}|\s+(?:янв|фев|мар|апр|мая|июн|июл|авг|сен|окт|ноя|дек)))/gi,
      "$1",
    )
    .replace(
      /(тыс|млн|млрд|руб|шт)\.(?=\s+(?:руб|акци|в месяц|доллар|шт|по |и |на ))/gi,
      "$1",
    )
    .replace(/[!?;\r\n]+|[.]+(?=\s|$)/g, "\n")
    .replace(
      /(?:,\s*|\s+и\s+|\s+а\s+)(?=(?:моя |у меня |мне |есть |на |в |еще |также )?(?:зарплат[ауы]|аванс |кредитк|кредитн[а-я]* карт|кредит (?!с(?: |о сроком)|по )|ипотека|рассрочка|финансовая цель|цель |долг перед|офз |облигаци|недвижимость|предметы cs2|потратил|заплатил|перевел|купил|продал|получил|досрочно погасил|премия|инвестици|акци|наличными |на счет|продукт|жиль[еёя]|проезд|обед|май |транспорт|аренд|бензин|одежд|коммуналь|связь|подписк|кофе|такси|метро|аптек))/giu,
      "\n",
    );
  for (const raw of rough.split("\n")) {
    const current = raw.trim();
    if (!current) continue;
    const s = clean(current);
    if (
      (bank(s) ||
        bankHeading.test(s) ||
        /^(?:мои финансы|история |брокерский отчет)/.test(s)) &&
      !/[0-9]/.test(s) &&
      !salaried.test(s) &&
      !debtRE.test(s) &&
      !accountRE.test(s) &&
      !paid.test(s) &&
      !transfer.test(s) &&
      !readings(s).length &&
      current.length < 40
    ) {
      if (pending) parts.push(pending);
      pending = current;
      continue;
    }
    const last = clean(parts.at(-1) || ""),
      kind = classify(last);
    const salaryNote =
      kind === "salary" &&
      (/выходн|праздник|^выплат[ыа]|^окончательн/.test(s) ||
        (salaried.test(s) && /числа|приходит|^аванс/.test(s) && !paid.test(s)));
    const debtNote =
      (kind === "loan" || kind === "card") &&
      /^(?:остат[а-я]*|из них|в том числе|основн[а-я]* долг|первоначальн|текущ[а-я]* основн|использованн|свои средств|задолжен|долг|ставк|процент|пск|^[\d.,]+\s*%|полная стоимость|сумма|досрочн[а-я]* погашени|общий (?:кредитный )?лимит|лимит|кредитный лимит|минимальн|обязательн|кажд[а-я]* месяц|ежемесячн|платеж|следующ|ближайш|льготн|беспроцентн|грейс|для сохранен|дата|доступн|собственн|начислен|погашение|заблокирован|срок|по (?:кредитк|кредитно|карт|кредиту)|ничего не должен|(?:\d{1,2})[./])/i.test(
        s,
      ) &&
      !privateDebt.test(s) &&
      !/^остаток кредит[а-ы]* (?:в|от) /.test(s) &&
      !(/^(?:ежемесячн|кажд[а-я]* месяц)/.test(s) && cashCategory.test(s));

    const assetNote =
      kind === "asset" &&
      /^(?:рыноч|текущ|стоим|цена|средн|колич|номинал|нкд|амортиз|комисс|дата|оферт|выпуск|сумма|погашен|лот|размер лота|накопленн|купон|прибыль|результат|isin|тикер|валюта)/.test(
        s,
      );
    const accountNote =
      kind === "account" &&
      /^(?:баланс|остаток|доступн|заблокирован|собственн|сумма|дата|валюта)/.test(
        s,
      );
    const reportDate =
      ["asset", "loan", "card", "account"].includes(kind) &&
      /^(?:данные|сведения|актуальн[а-я]*|информация)\s+(?:на|от)\s+\d/.test(s);
    const valueOnly =
      /^[-+\d₽$€.,\s]+(?:руб[а-я]*|rub|usd|eur|доллар[а-я]*|%(\s*годовых)?|дн[яей]*)?$/i.test(
        s,
      ) &&
      /[:а-я]$/.test(last) &&
      kind !== "other";
    if (
      !pending &&
      parts.length &&
      last.length + current.length < 2200 &&
      (debtNote ||
        salaryNote ||
        assetNote ||
        accountNote ||
        valueOnly ||
        reportDate)
    ) {
      parts[parts.length - 1] += (valueOnly ? " " : " | ") + current;
    } else {
      parts.push(
        [pending, current]
          .filter(Boolean)
          .join(bankHeading.test(pending) ? " | " : " "),
      );
      pending = "";
    }
  }
  if (pending) parts.push(pending);
  return parts;
}
const labels: Record<Kind, string> = {
  income: "Поступление",
  expense: "Расход",
  transfer: "Перевод",
  salary: "Заработная плата",
  plan: "Плановый расход",
  loan: "Кредит",
  card: "Кредитная карта",
  payment: "Погашение",
  account: "Счёт",
  asset: "Инвестиции",
  buy: "Покупка",
  sell: "Продажа",
  goal: "Финансовая цель",
  other: "Уточните тип записи",
};
function prepare(c: Candidate, s: string, today: string) {
  const b = bank(s);
  if (c.kind === "transfer") {
    const withNames = s.split(/\s+(?:на|во?)\s+/);
    if (withNames.length > 1) {
      const from = bank(withNames.slice(0, -1).join(" ")),
        to = bank(withNames.at(-1)!);
      if (from) set(c, "from", from);
      if (to) set(c, "to", to);
    }
  } else {
    const header = c.snippet.split(" | ")[0];
    if (bankHeading.test(header) && !bank(clean(header))) {
      set(c, "bank", header);
      note(c, "Проверьте название банка и принадлежность продукта");
    } else if (b) set(c, "bank", b);
  }
  const state = c.kind === "loan" || c.kind === "card" || c.kind === "account";
  if (
    /около|примерно|приблизительно|ориентир|порядка|оценочн|где-то|≈|~/.test(s)
  )
    c.estimated = true;
  if (c.kind === "plan" && (quarterly.test(s) || yearly.test(s))) {
    set(c, "interval", quarterly.test(s) ? "3" : "12");
    if (quarterly.test(s) && yearly.test(s)) note(c, "Уточните периодичность");
  } else if (recurring.test(s)) set(c, "monthly", "true");
  if (c.kind === "loan") {
    const debtType = privateDebt.test(s)
      ? "Прочий долг"
      : /рассрочк/.test(s)
        ? "Рассрочка"
        : /ипотек/.test(s)
          ? "Ипотека"
          : undefined;
    if (debtType) {
      set(c, "debtType", debtType);
      c.title = debtType;
    }
  }
  if (c.kind === "account" && /наличн/.test(s)) {
    set(c, "accountType", "Наличные");
    c.title = "Наличные";
  }
  if (c.kind === "goal") {
    c.title = /погаш|долг/.test(s)
      ? "Погашение задолженности"
      : /капитал/.test(s)
        ? "Формирование капитала"
        : /резерв/.test(s)
          ? "Резервный фонд"
          : c.title;
    if (c.title === labels.goal) note(c, "Укажите название цели");
  }
  if (
    /(?:следующ[а-я]+|прошл[а-я]+|позапрошл[а-я]*) (?:недел|квартал)|послезавтра|позавчера/.test(
      s,
    )
  )
    note(c, "Укажите точную дату");
  if (c.kind === "salary") {
    const employer = s.match(/работодатель\s*[:—-]?\s*[«"]([^»"]{1,60})[»"]/);
    if (employer) set(c, "employer", employer[1]);
    if (/на руки|после налог/.test(s)) set(c, "net", "true");
    if (/выходн|праздник/.test(s))
      set(
        c,
        "weekendShift",
        /раньше|заранее|накануне|предыдущ/.test(s)
          ? "earlier"
          : /позже|следующ/.test(s)
            ? "later"
            : undefined,
      );
  }
  if (c.kind === "income" && /^премия(?: |$)/.test(s))
    note(c, "Убедитесь, что премия уже получена.");
  if (c.kind === "income") {
    const value = /дивиденд/.test(s)
      ? "Дивиденды"
      : /купон/.test(s)
        ? "Купоны"
        : /аванс/.test(s)
          ? "Аванс"
          : /зарплат/.test(s)
            ? "Зарплата"
            : /преми/.test(s)
              ? "Премия"
              : /аренд/.test(s)
                ? "Аренда"
                : /возврат/.test(s)
                  ? "Возврат"
                  : undefined;
    set(c, "incomeType", value);
    if (value) c.title = value;
  }
  if (c.kind === "payment" && /досрочн/.test(s)) set(c, "early", "true");
  if (c.kind === "plan" || c.kind === "expense") {
    const cat = expenseCategory(s);
    set(c, "category", cat);
    c.title = cat || c.title;
  }
  if (state && b) c.title += " · " + b;
  let v = s.replace(
    /(?:\*{1,4}|•+|оканчивается на\s*|последние цифры\s*)\s*(\d{4})(?!\d)/g,
    (m, d) => {
      set(c, "last4", d);
      return blank(m);
    },
  );
  v = v.replace(
    /договор[а-я]*\s*(?:№|#|n|:)?\s*([\d/-]*\d{4})(?!\d)/g,
    (m, d) => {
      set(c, "contract", d.slice(-4));
      return blank(m);
    },
  );
  if (c.kind === "plan") v = blanks(v, /раз в (?:три|3) месяца/g);
  if (["asset", "buy", "sell"].includes(c.kind)) {
    const assetClass = classes.find(([re]) => re.test(s))?.[1] || "other";
    set(c, "assetClass", assetClass);
    if (b && /брокер|иис|бкс|инвестиц/.test(s)) set(c, "broker", b);
    else delete c.fields.bank;
    v = v.replace(/[a-z]{2}[a-z0-9]{9}\d(?!\d)/g, (m) => {
      set(c, "isin", m.toUpperCase());
      return blank(m);
    });
    v = v.replace(/офз(?:-[а-я]+)?\s*(?:№|выпуск)?\s*(\d{5})/g, (m, d) => {
      set(c, "issue", d);
      return blank(m);
    });
    v = blanks(v, /cs ?2|ак-47|ak-47|m4a1-s|m4a4|иис[- ]?[123](?!\d)/g);
    const ticker = v.match(
      /(?:^|[^a-z])(?:тикер[: ]+([a-z][a-z\d.-]{0,11})|(sberp?|lkoh|rosn|gazp|ydex|yndx|btc|eth|usdt|sol))(?![a-z])/,
    );
    const id =
      (ticker?.[1] || ticker?.[2])?.toUpperCase() ||
      (/лукойл/.test(s)
        ? "LKOH"
        : /газпром(?!банк)/.test(s)
          ? "GAZP"
          : /роснефт/.test(s)
            ? "ROSN"
            : /биткоин/.test(s)
              ? "BTC"
              : undefined);
    set(c, "ticker", id);
    const title = c.fields.issue
      ? "ОФЗ " + c.fields.issue
      : id ||
        c.fields.isin ||
        (assetClass === "cs2"
          ? "CS2"
          : assetClass === "property"
            ? "Недвижимость"
            : "");
    if (title) c.title = c.kind === "asset" ? title : c.title + " · " + title;
  }
  const currencies = currencyMap
    .filter(([re]) => re.test(s))
    .map(([, id]) => id)
    .filter(
      (x) =>
        !(["asset", "buy", "sell"].includes(c.kind) && x === c.fields.ticker),
    );
  if (currencies.length > 1) {
    c.fields.conflict_currency = currencies.join(" / ");
    note(c, "Проверьте валюты и разделите суммы по валютам");
  } else if (currencies.length === 1) c.currency = currencies[0];
  if (/\[скрыто\]/.test(s)) note(c, "Часть реквизитов скрыта. Проверьте сумму");
  return dates(c, v, today);
}
function detectField(
  kind: Kind,
  before: string,
  after: string,
  percent: boolean,
) {
  const b = before.split(/[|;,]/).at(-1)?.trim() || "";
  if (/комисси[а-я]*|издержки/.test(b)) return percent ? "feePercent" : "fee";
  if (kind === "asset" || kind === "buy" || kind === "sell") {
    if (/размер лота|в одном лоте/.test(b)) return "lotSize";
    if (/^\s*лот/.test(after) || /количеств[ао] лотов/.test(b)) return "lots";
    if (/номинал/.test(b)) return "nominal";
    if (/нкд|накопленн[а-я]* купон/.test(b)) return "accruedInterest";
    if (/амортизаци/.test(b)) return "amortization";
    if (/купон/.test(b)) return percent ? "couponPercent" : "coupon";
    if (/прибыл|результат|убыток/.test(b))
      return percent ? "resultPercent" : "result";
    if (percent)
      return /по$|цен|котиров/.test(b) || /^\s*%\s*(?:от )?номинал/.test(after)
        ? "pricePercent"
        : "unknownPercent";
    if (/средн|приобретени/.test(b)) return "averageCost";
    if (/(?:^|\s)по$|цена|за штуку/.test(b)) return "price";
    if (
      /рыночная стоимость|сумма|(?:^|\s)за$|(?:^|\s)на$|всего|итого|(?:^|\s)стоимость$/.test(
        b,
      )
    )
      return "amount";
    if (
      /^\s*(?:шт|лот|акци|бумаг|облигаци|па[еий]|btc|eth|usdt|офз|предмет)/.test(
        after,
      ) ||
      /количеств|кол-во|единиц/.test(b)
    )
      return "quantity";
  }
  if (percent && kind === "card" && /сняти|наличн/.test(b)) return "cashRate";
  if (percent && kind === "card" && /покупк/.test(b)) return "purchaseRate";
  if (percent)
    return /пск|полная стоимость/.test(b)
      ? "fullCost"
      : kind === "loan" || kind === "card"
        ? "rate"
        : "unknownPercent";
  if (kind === "salary" && /аванс/.test(b)) return "advanceAmount";
  if (kind === "salary" && /окончательн/.test(b)) return "settlementAmount";
  if (kind === "loan" || kind === "card" || kind === "account") {
    if (/^(?:\s*мес[я.]|\s*месяц)/.test(after) || /срок.*мес/.test(b))
      return "termMonths";
    if (/^\s*(?:дн[ея]|день)/.test(after) && /льгот|грейс|беспроцент/.test(b))
      return "graceDays";
    if (/^(?:\s*лет|\s*год(?:а|\s|$))/.test(after)) return "termYears";
    if (/минимальн|мин\.? платеж|обязательн[а-я]* платеж/.test(b))
      return "minPayment";
    if (
      /для сохранения|льготн[а-я]* период|беспроцентн[а-я]* период|грейс/.test(
        b,
      )
    )
      return "graceAmount";
    if (/досрочн|сумма погашения|к закрытию/.test(b)) return "payoff";
    if (/заблокир|замороже|холд/.test(b)) return "blocked";
    if (/собственн|свои средства/.test(b)) return "ownFunds";
    if (/доступн|свободн|остаток лимита/.test(b))
      return /лимит|кредитн[а-я]* средств/.test(b)
        ? "availableCredit"
        : "available";
    if (/использованн[а-я]* лимит/.test(b)) return "usedLimit";
    if (/первоначальн[а-я]* сумм|сумма кредита|выдано/.test(b))
      return "initialPrincipal";
    if (/лимит|кредитк[а-я]* на$|кредитн[а-я]* карт[а-я]* на$/.test(b))
      return "limit";
    if (/пск|полная стоимость/.test(b)) return "fullCostAmount";
    if (/начисленн[а-я]* процент|проценты/.test(b)) return "interest";
    if (/ставк/.test(b)) return "unknownPercent";
    if (
      /взнос|платеж|плачу|выплачиваю|ежемесячно|платить/.test(b) ||
      /^\s*(?:руб[а-я.]*|₽)?\s*в месяц/.test(after)
    )
      return "payment";
    if (/основн[а-я]* долг|остаток основн[а-я]* долг/.test(b))
      return "principal";
    if (/задолжен|должен|долг|остаток кредит|остаток по кредит/.test(b))
      return "debt";
    if (kind === "card") return "ambiguous";
  }
  return "amount";
}

function extract(c: Candidate, s: string) {
  const fields = c.fields;
  const rs = readings(s);
  if (
    (c.kind === "card" || c.kind === "loan") &&
    /ничего не должен|не должен ничего|(?:задолженн?ост[ьи]|долг[а]?)\s*(?:[:—-]\s*)?(?:отсутствует|нет|погашен)|нет (?:долга|задолженности)|долгов нет/.test(
      s,
    )
  )
    set(c, "debt", "0");
  for (let j = 0; j < rs.length; j++) {
    const r = rs[j],
      before = s.slice(j ? rs[j - 1].end : 0, r.start),
      after = s.slice(r.end, rs[j + 1]?.start);
    if (r.error || !r.value) {
      note(c, r.error || "Проверьте сумму");
      continue;
    }
    const pct = /^\s*(?:%|процент)/.test(after);
    const key = detectField(c.kind, before, after, pct);
    let value = r.value;
    const unit = s.slice(r.start, r.end);
    if (
      /^[1-9]\d{0,2}[.,]\d{3}$/.test(unit) &&
      !["price", "quantity", "rate", "averageCost"].includes(key)
    ) {
      note(c, "Уточните разделитель разрядов и дробной части");
      continue;
    }
    if (key === "ambiguous" || key === "unknownPercent") {
      note(
        c,
        key === "ambiguous"
          ? "Это кредитный лимит или текущая задолженность?"
          : "Уточните вид процентной ставки и единицу измерения",
      );
      continue;
    }
    if (
      key === "amount" &&
      /^\s*(?:руб[а-я.]*|₽)/.test(after) &&
      rs[j + 1] &&
      /^\s*коп/.test(s.slice(rs[j + 1].end))
    ) {
      const kop = rs[++j].value;
      if (!kop || !/^\d{1,2}$/.test(kop) || value.includes(".")) {
        note(c, "Проверьте копейки");
        continue;
      }
      value += "." + kop.padStart(2, "0");
    }
    if (key === "amount" && c.kind === "expense")
      value = value.replace(/^-/, "");
    if (value.startsWith("-") && key !== "result" && c.kind !== "account")
      note(c, "Уточните знак и назначение операции");
    if (key === "amount" && /\.[0-9]{3}/.test(value))
      note(c, "Проверьте точность денежной суммы");
    if (key === "amount" && /^\s*коп/.test(after))
      value =
        (value.startsWith("-") ? "-" : "") +
        product(value.replace(/^-/, ""), "1", 2);
    set(c, key, value);
  }
  if (
    fields.termYears &&
    !fields.termMonths &&
    /^\d{1,2}$/.test(fields.termYears)
  )
    fields.termMonths = String(+fields.termYears * 12);
  if (
    c.kind === "salary" &&
    /до (?:налог|удержани|вычета)|грязными|брутто/.test(s)
  ) {
    if (fields.amount) set(c, "before", fields.amount);
    delete fields.amount;
    note(
      c,
      "Укажите в поле суммы месячный доход после удержаний. Сумма до удержаний хранится отдельно.",
    );
  }
  if (c.kind === "salary" && fields.settlementAmount) {
    const money = (s: string) =>
      /^\d{1,13}(?:\.\d{1,2})?$/.test(s)
        ? BigInt(s.split(".")[0] + (s.split(".")[1] || "").padEnd(2, "0"))
        : undefined;
    const advance = money(fields.advanceAmount || ""),
      final = money(fields.settlementAmount);
    if (advance === undefined || final === undefined)
      note(c, "Сверьте сумму окончательного расчёта и аванса");
    else if (!fields.amount) {
      fields.amount = exact(advance + final, 2);
      fields.calculated = "advance+settlement";
    } else if (money(fields.amount) !== advance + final)
      note(c, "Сумма аванса и расчёта отличается от месячной зарплаты");
  }
  if (c.kind === "card" && +fields.ownFunds > 0)
    note(
      c,
      "Собственные средства карты сохраняются в условиях. Учитывайте их отдельно на счёте без повторного ввода.",
    );
  if (c.kind === "card" || c.kind === "loan") {
    if (fields.principal && fields.debt && fields.principal !== fields.debt)
      note(c, "Отличаются основной долг и общая задолженность");
    const debt = fields.principal ?? fields.debt;
    if (fields.interest && !fields.principal && Number(fields.interest) > 0) {
      note(
        c,
        "Отделите основной долг от процентов. Укажите основной долг без начисленных процентов.",
      );
      delete fields.amount;
    }
    if (
      debt !== undefined &&
      !(fields.interest && !fields.principal && Number(fields.interest) > 0)
    ) {
      if (fields.amount !== undefined && fields.amount !== debt) {
        set(c, "initialPrincipal", fields.amount);
        delete fields.amount;
        note(c, "Проверьте исходную сумму и остаток");
      }
      set(c, "amount", debt);
    }
    if (
      fields.limit !== undefined &&
      fields.debt !== undefined &&
      +fields.debt > +fields.limit
    )
      note(c, "Задолженность выше лимита. Уточните состав долга");
  }
  if (c.kind === "goal" && !fields.goalDate)
    note(c, "Укажите срок достижения цели");
  if (c.kind === "account" && fields.ownFunds !== undefined)
    set(c, "amount", fields.ownFunds);
  if (c.kind === "asset" || c.kind === "buy" || c.kind === "sell") {
    if (
      fields.lots &&
      fields.lotSize &&
      !fields.lots.startsWith("-") &&
      !fields.lotSize.startsWith("-")
    )
      set(c, "quantity", product(fields.lots, fields.lotSize));
    if (fields.lots && !fields.lotSize) note(c, "Нужен размер лота в бумагах");
    if (fields.pricePercent) {
      if (
        fields.nominal &&
        !fields.pricePercent.startsWith("-") &&
        !fields.nominal.startsWith("-")
      )
        set(c, "price", product(fields.pricePercent, fields.nominal, 2));
      else note(c, "Нужен номинал облигации. Цена дана в процентах");
    }
    if (
      fields.quantity &&
      fields.price &&
      !fields.quantity.startsWith("-") &&
      !fields.price.startsWith("-")
    ) {
      const total = product(fields.quantity, fields.price);
      if (fields.amount === undefined) {
        fields.amount = total;
        fields.calculated = "quantity*price";
      } else if (fields.amount !== total)
        note(
          c,
          "Проверьте расхождение стоимости и произведения цены на количество",
        );
      if (fields.assetClass === "bond")
        note(c, "Уточните, включён ли накопленный купонный доход");
    }
    if (c.kind !== "asset" && !fields.quantity)
      note(c, "Укажите количество приобретённых или проданных единиц");
  }
  const raw = fields.amount;
  delete fields.amount;
  if (c.kind === "other") note(c, "Определите тип записи вручную");
  if (raw !== undefined && !fields.conflict_amount) {
    if (/^-?\d{1,13}(?:\.\d{1,2})?$/.test(raw)) c.amount = Number(raw);
    else note(c, "Уточните денежное значение до сохранения");
  }
  if (c.amount === undefined)
    note(
      c,
      c.kind === "card"
        ? "Укажите задолженность. Неиспользованный лимит не является остатком"
        : c.kind === "loan"
          ? "Уточните остаток основного долга"
          : "Уточните сумму",
    );
  if (
    c.amount === 0 &&
    ["income", "expense", "transfer", "payment", "sell", "buy"].includes(c.kind)
  )
    note(c, "Проверьте нулевую сумму операции");
  if (c.kind === "transfer" && fields.from && fields.from === fields.to)
    note(c, "Выберите разные счета перевода");
}
export function parseCapture(text: string, today: string): Candidate[] {
  return mixedDocument(sanitizeCapture(text), today, narrative, bank);
}
function narrative(cleaned: string, today: string) {
  const parts = segments(cleaned),
    out: Candidate[] = [];
  for (const fragment of parts) {
    const snippet = fragment.slice(0, 2200);
    const s = clean(snippet);
    let kind = classify(s);
    const prev = out.at(-1),
      carry =
        kind === "expense" &&
        prev?.kind === "plan" &&
        prev.fields.monthly === "true" &&
        /^на /.test(s) &&
        cashCategory.test(s);
    if (carry) kind = "plan";
    const c: Candidate = {
      kind,
      title: labels[kind],
      fields: {},
      issues: [],
      snippet,
    };
    if (carry) set(c, "monthly", "true");
    if (fragment.length > snippet.length)
      note(c, "Фрагмент слишком длинный. Разделите его на несколько записей");
    const safe = prepare(c, s, today);
    const uncertain =
      /\d ?[oоilі]{1,}(?:[ \d]|$)|[oоilі]\d[\d ]*(?:руб|₽|$)|[а-я][a-z]+[а-я]|[a-z][а-я]+[a-z]|с полтиной|с чем-то|с небольшим/.test(
        s,
      );
    if (uncertain) note(c, "Проверьте неясное число или ошибку распознавания");
    else extract(c, safe);
    // A named service with a billing day but no verb of settlement is a
    // prospective charge. Never post it as cash spent on the import date.
    if (
      (kind === "expense" || kind === "plan") &&
      c.fields.dueDay &&
      !/оплатил|заплатил|списан|потратил|купил|вчера|сегодня|прошл/.test(s) &&
      /интернет|мобильн[а-я]* связь|телефон|коммунальн|аренд|подписк|страхов/.test(
        s,
      )
    ) {
      c.kind = "plan";
      if (!c.fields.interval && !future.test(s)) c.fields.monthly = "true";
      if (/интернет/.test(s)) c.title = c.fields.category = "Интернет";
      else if (/мобильн[а-я]* связь/.test(s))
        c.title = c.fields.category = "Мобильная связь";
      if (!isPlan(s))
        note(c, "Проверьте ежемесячный график. Фактического списания пока нет");
    }
    if (kind === "plan" && !c.fields.category) {
      const description = snippet.match(
        /^((?:(?:плановые|регулярные)\s+)?расходы\s+на\s+[а-яё -]{2,45})\s*(?=[:₽\d])/i,
      )?.[1];
      if (description) c.fields.category = c.title = description.trim();
    }
    out.push(c);
  }
  return out;
}
