import { useEffect, useState, useMemo, useRef } from "react";
import {
  Clipboard,
  ScanText,
  FileClock,
  Mic,
  ChevronRight,
  Plus,
  FileText,
  RotateCw,
  Maximize2,
  Minimize2,
  Trash2,
} from "lucide-react";
import { project, sum, type Journal } from "../core/journal";
import { today, moscow, dateLabel, monthAt } from "../core/time";
import { shiftDay, clampedDate } from "../core/schedule";
import { rubles } from "../core/ledger";
import { RubleField } from "../ui/MoneyInput";
import { CaptureAmount, isCashField } from "./CaptureAmount";
import { changeScheduleYear, reviseSchedule } from "./editSchedule";
import { parseCapture, sanitizeCapture, type Candidate } from "./parseCapture";
import {
  names,
  makeRows,
  partitionRows,
  otherDraftRows,
  reviewLinks,
  commitReady,
  undo,
  pos,
  dest,
  stage,
  needs,
  clean,
  type Row,
} from "./model";
import { CaptureFiles } from "./files";
import { amendLine, positionCents } from "./lineTotal";

import { useDraft } from "../storage/drafts";
import {
  captureMoney,
  TableTotals,
  ReviewGroups,
  EditSheet,
  Schedule,
} from "./Review";
import "./review.css";
const labels: Record<string, string> = {
  employer: "Работодатель",
  before: "До удержаний",
  debt: "Задолженность в источнике",
  amount: "Сумма",
  termYears: "Срок, лет",
  fullCostAmount: "ПСК в деньгах",
  calculated: "Методика",
  resultPercent: "Доходность, %",
  couponPercent: "Купон, %",
  isin: "ISIN",
  externalId: "ID операции",
  status: "Состояние операции",
  payDay: "День зарплаты",
  advanceDay: "День аванса",
  advanceAmount: "Аванс",
  weekendShift: "Перенос выходного",
  net: "После налогов",
  withheld: "Удержанный налог, ₽",
  currencySource: "Валюта",
  inferredDate: "Дата определена по числу платежа",
  cashLimit: "Лимит снятия в месяц",
  table: "Таблица",
  inferredYear: "Год требует проверки",
  fundedMonth: "Обеспеченный месяц",
  payment: "Платёж",
  rate: "Ставка, %",
  fullCost: "ПСК, %",
  interest: "Проценты",
  limit: "Лимит",
  availableCredit: "Доступный кредит",
  available: "Доступно",
  ownFunds: "Свои средства",
  blocked: "Заблокировано",
  payoff: "Полное погашение",
  principal: "Основной долг",
  minPayment: "Минимальный платёж",
  goalDate: "Срок достижения",
  interval: "Интервал в месяцах",
  debtType: "Вид обязательства",
  accountType: "Тип счёта",
  initialPrincipal: "Первоначальная сумма кредита",
  issued: "Дата выдачи",
  purchaseRate: "Ставка по покупкам, %",
  cashRate: "Ставка за снятие, %",
  graceStart: "Начало льготного периода",
  settlementAmount: "Окончательный расчёт",
  graceDays: "Длительность льготы, дней",
  usedLimit: "Использованный лимит",
  graceEnd: "Льготный период до",
  graceAmount: "Для льготы",
  dueDate: "Платёж до",
  dueDay: "День платежа",
  termMonths: "Срок, мес.",
  category: "Категория",
  incomeType: "Тип дохода",
  monthly: "Ежемесячно",
  targetMonth: "Месяц",
  monthDay: "День",
  from: "Откуда",
  to: "Куда",
  early: "Досрочно",
  fee: "Комиссия",
  feePercent: "Комиссия, %",
  ticker: "Тикер",
  quantity: "Единиц",
  price: "Цена",
  averageCost: "Средняя цена",
  assetClass: "Класс актива",
  nominal: "Номинал",
  pricePercent: "Процент номинала",
  lots: "Лотов",
  lotSize: "Бумаг в лоте",
  accruedInterest: "НКД",
  coupon: "Купон",
  maturity: "Погашение",
  offerDate: "Оферта",
  amortization: "Амортизация",
  result: "Результат",
  broker: "Брокер",
  issue: "Выпуск",
  bank: "Банк",
  last4: "Последние цифры",
  contract: "Договор",
  bookValue: "Списать с оценки, ₽",
};
const detail: Partial<Record<Row["kind"], string[]>> = {
  goal: ["goalDate"],
  card: [
    "limit",
    "graceDays",
    "minPayment",
    "dueDate",
    "graceEnd",
    "graceAmount",
    "rate",
  ],
  loan: [
    "rate",
    "payment",
    "dueDay",
    "dueDate",
    "initialPrincipal",
    "termMonths",
  ],
  payment: ["interest", "fee"],
  salary: ["employer", "weekendShift", "payDay", "advanceDay", "advanceAmount"],
  asset: ["ticker", "quantity"],
  buy: ["quantity", "fee"],
  sell: ["quantity", "bookValue", "fee"],
};
const desc = (r: Row) =>
  r.estimated
    ? "Оценка"
    : r.manual
      ? "Уточнено вручную"
      : r.duplicate
        ? "Дубликат"
        : r.target
          ? "Сверка"
          : "Новая запись";
