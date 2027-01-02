import { useId, useMemo, useState } from "react";
import {
  budgetOverview,
  budgetViews,
  putAnnualLimit,
  putMonthLimit,
  type BudgetView,
} from "../core/budgetDashboard";
import { sum, type Journal } from "../core/journal";
import { decimal, parseMoney, rubles } from "../core/ledger";
import { dateLabel } from "../core/time";
import { RubleField } from "./MoneyInput";
import "./budgetDashboard.css";

type Props = {
  j: Journal;
  month: string;
  onMonth: (month: string) => void;
  asOf: string;
  save: (next: Journal, done: () => void) => void;
};
type Overview = ReturnType<typeof budgetOverview>;
const percent = (n: number | null) =>
  n === null
    ? "—"
    : n.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%";

function Breakdown({ row: r }: { row: Overview["summary"] }) {
  return (
    <>
      <div className="budgetFacts">
        <small>Показатель</small>
        <small>План</small>
        <small>Факт</small>
        {(
          [
            ["Доходы", r.plannedIncome, r.income],
            ["Расходы", r.plannedExpense, r.expense],
            ["Разница", r.planDifference, r.difference],
            ...(r.principal || r.plannedPrincipal
              ? [["Тело долга", r.plannedPrincipal, r.principal] as const]
              : []),
            ...(r.plannedUndivided
              ? [["Без разбивки", r.plannedUndivided, 0] as const]
              : []),
            ...(r.principal || r.plannedPrincipal || r.plannedUndivided
              ? [["После долгов", r.planFree, r.free] as const]
              : []),
          ] as const
        ).map(([label, p, f]) => (
          <div key={label}>
            <span>{label}</span>
            <span>{rubles(p)}</span>
            <strong>{rubles(f)}</strong>
          </div>
        ))}
      </div>
      {r.plannedUndivided > 0 && (
        <small>
          Платежи без разбивки уменьшают прогноз потока. Доля процентов
          неизвестна и в план расходов не входит.
        </small>
      )}
      <div className="row metric">
        <span>Расходы от доходов</span>
        <b>{percent(r.ratio)}</b>
      </div>
      {r.limit !== null && (
        <>
          <div className="row metric">
            <span>Лимит · использовано {percent(r.execution)}</span>
            <b>{rubles(r.limit)}</b>
          </div>
          {r.carried > 0 && (
            <div className="row metric">
              <span>В том числе перенос</span>
              <b>{rubles(r.carried)}</b>
            </div>
          )}
          <div className="row metric">
            <span>Остаток лимита</span>
            <b>{rubles(r.left!)}</b>
          </div>
          {r.daily !== null && (
            <div className="row metric">
              <span>В день · осталось дней {r.daysLeft}</span>
              <b>{rubles(r.daily)}</b>
            </div>
          )}
        </>
      )}
    </>
  );
}

const labels = [
  "Янв",
  "Фев",
  "Мар",
  "Апр",
  "Май",
  "Июн",
  "Июл",
  "Авг",
  "Сен",
  "Окт",
  "Ноя",
  "Дек",
];
function Chart({
  months,
  onMonth,
}: {
  months: Overview["months"];
  onMonth: Props["onMonth"];
}) {
  const max = Math.max(
    1,
    ...months.flatMap((m) => [m.income, Math.abs(m.expense)]),
  );
  return (
    <>
      <small>
        Доходы и расходы по факту. Выберите месяц, чтобы открыть подробности.
      </small>
      <div className="budgetMonths">
        {months.map(({ month, income, expense }, i) => (
          <button
            type="button"
            key={month}
            onClick={() => onMonth(month)}
            aria-label={
              labels[i] +
              " · доходы " +
              rubles(income) +
              " · расходы " +
              rubles(expense)
            }
          >
            <span>{labels[i]}</span>
            <span>
              <i style={{ width: (100 * income) / max + "%" }} />
              <i
                style={{
                  width: (100 * Math.abs(expense)) / max + "%",
                  background: expense < 0 ? "var(--accent)" : undefined,
                }}
              />
            </span>
            <span>
              {rubles(income)}
              <br />
              {rubles(expense)}
            </span>
          </button>
        ))}
      </div>
      <small>
        Верхняя полоса — доходы, нижняя — расходы за вычетом возвратов.
        Отрицательная сумма означает превышение возвратов.
      </small>
    </>
  );
}

