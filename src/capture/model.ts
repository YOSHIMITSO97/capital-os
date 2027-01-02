import {
  project,
  validateEdit,
  defaults,
  classes,
  type Journal,
  type Position,
  type Operation,
} from "../core/journal";
import {
  catalog,
  proportional,
  units,
  type Instrument,
} from "../core/instruments";
import { parseMoney } from "../core/ledger";
import { positionCents } from "./lineTotal";
import { clampedDate } from "../core/schedule";
import { today, monthAt } from "../core/time";
import { hash } from "../storage/cipher";
import { sanitizeCapture, type Candidate } from "./parseCapture";

export const names = {
  account: "Счёт",
  income: "Доход",
  expense: "Расход",
  transfer: "Перевод",
  salary: "Зарплата · план",
  plan: "Расход · план",
  loan: "Кредит",
  card: "Кредитная карта",
  payment: "Погашение",
  asset: "Оценка актива",
  buy: "Покупка",
  sell: "Продажа",
  other: "Требует уточнения",
  goal: "Финансовая цель",
};
type FieldState =
  | "EXTRACTED"
  | "CALCULATED"
  | "ESTIMATED"
  | "REVIEW_REQUIRED"
  | "CONFLICT"
  | "MISSING"
  | "CONFIRMED";
type Evidence = {
  sourceType: "Фото" | "PDF" | "XLSX" | "CSV" | "Текст" | "Файл";
  method: "PASTED" | "OCR" | "TABLE" | "PDF_TEXT" | "RULES";
  ordinal: number;
  asOf?: string;
  // Field keys reference the row's source fingerprint and received timestamp.
  fields: Record<string, FieldState>;
  edits?: string[];
  prior?: { date?: string; amount?: number };
  verification?: "CONFIRMED" | "REVIEW_REQUIRED";
  confirmedAt?: string;
};
export type Row = Candidate & {
  evidence?: Evidence;
  externalKey?: string;
  id: string;
  source: string;
  ref: string;
  from: string;
  to: string;
  target: string;
  accept: boolean;
  skip: boolean;
  received: string;
  original: string;
  duplicate?: boolean;
  conflict?: string;
  manual?: boolean;
};
type Entry = {
  id: string;
  at: string;
  rows: Row[];
  opIds: string[];
  created: string[];
  before: Position[];
  guard: string;
  reversed?: string;
};
export type CaptureStore = {
  entries: Entry[];
  draft?: Row[];
  preferred?: string;
  templates?: Record<string, string>;
};
const uid = () => crypto.randomUUID();
export const digest = (obj: unknown) =>
  hash(new TextEncoder().encode(JSON.stringify(obj)));
const lockState = (j: Journal) =>
  digest([j.items, j.ops, j.history, j.goals, j.limits]);
const amount = (n?: number | string) => {
  if (n == null || n === "") throw Error("Укажите сумму");
  return parseMoney(String(n));
};
export const pos = (k: Candidate["kind"]) =>
  k === "asset"
    ? "asset"
    : k === "loan" || k === "card"
      ? "debt"
      : k === "account"
        ? "account"
        : null;
export const dest = (k: Candidate["kind"]) =>
  k === "transfer"
    ? "account"
    : k === "payment"
      ? "debt"
      : k === "buy" || k === "sell"
        ? "asset"
        : null;
const normal = (s: string) => s.toLowerCase().replace(/[^а-яёa-z0-9]/gi, "");
const safe = (s: string) => sanitizeCapture(s).trim().slice(0, 100);
const record = (r: Candidate) =>
  JSON.stringify([r.kind, r.title, r.date, r.amount, r.currency, r.fields]);
const keyName = (s: string) => normal(s).replaceAll("ё", "е");
const externalOperation = (k: Candidate["kind"]) =>
  ["transfer", "income", "expense", "payment", "buy", "sell"].includes(k);
const pending = (c: Candidate) =>
  externalOperation(c.kind) &&
  /(?:ожидает|в обработке|на проверке|отклон[её]н|заблокирован|отмен[её]н|не провед[её]н|pending|declined|reversed|on hold)/iu.test(
    [c.fields.status, c.title].join(" "),
  );
const excludedField =
  /(password|secret|cvv|cvc|pin|token|key|seed|phrase|externalId|original|otp)/i;
const structuredFields = (f: Candidate["fields"]) =>
  Object.fromEntries(
    Object.entries(f)
      .filter(
        ([k, v]) =>
          /^[a-zA-Z_]{1,30}$/.test(k) &&
          v &&
          safe(v) === v &&
          !/\d{10}/.test(v) &&
          !excludedField.test(k),
      )
      .map(([k, v]) => [k, v.slice(0, 80)]),
  );

function evidence(
  r: Candidate,
  source: string,
  ordinal: number,
  conflict: string,
): Evidence {
  const sourceType = source.match(/^(Фото|PDF|XLSX|CSV|Текст)(?:\s|$)/)?.[1] as
    Evidence["sourceType"] | undefined;
  const method = source.includes("вставка")
    ? "PASTED"
    : source.includes("OCR")
      ? "OCR"
      : sourceType === "CSV" || sourceType === "XLSX"
        ? "TABLE"
        : sourceType === "PDF"
          ? "PDF_TEXT"
          : "RULES";
  const fields: Evidence["fields"] = {
    kind: r.kind === "other" ? "REVIEW_REQUIRED" : "EXTRACTED",
    title: r.title ? "EXTRACTED" : "MISSING",
    amount:
      r.amount === undefined
        ? "MISSING"
        : r.estimated
          ? "ESTIMATED"
          : r.fields.calculated
            ? "CALCULATED"
            : "EXTRACTED",
    date: r.date ? "EXTRACTED" : "MISSING",
    currency: r.currency ? "EXTRACTED" : "MISSING",
  };
  for (const k of Object.keys(structuredFields(r.fields)))
    fields["fields." + k] = k.startsWith("conflict_")
      ? "CONFLICT"
      : "EXTRACTED";
  if (r.fields.currencySource) fields.currency = "CALCULATED";
  if (r.fields.inferredDate) fields["fields.dueDate"] = "CALCULATED";
  if (r.fields.dueDay && r.issues.some((x) => x.includes("число платежа")))
    fields["fields.dueDay"] = "REVIEW_REQUIRED";
  if (r.schedule)
    fields.schedule = r.fields.inferredYear ? "REVIEW_REQUIRED" : "EXTRACTED";
  if (conflict) fields.match = "CONFLICT";
  if (r.issues.length) fields.review = "REVIEW_REQUIRED";
  return {
    ordinal,
    sourceType: sourceType || "Файл",
    method,
    fields,
    asOf: r.date,
  };
}