function reviseField(r: Row, key: string, value: string) {
  const fields = { ...r.fields, [key]: value };
  if (pos(r.kind) !== "debt") return fields;
  if (key === "dueDate") {
    fields.dueDay = value ? String(Number(value.slice(-2))) : "";
    delete fields.inferredDate;
  }
  if (key === "dueDay") {
    delete fields.dueDate;
    delete fields.inferredDate;
    if (/^([1-9]|[12][0-9]|3[01])$/.test(value)) {
      const day = Number(value),
        base = today(),
        month = base.slice(0, 7);
      fields.dueDate =
        clampedDate(month, day) < base
          ? clampedDate(monthAt(month, 1), day)
          : clampedDate(month, day);
      fields.inferredDate = "true";
    }
  }
  return fields;
}
const fieldName = (key: string) =>
  key.startsWith("conflict_")
    ? "Расхождение · " + (labels[key.slice(9)] || "Значение")
    : labels[key] || key;
const methods = {
  PASTED: "Текст из снимка или PDF",
  OCR: "Распознавание",
  PDF_TEXT: "Слой текста",
  RULES: "Разбор текста",
  TABLE: "Таблица",
};
const display = (key: string, v: string) => {
  if (key === "calculated")
    return v === "quantity*price"
      ? "Количество × цена"
      : v === "advance+settlement"
        ? "Аванс + расчёт"
        : v;
  if (key === "weekendShift")
    return v === "earlier"
      ? "Предыдущий рабочий день"
      : v === "later"
        ? "Следующий рабочий день"
        : "Без переноса";
  if (v === "true") return "Да";
  if (v === "false") return "Нет";
  return v;
};
function pages(
  page: number,
  set: (p: number) => void,
  length: number,
  size: number,
) {
  if (length <= size) return null;
  const total = Math.ceil(length / size);
  return (
    <div className="sigRow">
      <button disabled={!page} onClick={() => set(page - 1)}>
        Назад
      </button>
      <small aria-live="polite">
        {page + 1} / {total}
      </small>
      <button disabled={page + 1 >= total} onClick={() => set(page + 1)}>
        Далее
      </button>
    </div>
  );
}
function HistoryRows({ rows }: { rows: Row[] }) {
  const [offset, setOffset] = useState(0);
  return (
    <>
      {pages(offset, setOffset, rows.length, 12)}
      {rows.slice(offset * 12, offset * 12 + 12).map((r) => (
        <details key={r.id}>
          <summary>
            {r.title} · {captureMoney(r.amount, r.currency)}
          </summary>
          {r.evidence?.sourceType || r.source} ·{" "}
          {r.evidence && methods[r.evidence.method]} · {r.date} ·{" "}
          {r.estimated ? "Оценка" : "Подтверждено"}
          <Schedule row={r} />
          {Object.entries(r.fields)
            .filter(([k]) => k !== "table")
            .map(([k, v]) => (
              <div key={k}>
                {fieldName(k)} · {display(k, v)}
              </div>
            ))}
        </details>
      ))}
    </>
  );
}

export type CaptureEntry = "voice" | "text" | "documents" | "photos" | "table";
type Props = {
  entry?: CaptureEntry;
  journal: Journal;
  save: (
    j: Journal | (() => Promise<Journal>),
    done: (saved: Journal) => void,
  ) => void;
  hidden: boolean;
  navigate: (s: string) => void;
  busy: boolean;
};

