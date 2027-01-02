import type { reconcile } from "../core/reconcile";
import { useMemo, useState, type FormEvent } from "react";
import {
  calendarEvents,
  calendarModes,
  dayView,
  moveWindow,
  type CalendarMode,
} from "../core/calendarView";
import {
  cancelConfirmation,
  changeEvent,
  confirmEvent,
  flow,
  linkFact,
  cashAmount,
  specifyPayment,
} from "../core/events";
import { sum, types, type Journal, type Operation } from "../core/journal";
import { dateLabel } from "../core/time";
import { rubles } from "../core/ledger";
import type { CalendarProps } from "./Payroll";
import { MoneyInput, readRubleInput } from "./MoneyInput";

const asMonth = (value: string) => value.slice(5, 7) + "." + value.slice(0, 4);
const names = {
  active: "План",
  skipped: "Пропущено",
  paused: "На паузе",
  ended: "Серия завершена",
};
type Item = ReturnType<typeof calendarEvents>["events"][number];

export function EventCalendar(
  props: CalendarProps & { review: ReturnType<typeof reconcile> },
) {
  const { j, asOf, openOperation } = props;
  const [day, pick] = useState(asOf);
  const [mode, choose] = useState<CalendarMode>("Месяц");
  const [id, open] = useState("");
  const data = useMemo(() => {
    try {
      const window = calendarEvents(j, day, mode, asOf);
      const selected = dayView(j, day, asOf, window, props.review);
      const counts = new Map<string, number>();
      const add = (date: string) => {
        const d = mode === "Год" ? date.slice(0, 7) : date;
        counts.set(d, (counts.get(d) ?? 0) + 1);
      };
      for (const { p } of window.events) add(p.date);
      for (const o of window.actual) add(o.date);
      return { window, selected, counts };
    } catch {
      return null;
    }
  }, [day, mode, j, asOf, props.review]);
  const select = (value: string) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      pick(value);
      open("");
    }
  };
  const display = (n?: number) =>
    n === undefined ? "Вне прогноза" : rubles(n);
  const selected = data?.selected;
  const record = (o: Operation) =>
    [dateLabel(o.date), types[o.kind], o.category, rubles(cashAmount(o))].join(
      " · ",
    );
  return (
    <section className="sigCard sigForm" aria-label="События календаря">
      <strong>Финансовый календарь</strong>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2,minmax(0,1fr))",
          gap: 6,
        }}
      >
        {calendarModes.map((m) => (
          <button
            type="button"
            key={m}
            aria-pressed={mode === m}
            onClick={() => choose(m)}
          >
            {m}
          </button>
        ))}
      </div>
      <label>
        Выбранная дата
        <input
          type="date"
          value={day}
          onChange={(e) => select(e.target.value)}
        />
      </label>
      <div className="sigRow">
        <button
          type="button"
          aria-label="Раньше"
          onClick={() => select(moveWindow(day, mode, -1))}
        >
          ‹
        </button>
        <button type="button" onClick={() => select(asOf)}>
          Сегодня
        </button>
        <button
          type="button"
          aria-label="Позже"
          onClick={() => select(moveWindow(day, mode, 1))}
        >
          ›
        </button>
      </div>
      {!data || !selected ? (
        <p role="alert">Уточните даты и суммы платежей.</p>
      ) : (
        <>
          {mode !== "День" && (
            <>
              <small>
                {dateLabel(data.window.start)} — {dateLabel(data.window.end)} ·
                планы и операции
              </small>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2,minmax(0,1fr))",
                  gap: 6,
                  maxHeight: 210,
                  overflowY: "auto",
                }}
              >
                {[...data.counts.keys()].sort().map((d) => (
                  <button
                    type="button"
                    key={d}
                    aria-pressed={day.startsWith(d)}
                    onClick={() => {
                      if (mode === "Год") {
                        choose("Месяц");
                        select(d + "-01");
                      } else select(d);
                    }}
                  >
                    {mode === "Год" ? asMonth(d) : dateLabel(d)} ·{" "}
                    {data.counts.get(d)}
                  </button>
                ))}
              </div>
              {!data.counts.size && <small>В этом периоде нет записей.</small>}
            </>
          )}
          <strong>{dateLabel(day)}</strong>
          <div className="sigRow">
            В начале дня с открытием счетов<b>{display(selected.opening)}</b>
          </div>
          <div className="sigRow">
            Ожидаемые доходы<b>{rubles(selected.income)}</b>
          </div>
          <div className="sigRow">
            Ожидаемые расходы<b>{rubles(selected.expense)}</b>
          </div>
          <div className="sigRow">
            Обязательные взносы<b>{rubles(selected.due)}</b>
          </div>
          <div className="sigRow">
            {day < asOf ? "Факт на конец дня" : "Прогноз на конец дня"}
            <b>{display(selected.closing)}</b>
          </div>
          <small>
            Показаны неоплаченные суммы. Прогноз на 366 дней учитывает списания
            до поступлений. Задержанные доходы не включены, просроченные
            списания текущего месяца учтены сегодня. Будущие взносы оценочные.
          </small>
          {selected.events.map((item) => {
            const { p, remaining, paid, overdue } = item;
            const status =
              p.state !== "active"
                ? names[p.state]
                : !remaining
                  ? "Исполнено"
                  : overdue
                    ? "Просрочено"
                    : paid
                      ? "Частично"
                      : p.initialDate !== p.date
                        ? "Перенесено"
                        : "План";
            return (
              <div key={p.reference}>
                <button
                  type="button"
                  className="sigRow"
                  style={{
                    width: "100%",
                    justifyContent: "space-between",
                    textAlign: "left",
                  }}
                  aria-expanded={id === p.reference}
                  onClick={() => open(id === p.reference ? "" : p.reference)}
                >
                  <span>
                    {p.category} {p.payroll?.employer}
                    <br />
                    <small>{status}</small>
                  </span>
                  <b>{rubles(item.target)}</b>
                </button>
                {id === p.reference && (
                  <EventEditor {...props} item={item} select={select} />
                )}
              </div>
            );
          })}
          <strong>Фактические операции · {selected.actual.length}</strong>
          {selected.actual.map((o) => (
            <button
              type="button"
              key={o.id}
              onClick={() => openOperation?.(o.id)}
            >
              {record(o)}
            </button>
          ))}
        </>
      )}
    </section>
  );
}

