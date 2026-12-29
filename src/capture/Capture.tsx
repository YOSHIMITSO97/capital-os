import { useEffect, useState, useMemo, useRef } from "react";
import {
  Clipboard,
  ScanText,
  FileClock,
  Mic,
  ChevronRight,
} from "lucide-react";
import { project, sum, type Journal } from "../core/journal";
import { today, moscow, dateLabel } from "../core/time";
import { shiftDay } from "../core/schedule";
import { rubles } from "../core/ledger";
import { parseCapture, sanitizeCapture, type Candidate } from "./parseCapture";
import {
  names,
  makeRows,
  commitRows,
  undo,
  pos,
  dest,
  stage,
  needs,
  clean,
  type Row,
} from "./model";
import { CaptureFiles } from "./files";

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
  loan: ["initialPrincipal", "rate", "payment", "dueDate", "termMonths"],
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
            {r.title} · {r.amount} ₽
          </summary>
          {r.evidence?.sourceType || r.source} ·{" "}
          {r.evidence && methods[r.evidence.method]} · {r.date} ·{" "}
          {r.estimated ? "Оценка" : "Подтверждено"}
          {Object.entries(r.fields).map(([k, v]) => (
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
  save: (j: Journal, done: () => void) => void;
  hidden: boolean;
  navigate: (s: string) => void;
  busy: boolean;
};
export function Capture({
  journal: j,
  save,
  navigate,
  hidden,
  busy,
  entry = "text",
}: Props) {
  const [mode, choose] = useState<CaptureEntry>(entry);
  const [historyPage, history] = useState(0);
  const [rowPage, browse] = useState(0);
  const [suggestions, suggest] = useState<Candidate[] | null>(null);
  const [rows, set] = useState<Row[]>(j.capture?.draft || []),
    [text, write] = useState(""),
    [page, view] = useState(0),
    [err, warn] = useState(""),
    [pending, wait] = useState(false),
    [templates, map] = useState(j.capture?.templates || {});
  const [preferred, prefer] = useState(j.capture?.preferred || "");
  const active = useRef(false),
    input = useRef<HTMLTextAreaElement>(null);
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
  const result = useMemo(() => {
    try {
      if (waiting) return { error: "Обновление расчёта…" };
      const staged = stage(j, rows);
      const schedule = staged.next.ops
        .slice(j.ops.length)
        .filter((o) => o.plan)
        .map((o) => ({ ...o, date: shiftDay(o.date, o.shift) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      return { p: staged.projection, schedule };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Проверьте значения" };
    }
  }, [j, rows, waiting]);
  const choices = [
    ...current.list.filter((p) => !p.archived),
    ...rows
      .filter((r) => !r.skip && !r.target && pos(r.kind))
      .map((r) => ({ name: r.title, kind: pos(r.kind), key: r.id })),
  ];
  const count = rows.filter((r) => !r.skip),
    review = count.filter((r) => needs(r) && !r.accept);
  const visible = page === 2 ? review : page === 0 ? [] : rows;
  const slice = Math.min(
    rowPage,
    Math.max(0, Math.ceil(visible.length / 20) - 1),
  );
  const update = (r: Row, x: Partial<Row>) => {
    warn("");
    set((a) =>
      a.map((v) => (v.id === r.id ? { ...v, accept: false, ...x } : v)),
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
  ) {
    return run(async () => {
      if (!data.some((d) => d.candidates.length))
        throw Error("Не удалось выделить запись. Уточните назначение и сумму.");
      if (rows.length + data.reduce((n, d) => n + d.candidates.length, 0) > 500)
        throw Error("До 500 строк за один импорт. Разделите пакет.");
      const batch = await makeRows(context, data, rows);
      set(batch);
      browse(Math.floor(rows.length / 20));
      view(1);
    });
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
    if (
      await append([
        {
          text: raw,
          source: fromPhoto ? "Фото · OCR · вставка" : "Текст или диктовка",
          candidates,
        },
      ])
    )
      write((existing) => (existing === text ? "" : existing));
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
    view(1);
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
  if (hidden)
    return (
      <div className="sigCard">
        Суммы скрыты. Для ввода и проверки откройте значения в верхней панели.
      </div>
    );
  return (
    <div className="sigForm capture05">
      <div className="sigCard">
        <div className="sigRow">
          <strong>CAPITAL CAPTURE</strong>
          <button onClick={() => view(page === 4 ? 0 : 4)}>
            <FileClock size={17} /> {page === 4 ? "К вводу" : "История"}
          </button>
        </div>
        {page !== 4 && (
          <>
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
                В «Фото» откройте снимок, нажмите «Сканер текста», выделите
                нужные строки без реквизитов и скопируйте. Вернитесь сюда и
                нажмите «Вставить». Автоматический разбор фото доступен не во
                всех браузерах.
              </small>
            )}
            {mode === "table" && (
              <small>
                Выберите CSV или XLSX ниже. Сопоставьте столбцы и проверьте
                первую запись.
              </small>
            )}
            {mode === "documents" && (
              <small>
                Выберите файлы ниже. Для выписок предпочтительны таблицы или PDF
                с текстом.
              </small>
            )}
            <textarea
              lang="ru"
              spellCheck={false}
              autoCorrect="off"
              autoComplete="off"
              className="captureText"
              aria-label="Описание финансов"
              ref={input}
              rows={Math.min(
                10,
                Math.max(
                  mode === "voice" ? 5 : 3,
                  Math.ceil(text.length / 35),
                  text.split("\n").length,
                ),
              )}
              autoCapitalize="sentences"
              value={text}
              onChange={(e) => write(e.target.value)}
              placeholder="Обед 850, транспорт 120. Или опишите счета, кредиты и доходы…"
            />
            {suggestions && (
              <small role="status">
                Найдено {suggestions.length} ·{" "}
                {Array.from(new Set(suggestions.map((c) => names[c.kind])))
                  .slice(0, 6)
                  .join(", ")}
                . Проверьте текст перед разбором.
              </small>
            )}
            <div className="sigRow capMode">
              <button aria-label="Вставить из буфера" onClick={paste}>
                <Clipboard size={18} /> Вставить
              </button>
              <button
                className="primary"
                disabled={!text.trim() || pending}
                onClick={analyze}
              >
                <ScanText size={17} /> Разобрать
              </button>
            </div>
            <small>
              {rows.length
                ? "Следующее сообщение дополнит пакет. "
                : "Разделяйте объекты точками или новыми строками. "}
              Разбор на устройстве. Не вводите секреты и полные реквизиты.
            </small>
            <details
              open={
                mode === "documents" || mode === "table" || mode === "photos"
              }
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
          </>
        )}
      </div>
      {err && (
        <div role="alert" className="sigCard note05">
          {err}
        </div>
      )}
      {page === 4 ? (
        <>
          <h2>История импорта</h2>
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
                        void run(async () =>
                          save(await undo(j), () => warn("Импорт отменён")),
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
            <div className="sigCard">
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
              <div className="sigRow">
                {["Сводка", "Записи", "Проверить", "Источники"].map((x, i) => (
                  <button
                    key={i}
                    aria-pressed={i === page}
                    onClick={() => {
                      browse(0);
                      view(i);
                    }}
                  >
                    {x}
                    {i === 2 ? " " + review.length : ""}
                  </button>
                ))}
              </div>
              {!choices.some((p) => p.kind === "account") &&
                count.some((r) => !pos(r.kind) && r.kind !== "goal") && (
                  <button onClick={addAccount}>
                    Добавить счёт в этот пакет
                  </button>
                )}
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
                    Регулярные платежи начинаются в выбранном месяце. Если счёт
                    открыт позже дня платежа, первая дата переносится на
                    следующий месяц. Сверьте переносы с графиком работодателя.
                  </small>
                  {count.some(
                    (r) =>
                      r.kind === "salary" &&
                      r.fields.advanceDay &&
                      !r.fields.advanceAmount,
                  ) && (
                    <p className="note05">
                      Сумма аванса неизвестна. В плане одна выплата за месяц.
                      Для разделения укажите сумму аванса в условиях зарплаты.
                    </p>
                  )}
                </div>
              )}
              {result.error && <p role="alert">{result.error}</p>}
              <small>
                Срез на сегодня. Планы не влияют на остатки. Платежи без
                известной суммы в итог не входят.
              </small>
            </div>
            {pages(slice, browse, visible.length, 20)}
            {visible.slice(slice * 20, slice * 20 + 20).map((r) => {
              const k = pos(r.kind),
                target = dest(r.kind),
                p = current.items.get(r.target);
              if (page === 3)
                return (
                  <div className="sigCard" key={r.id}>
                    <strong>{r.source}</strong>
                    <p>{r.snippet || "Исходный текст не хранится"}</p>
                    <small>{moscow(r.received)}</small>
                  </div>
                );
              return (
                <div key={r.id} className="sigCard">
                  <div className="sigRow">
                    <strong>
                      {r.title} · {r.amount ?? "—"} {r.currency || "?"}
                    </strong>
                    <small>{desc(r)}</small>
                  </div>
                  <label>
                    <input
                      type="checkbox"
                      checked={!r.skip}
                      disabled={r.duplicate}
                      onChange={(e) => update(r, { skip: !e.target.checked })}
                    />{" "}
                    {r.duplicate ? "Источник уже учтён" : "Включить в пакет"}
                  </label>
                  {!r.skip && (
                    <>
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
                            update(r, { title: e.target.value, manual: true })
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
                        <input
                          inputMode="decimal"
                          key={r.id}
                          defaultValue={r.amount}
                          onChange={(e) => {
                            const s = e.target.value
                              .replace(/\s/g, "")
                              .replace(",", ".");
                            update(r, {
                              amount: /^\d+(\.\d{1,2})?$/.test(s)
                                ? Number(s)
                                : undefined,
                              manual: true,
                            });
                          }}
                        />
                      </label>
                      <label>
                        Дата{" "}
                        {r.kind === "salary" || r.kind === "plan"
                          ? "плана"
                          : "учёта"}
                        <input
                          type="date"
                          value={r.date || ""}
                          onChange={(e) =>
                            update(r, { date: e.target.value, manual: true })
                          }
                        />
                      </label>
                      {r.kind === "goal"
                        ? null
                        : k
                          ? pick(r, k, "target", "Сверка с профилем")
                          : pick(r, "account", "from", "Счёт")}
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
                          ]),
                        ]
                          .filter((key) => !key.startsWith("conflict_"))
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
                                {key === "weekendShift" ? (
                                  <select
                                    value={r.fields[key] || "none"}
                                    onChange={(e) =>
                                      update(r, {
                                        fields: {
                                          ...r.fields,
                                          [key]: e.target.value,
                                        },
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
                                        fields: {
                                          ...r.fields,
                                          [key]: e.target.value,
                                        },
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
                            Условия карты сохраняются на дату выписки. Если
                            ставка неизвестна, расчёт графика ограничен. Для
                            платежа укажите проценты и комиссию в составе суммы.
                            Неуказанные части не распределяются отдельно.
                          </small>
                        )}
                      </details>
                      {r.kind === "plan" &&
                        !r.fields.dueDate &&
                        !r.fields.dueDay && (
                          <p className="note05">
                            Сверьте дату первого расхода. Если день не указан,
                            выберите его вручную.
                          </p>
                        )}
                      {r.kind === "salary" && !r.fields.payDay && (
                        <p className="note05">
                          Укажите день зарплаты в условиях или подтвердите
                          выбранную дату первой выплаты.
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
                          const fromAmount = [
                            "amount",
                            "principal",
                            "debt",
                          ].includes(key);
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
                      {r.issues.map((s, i) => (
                        <p key={i} className="note05">
                          {s}
                        </p>
                      ))}
                      {r.conflict && <p className="note05">{r.conflict}</p>}
                      {needs(r) && (
                        <label>
                          <input
                            type="checkbox"
                            checked={r.accept}
                            onChange={(e) =>
                              update(r, { accept: e.target.checked })
                            }
                          />{" "}
                          Проверил сумму в рублях, дату, тип и условия
                        </label>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            <div className="sigCard">
              <button
                className="primary"
                disabled={busy || pending || !!result.error || !!review.length}
                onClick={() =>
                  run(async () =>
                    save(await commitRows(context, rows), () => {
                      set([]);
                      history(0);
                      view(4);
                    }),
                  )
                }
              >
                Подтвердить и сохранить <ChevronRight size={16} />
              </button>
              {review.length > 0 && (
                <button onClick={() => view(2)}>
                  Требуют проверки · {review.length}
                </button>
              )}
              <div className="sigRow">
                <button
                  disabled={busy}
                  onClick={() =>
                    save(
                      {
                        ...context,
                        capture: { ...context.capture, draft: rows.map(clean) },
                      },
                      () => warn("Черновик сохранён без оригиналов"),
                    )
                  }
                >
                  Сохранить черновик
                </button>
                <button
                  onClick={() => {
                    if (confirm("Исключить пакет из текущего просмотра?")) {
                      set([]);
                      write("");
                      view(0);
                    }
                  }}
                >
                  Отменить импорт
                </button>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}