function reviewedEvidence(r: Row, confirmedAt?: string): Evidence {
  const initial = r.evidence ?? evidence(r, r.source, 1, r.conflict || "");
  const edits = new Set(initial.edits);
  const prior = { ...initial.prior };
  // Compare only the transient parse output. Do not copy raw input or file names.
  if (r.original) {
    const [kind, title, date, value, currency, fields] = JSON.parse(r.original);
    if (kind !== r.kind) edits.add("kind");
    if (title !== r.title) edits.add("title");
    if (currency !== r.currency) edits.add("currency");
    if (date && date !== r.date) {
      edits.add("date");
      prior.date = date;
    }
    if ((value ?? undefined) !== r.amount) {
      edits.add("amount");
      if (typeof value === "number") prior.amount = value;
    }
    for (const k of Object.keys(structuredFields({ ...fields, ...r.fields })))
      if (fields[k] !== r.fields[k]) edits.add("fields." + k);
  } else if (r.manual) edits.add("manual");
  return {
    ...initial,
    ...(edits.size ? { edits: [...edits] } : {}),
    ...(Object.keys(prior).length ? { prior } : {}),
    verification: confirmedAt ? "CONFIRMED" : "REVIEW_REQUIRED",
    confirmedAt,
  };
}

function knownInstruments(j: Journal) {
  return [
    ...catalog,
    ...j.items.flatMap((p) => (p.customInstrument ? [p.customInstrument] : [])),
  ];
}
function resolveInstrument(r: Candidate, available: Instrument[]) {
  const f = r.fields;
  const ids = [f.ticker, f.isin]
    .map((id) => id?.trim().toUpperCase())
    .filter(Boolean);
  const issue = f.issue?.trim();
  const identified = !!(ids.length || issue);
  // A ticker is not evidence that a different ISIN belongs to the same asset.
  // Never invent an alias when the local catalog cannot verify the pair.
  const found = identified
    ? available.filter(
        (i) =>
          (!issue || (i.group === "bond" && i.name === "ОФЗ " + issue)) &&
          ids.every(
            (id) =>
              i.symbol.toUpperCase() === id || i.external.toUpperCase() === id,
          ),
      )
    : [];
  // A full name can disambiguate a CS2 display symbol shared by wear variants.
  const known =
    found.length === 1
      ? found[0]
      : found.find(
          (i) => i.name.toUpperCase() === r.title.trim().toUpperCase(),
        );
  const conflict =
    !known &&
    ids.length + Number(!!issue) > 1 &&
    (r.kind === "asset" || dest(r.kind) === "asset")
      ? "Тикер, ISIN или выпуск не подтверждают один инструмент. Сверьте реквизиты."
      : "";
  return { identified, known, conflict };
}
function match(
  r: Candidate,
  p: Position,
  { identified, known, conflict }: ReturnType<typeof resolveInstrument>,
) {
  if (pos(r.kind) !== p.kind || p.archived || conflict) return false;
  if (
    p.kind === "debt" &&
    (p.type === "Кредитная карта") !== (r.kind === "card")
  )
    return false;
  if (identified) return !!known && p.instrument === known.id;
  const title = keyName(r.title);
  const last4 = r.fields.last4 || r.fields.contract;
  if (last4 && /\d{4}/.test(p.name) && !p.name.includes(last4)) return false;
  return (
    (!!title && title === keyName(p.name)) ||
    !!(
      last4 &&
      r.fields.bank &&
      p.name.includes(last4) &&
      keyName(p.name).includes(keyName(r.fields.bank))
    )
  );
}

const isSameFact = (a: Row, b: Row) =>
  a.kind === b.kind &&
  a.amount === b.amount &&
  a.currency === b.currency &&
  a.date === b.date &&
  a.from === b.from &&
  a.to === b.to &&
  [
    "quantity",
    "fee",
    "feePercent",
    "interest",
    "ticker",
    "isin",
    "issue",
    "early",
    "bookValue",
  ].every((key) => a.fields[key] === b.fields[key]);
const sameExternalScope = (a: Row, b: Row) =>
  !!a.externalKey &&
  a.externalKey === b.externalKey &&
  !!a.from &&
  a.from === b.from;
const isSameId = (a: Row, b: Row) =>
  sameExternalScope(a, b) && isSameFact(a, b);
const externalScope = (r: Row) =>
  r.externalKey && r.from ? JSON.stringify([r.externalKey, r.from]) : "";
const matchKey = (c: Candidate, date?: string) =>
  JSON.stringify([
    c.kind,
    keyName(c.title),
    // Same provider and due day are not identifiers. Distinct table rows
    // with different terms remain separate positions. Identical terms
    // require explicit review rather than merging or double counting.
    ...(c.fields.table === "debt"
      ? [
          c.amount,
          c.currency,
          c.fields.rate,
          c.fields.payment,
          c.fields.dueDay,
          c.fields.limit,
        ]
      : []),
    ...(pos(c.kind) || c.kind === "goal" ? [] : [date, c.amount]),
  ]);
const opKey = (
  o: Pick<Operation, "kind" | "date" | "amount" | "from">,
  category?: string,
  note?: string,
) => JSON.stringify([o.kind, o.date, o.amount, o.from, category, note]);
function eachActive(j: Journal, visit: (r: Row) => void) {
  for (const entry of j.capture?.entries || []) {
    if (!entry.reversed) for (const row of entry.rows) visit(row);
  }
}

