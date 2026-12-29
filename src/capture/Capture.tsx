import { useState, useMemo, useRef } from "react";
import {
  Clipboard,
  ScanText,
  FileClock,
  Mic,
  ChevronRight,
} from "lucide-react";
import { project, sum, type Journal } from "../core/journal";
import { today, moscow, dateLabel } from "../core/time";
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
  card: ["limit", "minPayment", "dueDate", "graceEnd", "graceAmount", "rate"],
  loan: ["rate", "payment", "dueDate", "termMonths"],
  payment: ["interest", "fee"],
  salary: ["payDay", "advanceDay", "advanceAmount"],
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
type Props = {
  journal: Journal;
  save: (j: Journal, done: () => void) => void;
  hidden: boolean;
  navigate: (s: string) => void;
  busy: boolean;
};
export function Capture({ journal: j, save, navigate, hidden, busy }: Props) {
  const [rows, set] = useState<Row[]>(j.capture?.draft || []),
    [text, write] = useState(""),
    [page, view] = useState(0),
    [err, warn] = useState(""),
    [pending, wait] = useState(false),
    [templates, map] = useState(j.capture?.templates || {});
  const [preferred, prefer] = useState(j.capture?.preferred || "");
  const active = useRef(false),
    input = useRef<HTMLTextAreaElement>(null);
  const current = useMemo(() => project(j, undefined, today()), [j]);
  const result = useMemo(() => {
    try {
      const staged = stage(j, rows);
      const schedule = staged.next.ops
        .slice(j.ops.length)
        .filter((o) => o.plan)
        .sort((a, b) => a.date.localeCompare(b.date));
      return { p: staged.projection, schedule };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Проверьте значения" };
    }
  }, [j, rows]);
  const choices = [
    ...current.list.filter((p) => !p.archived),
    ...rows
      .filter((r) => !r.skip && !r.target && pos(r.kind))
      .map((r) => ({ name: r.title, kind: pos(r.kind), key: r.id })),
  ];
  const count = rows.filter((r) => !r.skip),
    review = count.filter((r) => needs(r) && !r.accept);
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
      const batch = await makeRows(context, data, rows);
      if (batch.length > 500)
        throw Error("До 500 строк за один импорт. Разделите пакет.");
      set(batch);
      write("");
      view(1);
    });
  }
  function analyze() {
    const raw = sanitizeCapture(text);
    append([
      {
        text: raw,
        source: "Текст или диктовка",
        candidates: parseCapture(raw, today()),
      },
    ]);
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
        r.from || pos(r.kind) ? r : { ...r, from: id, accept: false },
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
            <textarea
              aria-label="Описание финансов"
              ref={input}
              rows={3}
              autoCapitalize="sentences"
              value={text}
              onChange={(e) => write(e.target.value)}
              placeholder="Обед 850, транспорт 120. Или опишите счета, кредиты и доходы…"
            />
            <div className="sigRow">
              <button
                aria-label="Системная диктовка"
                onClick={() => {
                  input.current?.focus();
                  warn(
                    "Нажмите микрофон клавиатуры iPhone. Распознанный текст можно исправить.",
                  );
                }}
              >
                <Mic size={19} />
              </button>
              <button
                aria-label="Вставить из буфера"
                onClick={async () => {
                  try {
                    write(await navigator.clipboard.readText());
                  } catch {
                    warn("Вставьте текст через меню клавиатуры.");
                  }
                }}
              >
                <Clipboard size={18} />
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
              Для диктовки нажмите микрофон клавиатуры iOS. Документы
              разбираются на устройстве. Не вводите секреты и полные реквизиты.
            </small>
            <details>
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
          {j.capture?.entries.map((a, i) => (
            <div className="sigCard" key={a.id}>
              <strong>{moscow(a.at)}</strong>
              <small>
                № {a.id.slice(0, 8)} · {a.rows.length} записей{" "}
                {a.reversed ? "· отменён" : ""}
              </small>
              {a.rows.map((r) => (
                <details key={r.id}>
                  <summary>
                    {r.title} · {r.amount} ₽
                  </summary>
                  {r.evidence?.sourceType || r.source} · {r.evidence?.method} ·{" "}
                  {r.date} · {r.estimated ? "Оценка" : "Подтверждено"}
                  {Object.entries(r.fields).map(([k, v]) => (
                    <div key={k}>
                      {labels[k] || k} · {v}
                    </div>
                  ))}
                </details>
              ))}
              {!i && !a.reversed && (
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
                    onClick={() => view(i)}
                  >
                    {x}
                    {i === 2 ? " " + review.length : ""}
                  </button>
                ))}
              </div>
              {!choices.some((p) => p.kind === "account") &&
                count.some((r) => !pos(r.kind)) && (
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
                    следующий месяц. Переносы из-за выходных сверьте вручную.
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
            {(page === 2 ? review : page === 0 ? [] : rows).map((r) => {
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
                        {k === "debt" ? "Основной долг" : "Сумма"} ·{" "}
                        {r.currency || "подтвердите рубли"}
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
                      {k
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
                      <details open={k === "debt" || r.kind === "payment"}>
                        <summary>Реквизиты и условия</summary>
                        {[
                          ...new Set([
                            ...Object.keys(r.fields),
                            ...(detail[r.kind] || []),
                          ]),
                        ].map((key) => (
                          <label key={key}>
                            {labels[key] || key}
                            <input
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
                          </label>
                        ))}
                        <small>
                          Условия карты сохраняются на дату выписки. Если ставка
                          неизвестна, расчёт графика ограничен. Для платежа
                          укажите проценты и комиссию в составе суммы.
                          Неуказанные части не распределяются отдельно.
                        </small>
                      </details>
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
