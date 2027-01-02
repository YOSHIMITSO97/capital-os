import { EventCalendar } from "./EventCalendar";
import { useMemo } from "react";
import { Liquidity } from "./Liquidity";
import type { CalendarProps } from "./Payroll";
import { rubles } from "../core/ledger";
import { reconcile } from "../core/reconcile";
import { dateLabel } from "../core/time";

export function CashCalendar(props: CalendarProps) {
  const { j, asOf } = props;
  const review = useMemo(() => {
    try {
      return reconcile(j, asOf);
    } catch {
      return null;
    }
  }, [j, asOf]);

  if (!review)
    return <p role="alert">Календарь недоступен. Проверьте суммы в бюджете.</p>;

  if (props.extended)
    return (
      <>
        <EventCalendar {...props} review={review} />
        <Liquidity {...props} review={review} />
      </>
    );
  const { timeline, unknown, rows } = review;
  const { entries, minimum, closing } = timeline;
  const delayed = rows.some((r) => r.kind === "income" && r.overdue);
  if (!entries.length && !delayed && minimum >= 0) return null;
  const gap = entries.find((d) => d.low < 0);
  return (
    <article className="cashCalendar" aria-label="Денежный календарь">
      <div className="row">
        <h2>До конца месяца</h2>
        <small>Прогноз на {dateLabel(asOf)} · МСК</small>
      </div>
      <div className="row metric">
        <span>Остаток на конец месяца</span>
        <b>{rubles(closing)}</b>
      </div>
      {minimum < 0 && (
        <p>
          Риск нехватки денег с {dateLabel(gap?.date ?? asOf)}. Максимальная
          нехватка за период · {rubles(-minimum)}
        </p>
      )}
      {unknown.length > 0 && (
        <p>Прогноз неполный. Проверьте сроки и суммы в разделе «Долги».</p>
      )}
      {delayed && <p>Задержанные поступления в прогноз не включены.</p>}
      {entries.length > 0 && (
        <details>
          <summary>Календарь по дням · {entries.length}</summary>
          <p>
            Сначала списания, затем поступления. Просроченные списания отнесены
            на сегодня. Показаны дни с движением денег по плану.
          </p>
          {entries.map((d) => (
            <section className="record" key={d.date}>
              <div className="row">
                <time dateTime={d.date}>
                  {d.date === asOf ? "Сегодня" : dateLabel(d.date)}
                </time>
                <b>Остаток {rubles(d.closing)}</b>
              </div>
              {d.expense > 0 && <div>Расходы −{rubles(d.expense)}</div>}
              {d.loan > 0 && <div>Платежи по долгам −{rubles(d.loan)}</div>}
              {d.income > 0 && <div>Поступления +{rubles(d.income)}</div>}
              {d.low < 0 && (
                <div>Не хватает в течение дня · {rubles(-d.low)}</div>
              )}
            </section>
          ))}
        </details>
      )}
    </article>
  );
}