export async function makeRows(
  j: Journal,
  data: { source: string; text: string; candidates: Candidate[] }[],
  prior: Row[] = [],
) {
  const rows: Row[] = prior.map((r) => ({ ...r }));
  const day = today();
  const effective = (c: Candidate) => {
    if (c.invalidDate) return "";
    if (c.date) return c.date;
    if (c.kind === "plan") {
      if (c.fields.dueDate) return c.fields.dueDate;
      const n = Number(c.fields.dueDay);
      if (
        c.fields.monthly === "true" &&
        Number.isInteger(n) &&
        n >= 1 &&
        n <= 31
      ) {
        const month = day.slice(0, 7);
        const first = clampedDate(month, n);
        return first < day ? clampedDate(monthAt(month, 1), n) : first;
      }
    }
    return day;
  };
  const availableInstruments = knownInstruments(j);
  const incoming = data.flatMap((d) => d.candidates);
  const withId = incoming.some((c) => !!c.fields.externalId);
  const kinds = new Set<string>(incoming.map((c) => c.kind));
  const dates = new Set(incoming.map(effective));
  // Build once per input batch. Never concatenate the history inside a row loop.
  const seen = new Set<string>(),
    facts = new Set<string>(),
    operations = new Set<string>();
  const external = new Map<string, Row>();
  const index = (r: Row) => {
    seen.add(r.ref);
    if (r.skip) return;
    if (
      kinds.has(r.kind) &&
      (pos(r.kind) || r.kind === "goal" || dates.has(r.date || ""))
    )
      facts.add(matchKey(r, r.date));
    if (!withId) return;
    const key = externalScope(r);
    if (key && !external.has(key)) external.set(key, r);
  };
  if (data.some((d) => d.candidates.length)) {
    prior.forEach(index);
    eachActive(j, index);
    for (const o of j.ops) {
      if (o.void || o.plan || !dates.has(o.date) || !kinds.has(o.kind))
        continue;
      operations.add(opKey(o, o.category));
      operations.add(opKey(o, undefined, o.note));
    }
  }
  const report = project(j, undefined, today());
  const accounts = report.list.filter(
    (p) => p.kind === "account" && !p.archived,
  );
  const personalNames = new Set(
    report.list
      .filter(
        (p) => p.kind === "debt" && p.type === "Прочий долг" && !p.archived,
      )
      .map((p) => keyName(p.name).slice(0, 3)),
  );
  for (const c of [...prior.filter((r) => !r.skip), ...incoming])
    if (
      c.kind === "loan" &&
      c.fields.debtType === "Прочий долг" &&
      c.fields.status !== "Погашено"
    )
      personalNames.add(keyName(c.title).slice(0, 3));
  for (const d of data) {
    const doc = await digest(d.text || d.candidates.map(record));
    const snapshots = new Map<string, number>();
    const mixed = d.candidates.some(
      (c) => c.fields.table === "debt" || c.schedule,
    );
    for (const [idx, c] of d.candidates.entries()) {
      const f = c.fields;
      const date = effective(c);
      // Undated daily text may be repeated on a different day. Document replays remain idempotent.
      const byDay =
        !mixed && d.source.startsWith("Текст или диктовка") && !c.date;
      let ref: string;
      if (f.table === "debt" || f.status === "Погашено" || c.schedule) {
        const fields = { ...f };
        if (fields.inferredDate) delete fields.dueDate;
        // An undated schedule replayed next year is still the same source.
        // Do not turn a revised calendar inference into a new set of payments.
        const fingerprint =
          c.schedule && f.inferredYear && c.snippet
            ? await digest([
                "undated-schedule-1",
                c.snippet.trim().replace(/\s+/g, " "),
              ])
            : await digest([
                "snapshot-1",
                record({ ...c, fields }),
                c.schedule,
              ]);
        const ordinal = snapshots.get(fingerprint) || 0;
        snapshots.set(fingerprint, ordinal + 1);
        ref = await digest([fingerprint, ordinal]);
      } else {
        ref = await digest([doc, idx, record(byDay ? { ...c, date } : c)]);
      }
      const duplicate = seen.has(ref);
      seen.add(ref);
      const instrument = resolveInstrument(c, availableInstruments);
      const candidates = report.list.filter((p) => match(c, p, instrument));
      const target =
        candidates.length === 1 && f.status !== "Погашено"
          ? candidates[0]
          : undefined;
      const pick = (which: string, key?: string) => {
        const choices = report.list.filter(
          (p) => p.kind === which && !p.archived,
        );
        if (key) {
          const exact = choices.filter(
            (p) => keyName(key) && keyName(p.name) === keyName(key),
          );
          const named = exact.length
            ? exact
            : choices.filter(
                (p) => keyName(key) && keyName(p.name).includes(keyName(key)),
              );
          return named.length === 1 ? named[0].key : "";
        }
        return choices.length === 1 ? choices[0].key : "";
      };
      const hint = f.from || f.last4 || f.bank;
      const from =
        pick("account", hint) ||
        (!hint && accounts.find((p) => p.key === j.capture?.preferred)?.key) ||
        "";
      const { known, identified } = instrument;
      const isTrade = dest(c.kind) === "asset";
      const to =
        isTrade && identified
          ? report.list.find(
              (p) => !!known && p.instrument === known.id && !p.archived,
            )?.key || ""
          : pick(dest(c.kind) || "", f.to);
      const same =
        facts.has(matchKey(c, date)) ||
        (c.kind === "goal" &&
          j.goals.some((g) => keyName(g.name) === keyName(c.title)));
      const op = {
        kind: c.kind as Operation["kind"],
        amount: Math.round((c.amount || 0) * 100),
        date,
        from,
      };
      const similar =
        operations.has(opKey(op, f.category)) ||
        operations.has(opKey(op, undefined, c.title));
      const alias =
        f.status === "Погашено" &&
        f.debtType === "Прочий долг" &&
        keyName(c.title).length >= 3 &&
        personalNames.has(keyName(c.title).slice(0, 3));
      const conflict =
        f.status === "Погашено" && (alias || candidates.length)
          ? "Проверьте связь с действующим долгом. В истории будет только отметка без изменения остатка."
          : pending(c)
            ? "Операция не проведена. Исключите строку до получения подтверждения."
            : candidates.length > 1
              ? "Несколько совпадений. Выберите запись."
              : target
                ? "Сверьте остаток и способ обновления"
                : same || similar
                  ? "Возможно повторение или другой срез. Проверьте источник."
                  : identified && !known
                    ? "Нет однозначного инструмента в каталоге. Уточните идентификатор или подтвердите ручной учёт без привязки."
                    : "";
      const externalId = f.externalId?.trim();
      const externalKey =
        externalOperation(c.kind) &&
        externalId &&
        !externalId.includes("[скрыто]")
          ? await digest(["operation", externalId])
          : undefined;
      const row: Row = {
        ...c,
        title: safe(c.title),
        id: uid(),
        ref,
        received: new Date().toISOString(),
        source: safe(d.source),
        original: record(c),
        date,
        from,
        to,
        target: target?.key || "",
        accept: false,
        duplicate,
        conflict: instrument.conflict || conflict,
        skip: duplicate,
        externalKey,
      };
      delete row.invalidDate;
      const previous = external.get(externalScope(row));
      if (previous) {
        if (isSameId(row, previous)) row.skip = row.duplicate = true;
        else {
          // A manual correction retains its source fingerprint. Surface the
          // mismatch on replay, while stage still forbids a second posting.
          row.skip = row.duplicate = false;
          row.conflict =
            "Одинаковый ID операции при разных данных. Исключите спорную строку и сверьте выписку.";
        }
      }
      row.evidence = evidence(c, d.source, idx + 1, row.conflict || "");
      index(row);
      rows.push(row);
    }
  }
  // Resolve a single new account only when the current profile has none.
  const opened = rows.filter(
    (r) => !r.skip && r.kind === "account" && !r.target,
  );
  if (!accounts.length && opened.length === 1)
    for (const r of rows)
      if (
        !pos(r.kind) &&
        r.kind !== "goal" &&
        !r.from &&
        !r.fields.from &&
        !r.fields.last4 &&
        !r.fields.bank
      )
        r.from = opened[0].id;
  return rows;
}
export function needs(r: Row) {
  return !!(
    r.conflict ||
    r.issues.length ||
    r.estimated ||
    r.manual ||
    r.target ||
    !r.currency ||
    r.fields.feePercent ||
    r.kind === "goal" ||
    r.fields.scheduleDebt === "true" ||
    (r.kind === "income" && !!r.to) ||
    (r.kind === "salary" &&
      (!r.fields.payDay ||
        (!!r.fields.advanceDay && !r.fields.advanceAmount))) ||
    (r.kind === "plan" &&
      !r.fields.dueDate &&
      !r.fields.dueDay &&
      !r.fields.monthDay) ||
    ((r.kind === "card" || r.kind === "loan") && !!r.fields.interest) ||
    r.kind === "payment" ||
    r.kind === "sell" ||
    r.kind === "buy"
  );
}
const rank = (r: Row) => (!pos(r.kind) ? 1 : r.target ? 2 : 0);
const executionOrder = (a: Row, b: Row) =>
  rank(a) - rank(b) || (a.date || "").localeCompare(b.date || "");