type InputDraft = {
  rows?: Row[];
  text: string;
  mode: CaptureEntry;
  last?: { ids: string[]; text: string; mode: CaptureEntry };
  editing?: string;
  composing: boolean;
  replacing: boolean;
};
export function Capture({
  journal: j,
  save,
  navigate,
  hidden,
  busy,
  entry = "text",
}: Props) {
  const { initial, updateDraft, clearDraft } = useDraft<InputDraft>("capture");
  const restoreFiles = !!useDraft("files").initial;
  const [mode, choose] = useState<CaptureEntry>(
    restoreFiles ? "documents" : initial?.mode || entry,
  );
  const [historyPage, history] = useState(0);
  const [expanded, expand] = useState(false);
  const [last, remember] = useState(initial?.last);
  const [replacing, replace] = useState(initial?.replacing || false);
  const [editing, edit] = useState(initial?.editing);
  const [composing, compose] = useState(
    restoreFiles || (initial?.composing ?? !!initial?.text),
  );
  const [suggestions, suggest] = useState<Candidate[] | null>(null);
  const [rows, set] = useState<Row[]>(() =>
      reviewLinks(j, initial?.rows || j.capture?.draft || []),
    ),
    [text, write] = useState(initial?.text || ""),
    [page, view] = useState(0),
    [err, warn] = useState(""),
    [pending, wait] = useState(false),
    [templates, map] = useState(j.capture?.templates || {});
  const [preferred, prefer] = useState(j.capture?.preferred || "");
  const active = useRef(false),
    input = useRef<HTMLTextAreaElement>(null);

  const showInput = !rows.length || composing;
  const hasInput = text.trim().length > 0;
  const selection = rows.find((r) => r.id === editing);
  // Persist only the uncommitted changes, without document originals or snippets.
  useEffect(() => {
    const changed = rows.length && rows !== j.capture?.draft;
    if (!changed && !text && !last) return clearDraft();
    updateDraft({
      text: sanitizeCapture(text),
      mode,
      editing,
      composing,
      replacing,
      last,
      rows: changed ? rows.map(clean) : undefined,
    });
  }, [
    rows,
    text,
    mode,
    editing,
    composing,
    replacing,
    last,
    updateDraft,
    clearDraft,
    j.capture?.draft,
  ]);
  useEffect(() => {
    suggest(null);
    if (!text.trim() || text.length > 32000 || hidden) return;
    const timer = setTimeout(() => suggest(parseCapture(text, today())), 500);
    return () => clearTimeout(timer);
  }, [text, hidden]);
  // Keep the keyboard responsive when editing a long offline journal.
  // Never allow confirmation against a stale projection.
  const [delayed, setDelayed] = useState(rows);
  const delay = j.ops.length > 5000 || rows.length > 100;
  const waiting = delay && rows !== delayed;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setDelayed(rows), 240);
    return () => clearTimeout(timer);
  }, [rows, waiting]);
  const current = useMemo(() => project(j, undefined, today()), [j]);

  const partition = useMemo(
    () =>
      waiting
        ? {
            ready: [],
            review: rows.filter((r) => !r.skip),
            reasons: {} as Record<string, string>,
          }
        : partitionRows(j, rows),
    [j, rows, waiting],
  );
  const { ready, review, reasons } = partition;
  const result = useMemo(() => {
    try {
      if (waiting) return { error: "Обновление расчёта…" };
      if (!ready.length) return {};
      const staged = stage(j, ready);
      const schedule = staged.next.ops
        .slice(j.ops.length)
        .filter((o) => o.plan)
        .map((o) => ({ ...o, date: shiftDay(o.date, o.shift) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      return { p: staged.projection, schedule };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Проверьте значения" };
    }
  }, [j, ready, waiting]);
  const choices = [
    ...current.list.filter((p) => !p.archived),
    ...rows
      .filter(
        (r) =>
          r.fields.status !== "Погашено" && !r.skip && !r.target && pos(r.kind),
      )
      .map((r) => ({ name: r.title, kind: pos(r.kind), key: r.id })),
  ];

  const count = rows.filter((r) => !r.skip);
  const matches = rows.filter((r) => r.duplicate || r.conflict || r.target);
  const update = (r: Row, x: Partial<Row>) => {
    warn("");
    set((a) =>
      a.map((v) => (v.id === r.id ? amendLine(v, { accept: false, ...x }) : v)),
    );
  };
  const context = {
    ...j,
    capture: {
      entries: j.capture?.entries || [],
      ...j.capture,
      templates,
      preferred,
    },
  };
  async function run(task: () => Promise<void>) {
    if (active.current) return false;
    active.current = true;
    wait(true);
    warn("");
    try {
      await task();
      return true;
    } catch (e) {
      warn(e instanceof Error ? e.message : "Проверьте значения");
      return false;
    } finally {
      wait(false);
      active.current = false;
    }
  }
  function append(
    data: { source: string; text: string; candidates: Candidate[] }[],

    retry?: { text: string; mode: CaptureEntry },
  ) {
    return run(async () => {
      if (!data.some((d) => d.candidates.length))
        throw Error("Не удалось выделить запись. Уточните назначение и сумму.");
      const prior =
        retry && replacing && last
          ? rows.filter((r) => !last.ids.includes(r.id))
          : rows;
      if (
        prior.length + data.reduce((n, d) => n + d.candidates.length, 0) >
        500
      )
        throw Error("До 500 строк за один импорт. Разделите пакет.");
      const batch = await makeRows(context, data, prior);
      if (retry) {
        remember({ ...retry, ids: batch.slice(prior.length).map((r) => r.id) });
        write("");
        replace(false);
      }
      set(batch);
      compose(false);
      expand(false);
      input.current?.blur();
      window.scrollTo(0, 0);
    });
  }
  function reopen(retry = false) {
    if (retry && last) {
      write(last.text);
      choose(last.mode);
    }
    replace(retry);
    compose(true);
    warn("");
    window.scrollTo(0, 0);
  }
  function clearInput() {
    if (
      hasInput &&
      !confirm("Очистить поле ввода? Записи в пакете сохранятся.")
    )
      return;
    if (!rows.length) clearDraft();
    write("");
    replace(false);
    warn("");
    expand(false);
  }
  async function analyze() {
    if (text.length > 100_000) {
      warn(
        "До 100 000 символов за раз. Разделите описание и добавьте сообщения по очереди.",
      );
      return;
    }
    const raw = sanitizeCapture(text);
    const candidates = parseCapture(raw, today());
    const fromPhoto = mode === "photos";
    if (fromPhoto)
      for (const row of candidates)
        row.issues.push("Сверьте с оригиналом сумму, дату и назначение.");

    await append(
      [
        {
          text: raw,
          source: fromPhoto ? "Фото · OCR · вставка" : "Текст или диктовка",
          candidates,
        },
      ],
      { text: raw, mode },
    );
  }
  function focus(mode: CaptureEntry) {
    choose(mode);
    input.current?.focus();
    warn("");
  }
  async function paste() {
    try {
      const pasted = await navigator.clipboard.readText();
      if (!pasted.trim()) throw Error();
      write((existing) =>
        existing.trim() ? existing + "\n" + pasted : pasted,
      );
      input.current?.focus();
      warn("");
    } catch {
      input.current?.focus();
      warn("Коснитесь поля ввода и выберите «Вставить» в меню iOS.");
    } finally {
      window.dispatchEvent(new Event("capital-paste-complete"));
    }
  }
  function addAccount() {
    const id = crypto.randomUUID();
    const row: Row = {
      kind: "account",
      title: "Основной счёт",
      source: "Текст · ручной ввод",
      currency: "RUB",
      date: count.map((r) => r.date || today()).sort()[0] || today(),
      fields: {},
      manual: true,
      issues: ["Укажите собственный остаток до операций пакета."],
      snippet: "",
      id,
      received: new Date().toISOString(),
      ref: id,
      accept: false,
      skip: false,
      from: "",
      to: "",
      target: "",
      original: "",
    };
    set([
      row,
      ...rows.map((r) =>
        r.from || pos(r.kind) || r.kind === "goal"
          ? r
          : { ...r, from: id, accept: false },
      ),
    ]);
    edit(id);
  }
  const pick = (
    r: Row,
    type: string,
    field: "from" | "to" | "target",
    name: string,
  ) => (
    <label>
      {name}
      <select
        value={r[field]}
        onChange={(e) => update(r, { [field]: e.target.value })}
      >
        <option value="">
          {field === "target" ? "Создать отдельно" : "Выберите"}
        </option>
        {choices
          .filter(
            (p) =>
              p.kind === type &&
              (field !== "target" || current.items.has(p.key)),
          )
          .map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
      </select>
    </label>
  );

  function rowEditor(r: Row) {
    const k = pos(r.kind),
      target = dest(r.kind),
      p = current.items.get(r.target);

    const paid = r.fields.status === "Погашено";
    const payout =
      r.kind === "income" &&
      /дивиденд|купон/i.test(r.fields.incomeType || r.title);
    return (
      <EditSheet key={r.id} close={() => edit(undefined)} title={r.title}>
        <div className="sigRow">
          <strong>{paid ? "Погашено" : names[r.kind]}</strong>
          <small>{desc(r)}</small>
        </div>
        {paid && <small>Только в истории импорта. Остатки не изменятся.</small>}
        <Schedule row={r} />
        <details>
          <summary>Источник · {r.source}</summary>
          <small>{moscow(r.received)}</small>
          <p>{r.snippet || "Исходный фрагмент не хранится"}</p>
        </details>
        {reasons[r.id] &&
          !r.issues.includes(reasons[r.id]) &&
          reasons[r.id] !== r.conflict && (
            <p className="note05">{reasons[r.id]}</p>
          )}
        {r.issues.map((s, i) => (
          <p key={i} className="note05">
            {s}
          </p>
        ))}
        {r.conflict && <p className="note05">{r.conflict}</p>}
        {r.fields.table === "debt" && (
          <div className="cap55totals">
            <small>
              {r.fields.currencySource || "По таблице"} ·{" "}
              {r.currency || "валюта не указана"}
            </small>
            {r.fields.rate && (
              <div>
                <span>Ставка</span>
                <strong>{r.fields.rate.replace(".", ",")}%</strong>
              </div>
            )}
            {r.fields.payment && (
              <div>
                <span>Платёж</span>
                <strong>
                  {captureMoney(
                    Number(r.fields.payment.replace(",", ".")),
                    r.currency,
                  )}
                </strong>
              </div>
            )}
            {r.fields.dueDate && (
              <div>
                <span>
                  {r.fields.inferredDate
                    ? "Ближайшая дата · прогноз"
                    : "Дата платежа"}
                </span>
                <strong>{dateLabel(r.fields.dueDate)}</strong>
              </div>
            )}
          </div>
        )}
        <label>
          <input
            type="checkbox"
            checked={!r.skip}
            disabled={r.duplicate}
            onChange={(e) => update(r, { skip: !e.target.checked })}
          />{" "}
          {r.duplicate ? "Источник уже учтён" : "Включить в пакет"}
        </label>
        {!r.skip && needs(r) && (
          <label>
            <input
              type="checkbox"
              checked={r.accept}
              onChange={(e) => update(r, { accept: e.target.checked })}
            />{" "}
            {paid
              ? "Подтверждаю погашение без новой проводки"
              : "Проверил сумму в рублях, дату и условия"}
          </label>
        )}
        {!r.skip && (
          <>
            {!paid && !r.schedule && (
              <>
                {" "}
                <label>
                  Тип
                  <select
                    value={r.kind}
                    onChange={(e) =>
                      update(r, {
                        kind: e.target.value as Row["kind"],
                        target: "",
                        to: "",
                        manual: true,
                      })
                    }
                  >
                    {Object.entries(names).map(([v, n]) => (
                      <option key={v} value={v}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Название
                  <input
                    value={r.title}
                    maxLength={100}
                    onChange={(e) =>
                      update(r, {
                        title: e.target.value,
                        manual: true,
                      })
                    }
                  />
                </label>
                <label>
                  {k === "debt"
                    ? "Основной долг"
                    : r.kind === "goal"
                      ? "Целевая сумма"
                      : "Сумма"}{" "}
                  · {r.currency || "подтвердите рубли"}
                  <CaptureAmount
                    key={
                      r.fields.calculated === "quantity*price"
                        ? JSON.stringify([
                            r.id,
                            r.fields.price,
                            r.fields.quantity,
                          ])
                        : r.id
                    }
                    initial={r.amount}
                    negative={k === "account"}
                    change={(amount) => update(r, { amount, manual: true })}
                  />
                </label>
                {r.fields.calculated === "quantity*price" ? (
                  <small>
                    При изменении количества или цены итог пересчитается до
                    копейки. Сверьте НКД и отдельные комиссии.
                  </small>
                ) : r.fields.price &&
                  r.fields.quantity &&
                  r.manual &&
                  positionCents(r.fields) !==
                    Math.round((r.amount ?? 0) * 100) ? (
                  <small>
                    Сумма выписки отличается от произведения цены и количества.
                    Сверьте её вручную с учётом НКД и комиссий.
                  </small>
                ) : null}
              </>
            )}
            {!paid && (
              <>
                {!!r.schedule?.length && (
                  <>
                    <label>
                      Название графика
                      <input
                        value={r.title}
                        maxLength={100}
                        onChange={(e) =>
                          update(r, { title: e.target.value, manual: true })
                        }
                      />
                    </label>
                    {r.fields.inferredYear && (
                      <label>
                        Сверьте год первого платежа
                        <select
                          value={r.schedule[0].date.slice(0, 4)}
                          onChange={(e) =>
                            update(
                              r,
                              changeScheduleYear(r, Number(e.target.value)),
                            )
                          }
                        >
                          {Array.from(
                            { length: 21 },
                            (_, i) =>
                              Number(
                                r.schedule![0].date.slice(0, 4) ||
                                  today().slice(0, 4),
                              ) +
                              i -
                              10,
                          )
                            .filter((year) => year >= 1900 && year <= 2200)
                            .map((year) => (
                              <option key={year}>{year}</option>
                            ))}
                        </select>
                      </label>
                    )}
                    {r.fields.rate && Number(r.fields.rate) === 0 && (
                      <label>
                        <input
                          type="checkbox"
                          checked={r.fields.scheduleDebt === "true"}
                          onChange={(e) =>
                            update(r, {
                              fields: {
                                ...r.fields,
                                scheduleDebt: String(e.target.checked),
                              },
                              manual: true,
                            })
                          }
                        />
                        График покрывает весь непогашенный долг по рассрочке под
                        0%. Создать обязательство и планы его погашения
                      </label>
                    )}
                    <small>
                      {r.fields.scheduleDebt === "true"
                        ? "Подтверждённая сумма уменьшит капитал. Остаток счёта не изменится."
                        : "Будут созданы только плановые расходы без нового долга. Если рассрочка уже учтена, исключите строку."}
                    </small>
                    <details>
                      <summary>Изменить платежи</summary>
                      {r.schedule.map((payment, i) => {
                        const revise = (part: Partial<typeof payment>) =>
                          update(
                            r,
                            reviseSchedule(
                              r,
                              r.schedule!.map((p, n) =>
                                n === i ? { ...p, ...part } : p,
                              ),
                            ),
                          );
                        return (
                          <div key={i}>
                            <label>
                              Дата платежа {i + 1}
                              <input
                                type="date"
                                value={payment.date}
                                onChange={(e) =>
                                  revise({ date: e.target.value })
                                }
                              />
                            </label>
                            <label>
                              Сумма платежа {i + 1}
                              <CaptureAmount
                                initial={payment.amount}
                                change={(n) => revise({ amount: n ?? 0 })}
                              />
                            </label>
                          </div>
                        );
                      })}
                    </details>
                  </>
                )}
                {!r.schedule && (
                  <label>
                    Дата{" "}
                    {r.kind === "salary" || r.kind === "plan"
                      ? "плана"
                      : "учёта"}
                    <input
                      type="date"
                      value={r.date || ""}
                      onChange={(e) =>
                        update(r, {
                          date: e.target.value,
                          ...(r.kind === "plan" &&
                          r.fields.dueDay &&
                          e.target.value
                            ? {
                                fields: {
                                  ...r.fields,
                                  dueDay: String(
                                    Number(e.target.value.slice(-2)),
                                  ),
                                },
                              }
                            : {}),
                          manual: true,
                        })
                      }
                    />
                  </label>
                )}{" "}
                {r.kind === "goal"
                  ? null
                  : k
                    ? pick(r, k, "target", "Сверка с профилем")
                    : pick(r, "account", "from", "Счёт")}
                {payout && (
                  <>
                    {pick(
                      r,
                      "asset",
                      "to",
                      "Инструмент для выплаты (необязательно)",
                    )}
                    <small>
                      Укажите чистую сумму после удержаний. Для доходности
                      портфеля выберите соответствующую позицию. Удержанный
                      налог учитывается только справочно.
                    </small>
                  </>
                )}
                {target &&
                  pick(
                    r,
                    target,
                    "to",
                    target === "account"
                      ? "Получатель"
                      : target === "asset"
                        ? "Позиция"
                        : "Обязательство",
                  )}
                {p && (
                  <p className="note05">
                    По журналу {rubles(p.balance)} · на {today()}.{" "}
                    {r.amount != null &&
                      "Разница " +
                        rubles(Math.round(r.amount * 100) - p.balance)}
                    . Проверьте даты, пропуски и повторы.{" "}
                    {k === "account"
                      ? "При подтверждении разница станет корректировкой без дохода или расхода."
                      : k === "asset"
                        ? "Будет записана переоценка."
                        : "Разницу долга проведите отдельно."}
                  </p>
                )}
                {!r.schedule && (
                  <details
                    open={
                      k === "debt" ||
                      r.kind === "payment" ||
                      r.kind === "goal" ||
                      (r.kind === "salary" &&
                        (!r.fields.payDay || !r.fields.advanceAmount))
                    }
                  >
                    <summary>Реквизиты и условия</summary>
                    {[
                      ...new Set([
                        ...Object.keys(r.fields),
                        ...(detail[r.kind] || []),
                        ...(payout && r.to ? ["withheld"] : []),
                      ]),
                    ]
                      .filter(
                        (key) =>
                          !key.startsWith("conflict_") &&
                          !["table", "inferredDate", "currencySource"].includes(
                            key,
                          ),
                      )
                      .map((key) =>
                        [
                          "calculated",
                          "debt",
                          "principal",
                          "externalId",
                        ].includes(key) ? (
                          <small key={key}>
                            {fieldName(key)} · {display(key, r.fields[key])}
                          </small>
                        ) : (
                          <label key={key}>
                            {fieldName(key)}
                            {isCashField(key, r.fields[key]) ? (
                              <RubleField
                                value={r.fields[key] ?? ""}
                                allowNegative={key === "result"}
                                onValue={(v, valid) =>
                                  update(r, {
                                    fields: reviseField(
                                      r,
                                      key,
                                      valid && v.endsWith(",")
                                        ? "invalid:" + v
                                        : v,
                                    ),
                                    manual: true,
                                  })
                                }
                              />
                            ) : key === "weekendShift" ? (
                              <select
                                value={r.fields[key] || "none"}
                                onChange={(e) =>
                                  update(r, {
                                    fields: reviseField(r, key, e.target.value),
                                    manual: true,
                                  })
                                }
                              >
                                <option value="none">Не переносить</option>
                                <option value="earlier">
                                  На предыдущий рабочий день
                                </option>
                                <option value="later">
                                  На следующий рабочий день
                                </option>
                              </select>
                            ) : (
                              <input
                                type={
                                  [
                                    "goalDate",
                                    "dueDate",
                                    "graceEnd",
                                    "issued",
                                    "graceStart",
                                  ].includes(key)
                                    ? "date"
                                    : "text"
                                }
                                value={r.fields[key] || ""}
                                maxLength={80}
                                onChange={(e) =>
                                  update(r, {
                                    fields: reviseField(r, key, e.target.value),
                                    manual: true,
                                  })
                                }
                              />
                            )}
                          </label>
                        ),
                      )}
                    {(k === "debt" || r.kind === "payment") && (
                      <small>
                        Условия карты сохраняются на дату выписки. Если ставка
                        неизвестна, расчёт графика ограничен. Для платежа
                        укажите проценты и комиссию в составе суммы. Неуказанные
                        части не распределяются отдельно.
                      </small>
                    )}
                  </details>
                )}{" "}
                {r.kind === "plan" &&
                  !r.schedule &&
                  !r.fields.dueDate &&
                  !r.fields.dueDay && (
                    <p className="note05">
                      Сверьте дату первого расхода. Если день не указан,
                      выберите его вручную.
                    </p>
                  )}
                {r.kind === "salary" && !r.fields.payDay && (
                  <p className="note05">
                    Укажите день зарплаты в условиях или подтвердите выбранную
                    дату первой выплаты.
                  </p>
                )}
                {Object.entries(r.fields)
                  .filter(([k, v]) => k.startsWith("conflict_") && v)
                  .map(([k, v]) => {
                    const key = k.slice(9);
                    const resolve = (choose: boolean) => {
                      const fields = { ...r.fields };
                      delete fields[k];
                      if (choose) fields[key] = v;
                      update(r, { fields, manual: true });
                    };
                    const fromAmount = ["amount", "principal", "debt"].includes(
                      key,
                    );
                    return (
                      <div key={k} className="note05">
                        <p>
                          {fieldName(k)} · {v}.{" "}
                          {fromAmount
                            ? "Сверьте суммы в источнике и укажите итог в основном поле."
                            : "Сверьте значения с источником."}
                        </p>
                        <button
                          disabled={fromAmount && r.amount === undefined}
                          onClick={() => resolve(false)}
                        >
                          {fromAmount
                            ? "Использовать указанную сумму"
                            : "Сохранить значение в реквизитах"}
                        </button>
                        {!fromAmount && (
                          <button onClick={() => resolve(true)}>
                            Использовать {v}
                          </button>
                        )}
                      </div>
                    );
                  })}
              </>
            )}{" "}
          </>
        )}
      </EditSheet>
    );
  }
  function confirmBatch() {
    if (busy || pending || waiting || !ready.length || result.error || hasInput)
      return;
    save(
      () => commitReady(context, rows),
      (next) => {
        const remaining = next.capture?.draft;
        set(remaining || []);
        clearDraft();
        remember(undefined);
        compose(false);
        replace(false);
        history(0);
        view(4);
        window.scrollTo(0, 0);
        warn(
          "Сохранено записей · " +
            ready.length +
            (remaining?.length ? " · в черновике " + remaining.length : ""),
        );
      },
    );
  }
  function discard() {
    if (!confirm("Отменить импорт и очистить черновик этого пакета?")) return;
    const reset = () => {
      set([]);
      write("");
      clearDraft();
      remember(undefined);
      replace(false);
      compose(false);
      warn("");
      view(0);
      window.scrollTo(0, 0);
    };
    if (j.capture?.draft?.length) {
      const kept = otherDraftRows(j, rows);
      const draft = kept.length ? reviewLinks(j, kept) : undefined;
      save({ ...j, capture: { ...j.capture, draft } }, () => {
        reset();
        if (draft) set(draft);
      });
    } else reset();
  }
  if (hidden)
    return (
      <div className="sigCard">
        Суммы скрыты. Для ввода и проверки откройте значения в верхней панели.
      </div>
    );
  return (
    <div className="sigForm capture05">
      <fieldset disabled={busy || pending} className="cap55content">
        <div className="sigRow cap55line">
          <strong>
            {page === 4
              ? "CAPITAL CAPTURE"
              : rows.length
                ? "Результат распознавания"
                : "CAPITAL CAPTURE"}
          </strong>
          <button
            onClick={() => {
              view(page === 4 ? 0 : 4);
              warn("");
              window.scrollTo(0, 0);
            }}
          >
            <FileClock size={17} /> {page === 4 ? "К вводу" : "История"}
          </button>
        </div>
        <div hidden={page === 4 || !showInput} className="sigCard cap55input">
          {rows.length > 0 && (
            <div className="sigRow">
              <strong>
                {replacing ? "Исходный текст" : "Дополнить пакет"}
              </strong>
              <button onClick={() => compose(false)}>Свернуть</button>
            </div>
          )}
          <div className="sigRow capMode">
            <button
              aria-pressed={mode === "text"}
              onClick={() => focus("text")}
            >
              Текст
            </button>
            <button
              aria-label="Системная диктовка"
              aria-pressed={mode === "voice"}
              onClick={() => focus("voice")}
            >
              <Mic size={17} /> Диктовка
            </button>
            <button
              aria-pressed={mode === "photos"}
              onClick={() => focus("photos")}
            >
              Фото
            </button>
          </div>
          {mode === "voice" && (
            <small>
              Коснитесь поля, затем микрофона клавиатуры iPhone. Повторите для
              продолжения, проверьте числа и даты. Приложение не записывает
              звук.
            </small>
          )}
          {mode === "photos" && (
            <small>
              В «Фото» откройте снимок, нажмите «Сканер текста», выделите нужные
              строки без реквизитов и скопируйте. Вернитесь сюда и нажмите
              «Вставить». Автоматический разбор фото доступен не во всех
              браузерах.
            </small>
          )}
          {mode === "table" && (
            <small>
              Выберите CSV или XLSX ниже. Сопоставьте столбцы и проверьте первую
              запись.
            </small>
          )}
          {mode === "documents" && (
            <small>
              Выберите файлы ниже. Для выписок предпочтительны таблицы или PDF с
              текстом.
            </small>
          )}
          <textarea
            lang="ru"
            spellCheck={false}
            autoCorrect="off"
            autoComplete="off"
            className={"captureText" + (expanded ? " expanded" : "")}
            aria-label="Описание финансов"
            ref={input}
            rows={4}
            autoCapitalize="sentences"
            value={text}
            onChange={(e) => write(e.target.value)}
            placeholder="Обед 850, транспорт 120. Или опишите счета, кредиты и доходы…"
          />

          <div className="sigRow cap55tools">
            <button onClick={() => expand(!expanded)} aria-expanded={expanded}>
              {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}{" "}
              {expanded ? "Свернуть" : "Развернуть"}
            </button>
            <button onClick={clearInput} disabled={!text}>
              <Trash2 size={16} /> Очистить
            </button>
          </div>
          <div className="sigRow capMode">
            <button
              data-system-paste=""
              aria-label="Вставить из буфера"
              onClick={paste}
            >
              <Clipboard size={18} /> Вставить
            </button>
            <button
              className="primary"
              disabled={!text.trim() || pending}
              onClick={analyze}
            >
              {replacing ? (
                <>
                  <RotateCw size={17} /> Повторить анализ
                </>
              ) : (
                <>
                  <ScanText size={17} /> Разобрать
                </>
              )}
            </button>
          </div>
          {/* Late results must not move the primary action under a finger. */}
          {suggestions && (
            <small role="status">
              Найдено {suggestions.length} ·{" "}
              {Array.from(new Set(suggestions.map((c) => names[c.kind])))
                .slice(0, 6)
                .join(", ")}
              . Проверьте текст перед разбором.
            </small>
          )}
          <small>
            {replacing
              ? "Новый разбор заменит записи последнего сообщения, включая их правки. "
              : rows.length
                ? "Следующее сообщение дополнит пакет. "
                : "Разделяйте объекты точками или новыми строками. "}
            Разбор на устройстве. Не вводите секреты и полные реквизиты.
          </small>
          <details
            open={mode === "documents" || mode === "table" || mode === "photos"}
          >
            <summary>Скриншоты, выписки и таблицы</summary>
            <CaptureFiles
              today={today()}
              templates={templates}
              onTemplate={(key, v) => map((old) => ({ ...old, [key]: v }))}
              onData={append}
            />
          </details>
          <details>
            <summary>Вручную и правила</summary>
            <div className="sigRow">
              {["Счета", "Операции", "Долги", "Активы"].map((s) => (
                <button key={s} onClick={() => navigate(s)}>
                  {s}
                </button>
              ))}
            </div>
            <label>
              Предлагать этот счёт, если он не указан
              <select
                value={preferred}
                onChange={(e) => prefer(e.target.value)}
              >
                <option value="">Не выбирать из нескольких</option>
                {current.list
                  .filter((p) => p.kind === "account" && !p.archived)
                  .map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </label>
            <button
              disabled={busy}
              onClick={() =>
                save(context, () => warn("Правила и шаблоны сохранены"))
              }
            >
              Сохранить правила и шаблоны
            </button>
          </details>
        </div>
        {err && (
          <div role="alert" className="sigCard note05">
            {err}
          </div>
        )}
        {page === 4 ? (
          <>
            <h2>История импорта</h2>

            {!!rows.length && (
              <button onClick={() => view(0)}>
                Продолжить проверку · {rows.length}
              </button>
            )}
            {!j.capture?.entries.length && <p>Подтверждённых пакетов нет.</p>}
            {pages(historyPage, history, j.capture?.entries.length || 0, 5)}
            {j.capture?.entries
              .slice(historyPage * 5, historyPage * 5 + 5)
              .map((a, i) => (
                <div className="sigCard" key={a.id}>
                  <strong>{moscow(a.at)}</strong>
                  <small>
                    № {a.id.slice(0, 8)} · {a.rows.length} записей{" "}
                    {a.reversed ? "· отменён" : ""}
                  </small>
                  <HistoryRows rows={a.rows} />
                  {!historyPage && !i && !a.reversed && (
                    <button
                      onClick={() => {
                        if (
                          !busy &&
                          confirm(
                            "Отменить последний импорт? Более поздние изменения защищены.",
                          )
                        )
                          save(
                            () => undo(j),
                            (next) => {
                              // Keep locally edited fields while detaching the same
                              // references as the persisted review draft.
                              set((current) =>
                                current === j.capture?.draft
                                  ? next.capture?.draft || []
                                  : reviewLinks(next, current),
                              );
                              if (a.created.includes(preferred)) prefer("");
                              warn("Импорт отменён");
                            },
                          );
                      }}
                    >
                      Отменить последний импорт
                    </button>
                  )}
                </div>
              ))}
          </>
        ) : (
          !!rows.length && (
            <>
              <div className="sigCard cap55summary">
                <div
                  className="cap55stats"
                  aria-live="polite"
                  data-found={rows.length}
                  data-selected={count.length}
                >
                  {["Найдено", "Готово", "Уточнить", "Совпадения"].map(
                    (label, i) => (
                      <div key={label} data-stat={i}>
                        <strong>
                          {waiting && [1, 2].includes(i)
                            ? "…"
                            : [
                                rows.length,
                                ready.length,
                                review.length,
                                matches.length,
                              ][i]}
                        </strong>
                        <small>{label}</small>
                      </div>
                    ),
                  )}
                </div>
                <TableTotals rows={rows} />
                {!showInput && (
                  <div className="sigRow">
                    {last && !hasInput && (
                      <button onClick={() => reopen(true)}>
                        <FileText size={16} /> Исходный текст
                      </button>
                    )}
                    <button onClick={() => reopen(replacing)}>
                      <Plus size={16} />{" "}
                      {hasInput ? "Продолжить ввод" : "Дополнить"}
                    </button>
                  </div>
                )}
                <details>
                  <summary>Влияние на журнал</summary>
                  <strong>
                    {rows.length} найдено · {count.length} выбрано
                  </strong>
                  <small>
                    Новых {count.filter((r) => !r.target).length} · обновлений{" "}
                    {count.filter((r) => r.target).length} · повторов{" "}
                    {rows.filter((r) => r.duplicate).length} · совпадений{" "}
                    {count.filter((r) => r.conflict).length} · без суммы{" "}
                    {count.filter((r) => r.amount == null).length}
                  </small>

                  <small>Показаны только готовые к сохранению записи.</small>
                  {result.p && (
                    <div className="impact">
                      <span>Денежные средства</span>
                      <b>
                        {rubles(
                          sum(
                            current.list
                              .filter((a) => a.kind === "account")
                              .map((a) => a.balance),
                          ),
                        )}{" "}
                        →{" "}
                        {rubles(
                          sum(
                            result.p.list
                              .filter((a) => a.kind === "account")
                              .map((a) => a.balance),
                          ),
                        )}
                      </b>
                    </div>
                  )}
                  {result.p &&
                    (
                      [
                        "liquid",
                        "assets",
                        "debt",
                        "wealth",
                        "monthly",
                        "flow",
                        "plannedIncome",
                        "plannedExpense",
                      ] as const
                    ).map((k, i) => (
                      <div className="impact" key={k}>
                        <span>
                          {
                            [
                              "Ликвидно",
                              "Активы",
                              "Обязательства",
                              "Чистый капитал",
                              "Платежи в месяц",
                              "Поток за месяц",
                              "План доходов",
                              "План расходов",
                            ][i]
                          }
                        </span>
                        <b>
                          {rubles(current[k])} → {rubles(result.p![k])}
                        </b>
                      </div>
                    ))}
                  {result.schedule && result.schedule.length > 0 && (
                    <div>
                      <strong>План · первые даты</strong>
                      {result.schedule.map((op, i) => (
                        <div className="impact" key={i}>
                          <span>
                            {dateLabel(op.date)} · {op.category}
                          </span>
                          <b>
                            {op.kind === "income" ? "+" : "−"}
                            {rubles(op.amount)}
                          </b>
                        </div>
                      ))}
                      <small>
                        Регулярные платежи начинаются в выбранном месяце. Если
                        счёт открыт позже дня платежа, первая дата переносится
                        на следующий месяц. Сверьте переносы с графиком
                        работодателя.
                      </small>
                      {ready.some(
                        (r) =>
                          r.kind === "salary" &&
                          r.fields.advanceDay &&
                          !r.fields.advanceAmount,
                      ) && (
                        <p className="note05">
                          Сумма аванса неизвестна. В плане одна выплата за
                          месяц. Для разделения укажите сумму аванса в условиях
                          зарплаты.
                        </p>
                      )}
                    </div>
                  )}
                  <small>
                    Срез на сегодня. Планы не влияют на остатки. Платежи без
                    известной суммы в итог не входят.
                  </small>
                </details>
              </div>
              {!choices.some((p) => p.kind === "account") &&
                count.some((r) => !pos(r.kind) && r.kind !== "goal") && (
                  <button onClick={addAccount}>
                    Добавить счёт в этот пакет
                  </button>
                )}

              {waiting ? (
                <small role="status">Обновление расчёта…</small>
              ) : (
                <ReviewGroups rows={rows} review={review} edit={edit} />
              )}
              <div className="sigRow">
                <button
                  disabled={hasInput}
                  onClick={() => {
                    const draft = reviewLinks(j, [
                      ...otherDraftRows(j, rows),
                      ...rows.map(clean),
                    ]);
                    save(
                      { ...context, capture: { ...context.capture, draft } },
                      () => {
                        set(draft);
                        remember(undefined);
                        replace(false);
                        clearDraft();
                        warn("Черновик сохранён без оригиналов");
                        window.scrollTo(0, 0);
                      },
                    );
                  }}
                >
                  Сохранить черновик
                </button>
                <button onClick={discard}>Отменить импорт</button>
              </div>
              {selection && rowEditor(selection)}
            </>
          )
        )}
      </fieldset>
      {page !== 4 && !!rows.length && !showInput && (
        <div className="cap55cta">
          {result.error ? (
            <small role="alert">{result.error}</small>
          ) : !count.length ? (
            <small>
              {rows.every((r) => r.duplicate)
                ? "Все записи уже учтены"
                : "Нет выбранных записей"}
            </small>
          ) : hasInput ? (
            <small>Разберите или очистите новый текст перед импортом.</small>
          ) : (
            !!review.length && (
              <small>
                {ready.length
                  ? "В черновике останется " +
                    review.length +
                    " из " +
                    count.length
                  : "Откройте запись для уточнения"}
              </small>
            )
          )}
          <button
            className="primary"
            aria-label="Подтвердить импорт"
            onClick={confirmBatch}
            disabled={
              busy ||
              pending ||
              waiting ||
              !!result.error ||
              !ready.length ||
              hasInput
            }
          >
            Подтвердить импорт{ready.length > 0 && " · " + ready.length}{" "}
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