function Limits({
  j,
  month,
  save,
  items,
}: {
  j: Journal;
  month: string;
  save: Props["save"];
  items: string[];
}) {
  const id = useId();
  const year = month.slice(0, 4);
  const [category, choose] = useState("");
  const [annual, toggle] = useState(false);
  const [amount, edit] = useState("");
  const [carry, allow] = useState(false);
  const [error, warn] = useState("");
  const [message, notify] = useState("");
  function prefill(key: string, mode?: boolean) {
    const row = j.limits.find((x) => x.month === month && x.category === key);
    const all = mode ?? !!row?.annual;
    choose(key);
    toggle(all);
    allow(!!row?.carry);
    warn("");
    notify("");
    try {
      edit(
        all
          ? decimal(
              sum(
                j.limits
                  .filter((x) => x.month.startsWith(year) && x.category === key)
                  .map((x) => x.amount),
              ),
            )
          : row
            ? decimal(row.amount)
            : "",
      );
    } catch {
      edit("");
    }
  }
  return (
    <details className="fold">
      <summary
        onClick={(e) => {
          // Native toggle is queued and may arrive after the first edit.
          // Initialise on activation, before the browser exposes the fields.
          if (!e.currentTarget.closest("details")?.open) prefill(category);
        }}
      >
        Настроить бюджет
      </summary>
      <label>
        Категория или весь бюджет
        <input
          maxLength={100}
          list={id}
          placeholder="Все категории"
          value={category}
          onChange={(e) => prefill(e.target.value)}
        />
        <datalist id={id}>
          {items.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </datalist>
      </label>
      <label>
        Режим лимита
        <select
          value={annual ? "year" : "month"}
          onChange={(e) => prefill(category, e.target.value === "year")}
        >
          <option value="month">Независимые месяцы</option>
          <option value="year">Распределить годовой лимит</option>
        </select>
      </label>
      <label>
        {annual ? "На год " + year : "На месяц " + month}, ₽
        <RubleField
          value={amount}
          onValue={(v) => {
            edit(v);
            notify("");
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={carry}
          onChange={(e) => {
            allow(e.target.checked);
            notify("");
          }}
        />{" "}
        Прибавить неиспользованный лимит предыдущего месяца
      </label>
      <small>
        {annual
          ? "Сумма заменит лимиты этой категории за все 12 месяцев. Копейки распределятся с января. Перенос применяется в каждом месяце года."
          : "Изменение коснётся только выбранного месяца. Остальные суммы сохранятся, годовой итог будет их суммой с новым лимитом."}
      </small>
      <button
        type="button"
        className="primary"
        onClick={() => {
          try {
            const value = parseMoney(amount),
              key = category.trim();
            const limits = annual
              ? putAnnualLimit(j.limits, year, key, value, carry)
              : putMonthLimit(j.limits, month, key, value, carry);
            warn("");
            notify("");
            save({ ...j, limits }, () => notify("Бюджет сохранён"));
          } catch (e) {
            warn((e as Error).message);
          }
        }}
      >
        {annual ? "Применить к 12 месяцам" : "Сохранить лимит месяца"}
      </button>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
    </details>
  );
}

export function BudgetDashboard({ j, month, onMonth, asOf, save }: Props) {
  const [view, setView] = useState<BudgetView>("Месяц");
  const [selected, select] = useState(asOf);
  const day = selected.startsWith(month) ? selected : month + "-01";
  const report = useMemo(() => {
    try {
      return budgetOverview(j, day, view, asOf);
    } catch (e) {
      return (e as Error).message;
    }
  }, [j, day, view, asOf]);
  const items = useMemo(
    () => [
      ...new Set(
        [
          ...j.limits.map((l) => l.category),
          ...j.ops.map((o) => o.category),
        ].filter(Boolean),
      ),
    ],
    [j],
  );
  return (
    <article className="budgetPanel">
      <div className="chips">
        {budgetViews.map((v) => (
          <button
            type="button"
            key={v}
            aria-pressed={view === v}
            onClick={() => setView(v)}
          >
            {v}
          </button>
        ))}
      </div>
      {(view === "День" || view === "Неделя") && (
        <label>
          Дата бюджета
          <input
            type="date"
            value={day}
            min="1901-01-01"
            max="9998-12-31"
            onChange={(e) => {
              const value = e.target.value;
              if (value && e.target.validity.valid) {
                select(value);
                onMonth(value.slice(0, 7));
              }
            }}
          />
        </label>
      )}
      {typeof report === "string" ? (
        <p role="alert">{report}</p>
      ) : (
        <>
          <h3>
            {dateLabel(report.first)}
            {report.last !== report.first ? " – " + dateLabel(report.last) : ""}
          </h3>
          {view === "Год" && (
            <Chart
              months={report.months}
              onMonth={(m) => {
                onMonth(m);
                setView("Месяц");
              }}
            />
          )}
          <Breakdown row={report.summary} />
          {report.categories.map((r) => (
            <details className="fold" key={r.category}>
              <summary>
                {r.category} ·{" "}
                {r.income
                  ? "доходы " +
                    rubles(r.income) +
                    (r.expense ? " · расходы " + rubles(r.expense) : "")
                  : rubles(r.expense)}
              </summary>
              <Breakdown row={r} />
            </details>
          ))}
          <small>
            План относится к расчётному периоду, факт — к дате операции.
            Основной долг показан отдельно от расходов. Общий лимит и категории
            не складываются. Для дней и недель действует ориентир по доле дней
            каждого месяца.
          </small>
        </>
      )}
      <Limits key={month} j={j} month={month} save={save} items={items} />
    </article>
  );
}