// Conflict resolution can move a value from conflict_currency to the editable
// structured field. Neither source may contradict the ledger currency.
const unsupportedCurrency = (r: Row) =>
  (!!r.currency && r.currency !== "RUB") ||
  (!!r.fields.currency && r.fields.currency.trim().toUpperCase() !== "RUB");

function reviewReason(r: Row): string {
  if (r.duplicate) return "Источник уже учтён";
  if (r.kind === "other" || !r.title.trim()) return "Выберите тип и название";
  if (r.fields.status !== "Погашено") {
    if (r.amount == null) return "Укажите сумму";
    if (unsupportedCurrency(r))
      return "Сверьте сумму и валюту. Учёт ведётся в рублях";
    if (!pos(r.kind) && r.kind !== "goal" && !r.from) return "Выберите счёт";
    if (dest(r.kind) && !r.to) return "Укажите получателя";
  }
  if (!needs(r) || r.accept) return "";
  return (
    r.conflict ||
    r.issues[0] ||
    (r.estimated ? "Подтвердите приблизительную оценку" : "Проверьте параметры")
  );
}

// Preview and confirmation use exactly the same financial validation. On a
// failed batch bisect in execution order, keeping the already valid prefix.
// Never change the journal or post partly validated records in this pass.
export function partitionRows(j: Journal, rows: Row[]) {
  const reasons: Record<string, string> = {};
  const selected = rows.filter((r) => !r.skip);
  const candidates = selected
    .filter((r) => {
      const reason = reviewReason(r);
      if (reason) reasons[r.id] = reason;
      return !reason;
    })
    .sort(executionOrder);
  const valid: Row[] = [];
  function check(group: Row[]) {
    if (!group.length) return;
    try {
      stage(j, [...valid, ...group]);
      valid.push(...group);
    } catch (e) {
      if (group.length === 1) {
        reasons[group[0].id] =
          e instanceof Error ? e.message : "Проверьте запись";
        return;
      }
      const mid = Math.floor(group.length / 2);
      check(group.slice(0, mid));
      check(group.slice(mid));
    }
  }
  check(candidates);
  return {
    ready: selected.filter((r) => !reasons[r.id]),
    review: selected.filter((r) => reasons[r.id]),
    reasons,
  };
}

// A local edit can predate a draft saved from another device. Only retire
// rows that actually belonged to the reviewed batch, including exclusions.
export function otherDraftRows(j: Journal, rows: Row[]) {
  const submitted = new Set(rows.map((row) => row.id));
  return (j.capture?.draft || []).filter((row) => !submitted.has(row.id));
}