function EventEditor({
  j,
  asOf,
  item,
  busy,
  save,
  openOperation,
  select,
}: CalendarProps & { item: Item; select: (d: string) => void }) {
  const { p, paid, facts, remaining } = item;
  const [error, warn] = useState("");
  const [status, notify] = useState("");
  const [matchDay, search] = useState(asOf);
  const candidates = useMemo(
    () =>
      !flow(p)
        ? []
        : j.ops.filter(
            (o) =>
              !o.void &&
              !o.plan &&
              !o.planId &&
              o.kind === p.kind &&
              o.from === p.from &&
              o.date === matchDay &&
              o.date <= asOf,
          ),
    [j, p, matchDay, asOf],
  );
  const locked = busy || !save;
  const apply = (update: () => Journal, date?: string) => {
    warn("");
    notify("");
    if (locked) return;
    try {
      const next = update();
      save(next, () => {
        notify("Запись обновлена");
        if (date && date !== p.date) select(date);
      });
    } catch (e) {
      warn(e instanceof Error ? e.message : "Не удалось применить действие");
    }
  };
  const submit = (
    e: FormEvent<HTMLFormElement>,
    action: (data: FormData) => Journal,
    date?: string,
  ) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    apply(() => action(data), date ? String(data.get(date)) : undefined);
  };
  const money = (data: FormData, key: string) =>
    readRubleInput(String(data.get(key) || "0"));
  const payment = p.kind === "payment";
  const automatic = payment && !p.from;
  const charges = ["interest", "fee", "fine"] as const;
  const rest = (key: (typeof charges)[number]) =>
    Math.max(0, p[key] - sum(facts.map((o) => o[key])));
  const controls = p.state === "active" && remaining > 0;
  return (
    <div className="sigForm">
      <small>
        Расчётный период · {asMonth(p.period)}
        <br />
        По договору · {dateLabel(p.contractDate)}
        <br />
        Первоначально · {dateLabel(p.initialDate)}
        <br />
        По плану · {dateLabel(p.date)}
      </small>
      <div className="sigRow">
        Оплачено<b>{rubles(paid)}</b>
      </div>
      <div className="sigRow">
        Осталось<b>{rubles(remaining)}</b>
      </div>
      {p.from && openOperation && (
        <button type="button" onClick={() => openOperation(p.sourceId)}>
          Открыть операцию
        </button>
      )}
      {facts.map((o) => (
        <details key={o.id}>
          <summary>
            Факт · {dateLabel(o.date)} · {rubles(cashAmount(o))}
          </summary>
          <button type="button" onClick={() => openOperation?.(o.id)}>
            Открыть факт
          </button>
          {flow(p) && (
            <button
              type="button"
              disabled={locked}
              onClick={() => apply(() => cancelConfirmation(j, p, o.id, true))}
            >
              Снять связь и оставить факт
            </button>
          )}
          <button
            type="button"
            disabled={locked}
            onClick={() => {
              if (confirm("Отменить проведение факта и пересчитать остатки?"))
                apply(() => cancelConfirmation(j, p, o.id));
            }}
          >
            Отменить подтверждение
          </button>
        </details>
      ))}
      {controls && (
        <>
          {flow(p) && (
            <details>
              <summary>Связать с существующей операцией</summary>
              <label>
                Дата операции
                <input
                  type="date"
                  max={asOf}
                  value={matchDay}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              {candidates.map((o) => (
                <button
                  type="button"
                  disabled={locked}
                  key={o.id}
                  onClick={() => apply(() => linkFact(j, p, o.id))}
                >
                  {o.category} · {o.note} · {rubles(o.amount)}
                </button>
              ))}
              {!candidates.length && (
                <small>Нет свободных записей по счёту за этот день.</small>
              )}
            </details>
          )}
          <form
            className="sigForm"
            key={remaining}
            onSubmit={(e) =>
              submit(e, (data) => {
                const interest = money(data, "interest");
                return confirmEvent(
                  j,
                  p,
                  {
                    date: String(data.get("paid")),
                    amount:
                      money(data, "cash") -
                      (payment
                        ? interest + money(data, "fee") + money(data, "fine")
                        : 0),
                    from: String(data.get("source") ?? ""),
                    interest,
                    fee: money(data, "fee"),
                    fine: money(data, "fine"),
                  },
                  asOf,
                  crypto.randomUUID(),
                );
              })
            }
          >
            <label>
              Фактическая дата
              <input
                type="date"
                name="paid"
                defaultValue={asOf}
                max={asOf}
                required
              />
            </label>
            <label>
              Сумма целиком или часть, ₽
              <MoneyInput name="cash" value={remaining} required />
            </label>
            {automatic && (
              <label>
                Счёт списания
                <select name="source" required>
                  {j.items
                    .filter((i) => i.kind === "account" && !i.archived)
                    .map((i) => (
                      <option key={i.key} value={i.key}>
                        {i.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {payment && (
              <>
                <small>
                  Из общей суммы укажите проценты, комиссию и штраф по выписке.
                  Остальное уменьшит основной долг.
                </small>
                {charges.map((key, i) => (
                  <label key={key}>
                    {["Проценты", "Комиссия", "Штраф"][i]}, ₽
                    <MoneyInput name={key} value={rest(key)} />
                  </label>
                ))}
              </>
            )}
            <button type="submit" className="primary" disabled={locked}>
              Подтвердить факт
            </button>
          </form>
          {automatic && (
            <details>
              <summary>Уточнить график для переноса или пропуска</summary>
              <form
                className="sigForm"
                onSubmit={(e) =>
                  submit(e, (data) =>
                    specifyPayment(
                      j,
                      p,
                      String(data.get("statementAccount")),
                      money(data, "statementInterest"),
                      crypto.randomUUID(),
                    ),
                  )
                }
              >
                <small>
                  Подтвердите состав взноса {rubles(p.amount)} по выписке.
                  Индивидуальная запись заменит автоматический взнос этого
                  месяца и сохранит связанные оплаты.
                </small>
                <label>
                  Счёт по выписке
                  <select name="statementAccount" required>
                    {j.items
                      .filter((i) => i.kind === "account" && !i.archived)
                      .map((i) => (
                        <option key={i.key} value={i.key}>
                          {i.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Проценты за весь взнос, ₽
                  <MoneyInput name="statementInterest" required />
                </label>
                <button type="submit" disabled={locked}>
                  Подтвердить индивидуальный взнос
                </button>
              </form>
            </details>
          )}
          {!automatic && (
            <>
              <form
                className="sigForm"
                onSubmit={(e) =>
                  submit(
                    e,
                    (data) =>
                      changeEvent(j, p, { date: String(data.get("move")) }),
                    "move",
                  )
                }
              >
                <label>
                  Новая дата остатка
                  <input
                    name="move"
                    type="date"
                    defaultValue={p.date}
                    required
                  />
                </label>
                <button disabled={locked}>Перенести остаток</button>
              </form>
              {flow(p) && !p.payroll && (
                <form
                  className="sigForm"
                  onSubmit={(e) =>
                    submit(e, (data) =>
                      changeEvent(
                        j,
                        p,
                        { amount: money(data, "target") },
                        data.get("scope") === "series",
                      ),
                    )
                  }
                >
                  <label>
                    Новый полный план, ₽
                    <MoneyInput name="target" value={p.amount} required />
                  </label>
                  {p.regular && (
                    <label>
                      Изменить
                      <select name="scope">
                        <option value="one">Только этот платёж</option>
                        <option value="series">Этот и последующие</option>
                      </select>
                    </label>
                  )}
                  <button disabled={locked}>Изменить сумму</button>
                </form>
              )}
              {!paid && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => apply(() => changeEvent(j, p, { skip: true }))}
                >
                  Пропустить
                </button>
              )}
              {p.regular && !p.payroll && (
                <>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() =>
                      apply(() => changeEvent(j, p, { state: "paused" }, true))
                    }
                  >
                    Приостановить серию
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      if (confirm("Завершить серию с выбранной даты?"))
                        apply(() =>
                          changeEvent(j, p, { state: "ended" }, true),
                        );
                    }}
                  >
                    Завершить серию
                  </button>
                </>
              )}
            </>
          )}
        </>
      )}
      {p.state !== "active" && (
        <button
          type="button"
          disabled={locked}
          onClick={() =>
            apply(() =>
              p.state === "skipped"
                ? changeEvent(j, p, { skip: false })
                : changeEvent(j, p, { state: "active" }, true),
            )
          }
        >
          {p.state === "skipped" ? "Восстановить событие" : "Возобновить серию"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </div>
  );
}