// Keep references within a pending batch, but invalidate approvals based on
// vanished positions. A detached snapshot must not silently open a position.
export function reviewLinks(j: Journal, rows: Row[]) {
  const live = new Set(j.items.map((p) => p.key));
  const pending = new Set(
    rows.filter((r) => !r.skip && !r.target && pos(r.kind)).map((r) => r.id),
  );
  const keep = (id: string) => (live.has(id) || pending.has(id) ? id : "");
  let changed = false;
  const result = rows.map((r) => {
    const from = keep(r.from);
    const to = keep(r.to);
    const target = live.has(r.target) ? r.target : "";
    if (r.from === from && r.to === to && r.target === target) return r;
    changed = true;
    return { ...r, from, to, target, accept: false, manual: true };
  });
  return changed ? result : rows;
}

export async function commitReady(j: Journal, rows: Row[]) {
  const { ready, review } = partitionRows(j, rows);
  if (!ready.length) throw Error("Нет готовых записей");
  const next = await commitRows(j, ready);
  const links = new Map(
    ready.filter((r) => pos(r.kind)).map((r) => [r.id, r.target || r.id]),
  );
  const remaining = [
    ...otherDraftRows(j, rows),
    ...review.map((r) =>
      clean({
        ...r,
        from: links.get(r.from) || r.from,
        to: links.get(r.to) || r.to,
        target: links.get(r.target) || r.target,
      }),
    ),
  ];
  next.capture!.draft = remaining.length
    ? reviewLinks(next, remaining)
    : undefined;
  return next;
}
export function stage(j: Journal, rows: Row[]) {
  const next: Journal = {
    ...j,
    items: j.items.map((p) => ({ ...p })),
    ops: [...j.ops],
    goals: [...j.goals],
  };
  const before: Position[] = [],
    created: string[] = [],
    opIds: string[] = [];
  const refs = new Set<string>(),
    external = new Set<string>();
  const availableInstruments = knownInstruments(j);
  const chosen = rows.filter((r) => !r.skip);
  if (!chosen.length) throw Error("Нет выбранных записей");
  if (chosen.length > 500)
    throw Error("До 500 строк за один импорт. Разделите пакет.");
  const withId = chosen.some((r) => r.externalKey);
  eachActive(j, (r) => {
    refs.add(r.ref);
    if (!withId) return;
    const key = externalScope(r);
    if (key) external.add(key);
  });
  const changed = new Set<string>();
  // Open positions before operations. Reconcile an existing closing snapshot
  // only AFTER the batch's same-day transactions, so they are not counted twice.
  for (const r of chosen.slice().sort(executionOrder)) {
    if (refs.has(r.ref))
      throw Error("Повтор источника. Исключите повторную строку.");
    refs.add(r.ref);
    if (pending(r))
      throw Error(
        "Непроведённая операция не меняет остаток. Исключите строку.",
      );
    const scope = externalScope(r);
    if (scope && external.has(scope))
      throw Error("ID операции уже есть на этом счёте. Проверьте выписку.");
    if (scope) external.add(scope);
    if (
      Object.keys(r.fields).some(
        (k) => k.startsWith("conflict_") && r.fields[k],
      )
    )
      throw Error("Выберите актуальные значения в спорных полях");
    if (r.kind === "other" || !r.title.trim())
      throw Error("Выберите тип и название");
    if (Object.values(r.fields).some((v) => v.startsWith("invalid:")))
      throw Error("Проверьте разделители и разряды суммы");
    // A closure notice is evidence only. Without a verified payment the
    // ledger must not silently discharge any existing balance or post cash.
    if (r.fields.status === "Погашено") {
      if ((r.kind !== "loan" && r.kind !== "card") || r.target)
        throw Error(
          "Погашение сохраняется только как отдельная отметка в истории",
        );
      continue;
    }
    if (unsupportedCurrency(r))
      throw Error(
        "Модель ведёт учёт в рублях. Сохраните валютную строку как черновик.",
      );
    const date = r.date || "",
      f = r.fields,
      kind = pos(r.kind),
      value = amount(r.amount);
    if (f.calculated === "quantity*price" && positionCents(f) !== value)
      throw Error(
        "Сверьте количество и цену. Расчётная сумма не совпадает с введённой",
      );
    const instrument = resolveInstrument(r, availableInstruments);
    if (instrument.conflict) throw Error(instrument.conflict);
    const plan = r.kind === "salary" || r.kind === "plan";
    if (!date || (!plan && date > today())) throw Error("Проверьте дату факта");
    if (
      r.kind === "plan" &&
      ((f.targetMonth && !date.slice(0, 7).endsWith(f.targetMonth)) ||
        (f.monthDay && !date.endsWith(f.monthDay)))
    )
      throw Error("Укажите дату плана по месяцу и дню из источника");
    const add = (
      k: Operation["kind"],
      n: number,
      opts: Partial<Operation> = {},
    ) => {
      const id = uid();
      next.ops.push({
        ...defaults,
        id,
        date,
        amount: n,
        kind: k,
        from: r.from,
        to: r.to,
        note: safe(r.title),
        category: safe(f.category || f.incomeType || r.title),
        ...opts,
      });
      opIds.push(id);
      return id;
    };
    if (r.schedule) {
      if (r.kind !== "plan" || !r.schedule.length || r.schedule.length > 120)
        throw Error("Проверьте график рассрочки");
      // Known payments do not imply a verified outstanding principal. A
      // complete, interest-free schedule can be recognised as debt explicitly.
      const recognise = f.scheduleDebt === "true";
      if (recognise) {
        if (
          !r.accept ||
          !f.rate ||
          amount(f.rate) !== 0 ||
          date < today() ||
          !value
        )
          throw Error("Подтвердите полный график 0% без оплаченных взносов");
        if (
          next.items.some(
            (p) =>
              p.kind === "debt" &&
              p.type === "Рассрочка" &&
              !p.archived &&
              keyName(p.name) === keyName(r.title),
          )
        )
          throw Error(
            "Такая рассрочка уже есть. Сверьте обязательство или укажите другое название.",
          );
        next.items.push({
          key: r.id,
          kind: "debt",
          type: "Рассрочка",
          name: safe(r.title),
          opening: value,
          date: today(),
          archived: false,
          due: date,
          payment: 0,
          term: r.schedule.length,
          rate: 0,
          contract: { scheme: "other" },
        });
        created.push(r.id);
      }
      let total = 0,
        last = "";
      for (const item of r.schedule) {
        const cents = amount(item.amount);
        if (!cents || item.date <= last)
          throw Error("Проверьте суммы и даты рассрочки");
        total += cents;
        last = item.date;
        add(recognise ? "payment" : "expense", cents, {
          ...(recognise ? { to: r.id } : {}),
          date: item.date,
          plan: true,
          category: "Рассрочка",
        });
      }
      if (
        !Number.isSafeInteger(total) ||
        total !== value ||
        r.schedule[0].date !== date
      )
        throw Error("Итог или первая дата не совпадает с графиком");
    } else if (r.kind === "goal") {
      if (!f.goalDate) throw Error("Укажите дату достижения цели");
      if (next.goals.some((g) => keyName(g.name) === keyName(r.title)))
        throw Error(
          "Цель с таким названием уже есть. Уточните название или исключите повтор.",
        );
      next.goals.push({
        id: r.id,
        name: safe(r.title),
        target: value,
        due: f.goalDate,
        linked: "",
        saved: 0,
      });
      created.push(r.id);
    } else if (kind) {
      const key = r.target || r.id;
      if (changed.has(key))
        throw Error("Два среза одного объекта. Оставьте один.");
      changed.add(key);
      const p = next.items.find((x) => x.key === key);
      const available =
        kind === "account" && f.available ? amount(f.available) : undefined;
      if (available !== undefined && available > value)
        throw Error(
          "Доступная сумма превышает собственные средства. Проверьте лимит и блокировки.",
        );
      const contract: NonNullable<Position["contract"]> = { ...p?.contract };
      if (kind === "debt") {
        if (f.dueDay && !/^(?:0?[1-9]|[12][0-9]|3[01])$/.test(f.dueDay))
          throw Error("Число платежа должно быть от 1 до 31");
        if (f.initialPrincipal) contract.original = amount(f.initialPrincipal);
        if (f.issued) contract.issued = f.issued;
        if (f.graceStart) contract.graceStart = f.graceStart;
        if (f.cashRate) contract.cashRate = amount(f.cashRate);
        if (r.kind === "card" && f.cashLimit) {
          amount(f.cashLimit);
          const caption = "Снятие до " + f.cashLimit + " ₽ в месяц";
          if (contract.cashTerms && contract.cashTerms !== caption)
            throw Error("Проверьте прежние условия снятия наличных по карте");
          contract.cashTerms = caption;
        }
        if (f.purchaseRate) contract.purchaseRate = amount(f.purchaseRate);
        if (f.fullCost) contract.fullCost = amount(f.fullCost);
        if (f.usedLimit) contract.usedLimit = amount(f.usedLimit);
        if (f.ownFunds) contract.ownFunds = amount(f.ownFunds);
        if (f.available) contract.spendable = amount(f.available);
        if (f.graceDays) {
          if (!/^\d{1,4}$/.test(f.graceDays))
            throw Error("Проверьте длительность льготного периода");
          contract.graceDays = Number(f.graceDays);
        }
        if (f.interest) {
          const interest = amount(f.interest);
          if (!p) contract.initialInterest = interest;
          else if (
            project(next, undefined, date).items.get(key)?.accrued !== interest
          )
            throw Error(
              "Сверьте начисленные проценты отдельно в журнале обязательств.",
            );
        }
      }
      const terms = {
        ...(Object.keys(contract).length ? { contract } : {}),
        ...(f.rate
          ? { missingRate: false }
          : !r.target
            ? { missingRate: true }
            : {}),
        ...(r.kind === "card" && (f.limit || f.graceEnd || f.graceAmount)
          ? {
              cardTerms: {
                asOf: date,
                ...(f.limit ? { limit: amount(f.limit) } : {}),
                ...(f.graceEnd ? { graceEnd: f.graceEnd } : {}),
                ...(f.graceAmount
                  ? { graceAmount: amount(f.graceAmount) }
                  : {}),
              },
            }
          : {}),
        ...(f.payment || f.minPayment
          ? { payment: amount(f.payment || f.minPayment) }
          : {}),
        ...(f.rate ? { rate: amount(f.rate) } : {}),
        ...(f.dueDate ? { due: f.dueDate } : {}),
        ...(f.termMonths ? { term: Number(f.termMonths) } : {}),
      };
      if (r.target) {
        if (
          !p ||
          p.kind !== kind ||
          p.archived ||
          date < p.date ||
          next.ops.some(
            (o) =>
              !o.void &&
              !o.plan &&
              (o.to === key || o.from === key) &&
              o.date > date,
          )
        )
          throw Error(
            "Проверьте объект. Срез старше последней записи или объект недоступен.",
          );
        if (
          kind === "debt" &&
          (p.type === "Кредитная карта") !== (r.kind === "card")
        )
          throw Error("Различаются виды обязательств");
        const current = project(next, undefined, date).items.get(key)!;
        const diff = value - current.balance;
        before.push({ ...p });
        if (kind === "debt") {
          if (diff)
            throw Error(
              "Изменение долга требует отдельного платежа или выдачи. Остаток не проведён.",
            );
          if (
            p.cardTerms &&
            terms.cardTerms &&
            (["limit", "graceEnd", "graceAmount"] as const).some(
              (k) => p.cardTerms?.[k] != null && terms.cardTerms?.[k] == null,
            )
          )
            throw Error(
              "Неполный срез карты. Уточните ранее известные лимит и условия льготы вручную.",
            );
          Object.assign(p, terms);
        } else if (kind === "asset") {
          if (
            instrument.identified &&
            (!instrument.known || instrument.known.id !== p.instrument)
          )
            throw Error("Уточните инструмент для переоценки");
          if (
            f.quantity &&
            (!p.instrument ||
              units(p.instrument, f.quantity) !==
                units(p.instrument, current.quantity!))
          )
            throw Error("Сверьте количество через покупку или продажу");
          add("value", value, {
            from: key,
            to: "",
            investment: {
              source: "CAPITAL Capture",
              approximate: !!r.estimated,
            },
          });
        } else {
          if (available !== undefined) p.available = available;
          if (diff)
            add(diff > 0 ? "add" : "subtract", Math.abs(diff), {
              from: key,
              to: "",
              category: "Сверка остатка",
            });
        }
      } else {
        const instrumentId =
          kind === "asset" ? instrument.known?.id : undefined;
        if (instrumentId && !f.quantity)
          throw Error("Укажите количество бумаг или единиц");
        next.items.push({
          key,
          kind,
          name: safe(r.title),
          opening: value,
          type:
            r.kind === "card"
              ? "Кредитная карта"
              : kind === "debt" &&
                  classes.debt.includes(f.debtType) &&
                  f.debtType !== "Кредитная карта"
                ? f.debtType
                : kind === "account" && classes.account.includes(f.accountType)
                  ? f.accountType
                  : kind === "asset" && f.assetClass === "property"
                    ? "Недвижимость"
                    : classes[kind][0],
          date,
          archived: false,
          rate: 0,
          payment: 0,
          due: "",
          term: 0,
          ...(kind === "debt" ? terms : {}),
          ...(kind === "asset"
            ? {
                valuation: {
                  source: "CAPITAL Capture",
                  approximate: !!r.estimated,
                },
              }
            : {}),
          ...(available !== undefined ? { available } : {}),
          ...(instrumentId
            ? { instrument: instrumentId, quantity: f.quantity }
            : {}),
        });
        created.push(key);
      }
    } else if (r.kind === "buy" || r.kind === "sell") {
      const asset = project(next, undefined, date).items.get(r.to);
      if (!asset || asset.kind !== "asset")
        throw Error(
          "Выберите актив. Новую бумагу сначала добавьте в портфель.",
        );
      if (
        instrument.identified &&
        (!instrument.known || instrument.known.id !== asset.instrument)
      )
        throw Error(
          "Идентификатор позиции отличается. Проверьте тикер, ISIN или разновидность актива.",
        );
      const quantity = asset.instrument ? f.quantity : undefined;
      const bookValue =
        r.kind === "sell"
          ? asset.instrument
            ? proportional(
                asset.balance,
                units(asset.instrument, quantity || ""),
                units(asset.instrument, asset.quantity!),
              )
            : amount(f.bookValue)
          : undefined;
      const tradeId = add(r.kind, value, {
        bookValue,
        quantity,
        investment: { source: "CAPITAL Capture", approximate: !!r.estimated },
      });
      if (f.fee && f.feePercent)
        throw Error("Укажите комиссию только одним способом");
      if (f.feePercent && amount(f.feePercent) > 10000)
        throw Error("Комиссия превышает 100%");
      const fee = f.fee
        ? amount(f.fee)
        : f.feePercent
          ? Number(
              (BigInt(value) * BigInt(amount(f.feePercent)) + 5000n) / 10000n,
            )
          : 0;
      if (fee)
        add("expense", fee, {
          category: "Комиссия",
          to: "",
          ...(asset.type === "Инвестиции"
            ? {
                investment: {
                  source: "CAPITAL Capture",
                  assetId: r.to,
                  role: "commission",
                  tradeId,
                },
              }
            : {}),
        });
    } else if (r.kind === "payment") {
      if (f.feePercent)
        throw Error(
          "Для погашения укажите комиссию в рублях в составе платежа и удалите процент",
        );
      const interest = amount(f.interest || 0),
        fee = amount(f.fee || 0);
      if (interest + fee > value)
        throw Error("Проценты и комиссия превышают сумму платежа");
      add("payment", value - interest - fee, {
        interest,
        fee,
        early: f.early === "true",
      });
    } else if (plan) {
      const payroll = r.kind === "salary";
      const shift = f.weekendShift;
      if (shift && shift !== "earlier" && shift !== "later" && shift !== "none")
        throw Error("Выберите правило переноса даты");
      const schedule: Partial<Operation> = {};
      if (shift === "earlier" || shift === "later" || shift === "none")
        schedule.shift = shift;
      if (f.interval) {
        if (!["1", "3", "12"].includes(f.interval) || payroll)
          throw Error(
            "Интервал плана расходов должен составлять 1, 3 или 12 месяцев",
          );
        schedule.interval =
          f.interval === "3" ? 3 : f.interval === "12" ? 12 : 1;
      }
      const regular = payroll || f.monthly === "true" || !!schedule.interval;
      if (payroll) {
        const employer = safe(f.employer || r.title).slice(0, 80);
        if (
          next.ops.some(
            (o) =>
              o.plan &&
              !o.void &&
              o.regular &&
              o.kind === "income" &&
              (!o.until || o.until >= date.slice(0, 7)) &&
              (o.payroll
                ? keyName(o.payroll.employer) === keyName(employer)
                : o.from === r.from &&
                  /^(зарплата|аванс|заработная плата)$/i.test(o.category)),
          )
        )
          throw Error(
            "Есть пересекающийся план зарплаты. Проверьте график или укажите другого работодателя.",
          );
        schedule.payroll = { employer, monthly: value };
        if (f.before) {
          const before = amount(f.before);
          if (before < value)
            throw Error(
              "Сумма после удержаний не должна превышать начисленную зарплату",
            );
          schedule.payroll.before = before;
          schedule.payroll.withheld = before - value;
        }
      }
      const part = payroll && f.advanceAmount ? amount(f.advanceAmount) : 0;
      if (
        payroll &&
        f.settlementAmount &&
        amount(f.settlementAmount) + part !== value
      )
        throw Error(
          "Аванс и окончательный расчёт не совпадают с месячным доходом",
        );
      if (part >= value) throw Error("Аванс должен быть меньше зарплаты");
      const opening = next.items.find(
        (p) => p.kind === "account" && p.key === r.from,
      )?.date;
      const stamp = (day: string | undefined) => {
        if (!day) return date;
        if (!/^\d{1,2}$/.test(day) || Number(day) < 1 || Number(day) > 31)
          throw Error("Проверьте число платежа или поступления");
        const dd = day.padStart(2, "0");
        const month = date.slice(0, 7);
        let first = month + "-" + dd;
        // A recurring day is a rule, not a dated fact. A new account can start
        // midway through the plan month. Never shift a one-off or backdate it.
        if (
          opening &&
          first < opening &&
          month === opening.slice(0, 7) &&
          regular
        )
          first = monthAt(month, 1) + "-" + dd;
        if (new Date(first).toISOString().slice(0, 10) !== first)
          throw Error(
            "В первом месяце плана нет такого числа. Проверьте дату вручную.",
          );
        return first;
      };
      if (part && (!f.payDay || +f.advanceDay === +f.payDay))
        throw Error("Укажите разные дни аванса и расчёта");
      if (part && !f.advanceDay) throw Error("Нужна дата аванса");
      if (part)
        add("income", part, {
          ...schedule,
          date: stamp(f.advanceDay),
          plan: true,
          regular: true,
          category: "Аванс",
        });
      add(payroll ? "income" : "expense", value - part, {
        date: stamp(payroll ? f.payDay : f.dueDay),
        ...schedule,
        ...(payroll ? { category: "Зарплата" } : {}),
        regular,
        plan: true,
      });
    } else {
      if (f.fee || f.feePercent)
        throw Error("Комиссию укажите отдельной строкой");
      if (r.kind !== "income" && r.kind !== "expense" && r.kind !== "transfer")
        throw Error("Неизвестный вид операции");
      if (
        r.kind === "income" &&
        r.to &&
        /дивиденд|купон/i.test(f.incomeType || r.title)
      ) {
        if (!r.accept) throw Error("Подтвердите инструмент и чистую выплату");
        add("income", value, {
          to: "",
          investment: {
            assetId: r.to,
            source: "CAPITAL Capture",
            role: "income",
            withheld: amount(f.withheld || "0"),
          },
        });
      } else {
        if (f.withheld)
          throw Error("Выберите инструмент для удержанного налога");
        add(r.kind, value);
      }
    }
  }
  const projection = project(next, undefined, today());
  validateEdit(next, j);
  return { next, projection, opIds, created, before };
}
// Free text and attachments are transient. Retain only validated labels and bounded structured evidence.
export function clean(r: Row): Row {
  const fields = structuredFields(r.fields);
  // A financial value can look like an identifier. Keep the existing
  // redaction intact and require review of any resulting change of terms.
  const issues = r.issues.map(safe);
  const warning =
    "Часть реквизитов скрыта. Повторно сверьте условия с источником.";
  const changed = Object.entries(r.fields).some(
    ([key, value]) =>
      value && !excludedField.test(key) && fields[key] !== value,
  );
  if (changed && !issues.includes(warning)) issues.unshift(warning);
  return {
    ...r,
    accept: changed ? false : r.accept,
    fields,
    title: safe(r.title),
    source: r.source.startsWith("Текст") ? "Текст" : "Файл",
    snippet: "",
    original: "",
    issues,
    evidence: reviewedEvidence(r),
  };
}
export async function commitRows(j: Journal, rows: Row[]) {
  const selected = rows.filter((r) => !r.skip);
  if (selected.some((r) => needs(r) && !r.accept))
    throw Error("Сначала проверьте спорные строки");
  const { next, opIds, created, before } = stage(j, rows);
  const at = new Date().toISOString();
  const entry: Entry = {
    id: uid(),
    at,
    rows: selected.map((r) => ({
      ...clean(r),
      accept: true,
      currency: r.currency || "RUB",
      evidence: reviewedEvidence(r, at),
    })),
    created,
    opIds,
    before,
    guard: await lockState(next),
  };
  const remaining = otherDraftRows(j, rows);
  next.capture = {
    ...j.capture,
    entries: [entry, ...(j.capture?.entries || [])],
    draft: remaining.length ? reviewLinks(next, remaining) : undefined,
  };
  return next;
}
export async function undo(j: Journal) {
  const [entry, ...rest] = j.capture?.entries || [];
  if (!entry || entry.reversed || entry.guard !== (await lockState(j)))
    throw Error(
      "После импорта журнал изменился. Автоматический откат недоступен.",
    );
  const created = new Set(entry.created),
    opIds = new Set(entry.opIds);
  if (j.signature?.reserve && created.has(j.signature.reserve))
    throw Error(
      "Счёт выбран для резерва. Перед отменой проверьте настройки резерва.",
    );
  if (
    [
      ...Object.keys(j.signature?.goals || {}),
      ...Object.keys(j.signature?.covers || {}),
    ].some((id) => created.has(id))
  )
    throw Error(
      "У импортированной цели есть фото или оформление. Проверьте обложку перед отменой.",
    );
  const next: Journal = {
    ...j,
    goals: j.goals.filter((g) => !created.has(g.id)),
    items: j.items
      .filter((p) => !created.has(p.key))
      .map((p) => entry.before.find((b) => b.key === p.key) || p),
    ops: j.ops.filter((p) => !opIds.has(p.id)),
    capture: {
      ...j.capture,
      entries: [{ ...entry, reversed: new Date().toISOString() }, ...rest],
    },
  };
  if (next.capture?.preferred && created.has(next.capture.preferred))
    delete next.capture.preferred;
  if (next.capture?.draft)
    next.capture.draft = reviewLinks(next, next.capture.draft);
  validateEdit(next, j);
  return next;
}
