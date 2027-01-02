import { useMemo, useState } from "react";
import { liquidity } from "../core/liquidity";
import { dateLabel } from "../core/time";
import { rubles } from "../core/ledger";
import type { reconcile } from "../core/reconcile";
import { Payroll, type CalendarProps } from "./Payroll";

export function Liquidity(
  props: CalendarProps & { review: ReturnType<typeof reconcile> },
) {
  const { j, asOf, review, save } = props;
  const [choice, choose] = useState(asOf);
  const result = useMemo(() => {
    try {
      return liquidity(j, asOf, review);
    } catch {
      return null;
    }
  }, [j, asOf, review]);
  if (!result)
    return (
      <p role="alert">
        Расчёт недоступен. Проверьте суммы операций и обязательств.
      </p>
    );
  const {
    days,
    minimum,
    gap,
    deficit,
    breach,
    free,
    protectedCash,
    next,
    income,
    untilIncome,
    grace,
    first,
    end,
    unknown,
    unlinked,
    delayed,
  } = result;
  const d = days.find((day) => day.date === choice) ?? days[0],
    k = days.indexOf(d);
  return (
    <>
      <div className="sigCard sigForm">
        <small>Прогноз · 60 дней · МСК</small>
        <h2>Ликвидность</h2>
        <div className="sigRow">
          Доступно сейчас<b>{rubles(first)}</b>
        </div>
        <div className="sigRow">
          Защищённый резерв<b>{rubles(protectedCash)}</b>
        </div>
        <div className="sigRow">
          Минимум до поступлений<b>{rubles(minimum)}</b>
        </div>
        <div className="sigRow">
          Минимум на конец дня<b>{rubles(result.minimumClosing)}</b>
        </div>
        <div className="sigRow">
          Свободные средства
          <b>
            {unknown.length || unlinked.length ? "Уточните план" : rubles(free)}
          </b>
        </div>
        {gap && (
          <p role="status">
            Кассовый разрыв с {dateLabel(gap)}. Наибольший дефицит ·{" "}
            {rubles(deficit)}.
          </p>
        )}
        {breach && protectedCash > 0 && (
          <p>Потребуется резерв с {dateLabel(breach)}.</p>
        )}
        {unknown.length > 0 && (
          <p role="status">
            Неполный прогноз. Сверьте ставку, дату и сумму взноса для
            обязательств · {unknown.join(", ")}.
          </p>
        )}
        {!!unlinked.length && (
          <details>
            <summary>Сверить план и факт · {unlinked.length}</summary>
            <small>
              В прогнозе есть планы той же категории, что и проведённые
              операции. Возможен повторный учёт. Если операция исполняет план,
              свяжите их. Отменить привязку или выбрать другую категорию можно в
              бюджете.
            </small>
            {unlinked.slice(0, 5).map(({ o, matching }) => (
              <div key={o.id}>
                <p>
                  {dateLabel(o.date)} · {o.category} · {rubles(o.amount)}
                </p>
                {matching.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!save || props.busy}
                    onClick={() =>
                      save?.(
                        {
                          ...j,
                          history: [...j.history, o],
                          ops: j.ops.map((old) =>
                            old.id === o.id
                              ? { ...old, planId: p.reference }
                              : old,
                          ),
                        },
                        () => {},
                      )
                    }
                  >
                    Связать с планом · {p.note} · {dateLabel(p.date)} ·{" "}
                    {rubles(p.amount)}
                  </button>
                ))}
              </div>
            ))}
          </details>
        )}
        {delayed && <p>Просроченные доходы исключены.</p>}
        {next ? (
          <p>
            Ближайшее списание · {dateLabel(next.date)}
            <br />
            {next.name} · {rubles(next.amount)}
          </p>
        ) : (
          <p>На 60 дней нет запланированных списаний.</p>
        )}
        <p>
          Платежи{" "}
          {income
            ? "до поступления " + dateLabel(income.date)
            : "до " + dateLabel(end)}{" "}
          включительно · {rubles(untilIncome)}.
        </p>
        <details>
          <summary>Как рассчитан прогноз</summary>
          <small>
            Сначала расходы и взносы, затем доходы. Свободные средства равны
            положительному остатку минимальной суммы за 60 дней за вычетом
            доступной части резервного счёта. Вклады учтены в пределах
            немедленного снятия. Планы текущего месяца сверяйте с фактом в
            бюджете. Просроченные списания этого месяца отнесены на сегодня.
            Прошлые месяцы не переносятся. Следующие взносы по кредитам
            ориентировочные, с ежемесячной ставкой и указанным платежом. Для
            карт учитывается только заданный минимальный взнос. Платёж по льготе
            отдельно не прибавляется. Лимиты и непроверенные поступления не
            добавляются к остатку.
          </small>
        </details>
        <label>
          Остаток на дату
          <input
            type="date"
            min={asOf}
            max={end}
            value={d.date}
            onChange={(e) => choose(e.target.value)}
          />
        </label>
        <div className="sigRow">
          <button
            type="button"
            aria-label="Предыдущий день"
            disabled={!k}
            onClick={() => choose(days[k - 1].date)}
          >
            ‹
          </button>
          <b>{rubles(d.closing)}</b>
          <button
            type="button"
            aria-label="Следующий день"
            disabled={k === days.length - 1}
            onClick={() => choose(days[k + 1].date)}
          >
            ›
          </button>
        </div>
        <small>Минимум за день · {rubles(d.low)}</small>
        {d.entries.map((e, i) => (
          <div className="sigRow" key={i}>
            {e.name}
            {e.source === "estimate" ? " · оценка" : ""}
            <b>
              {e.kind === "income" ? "+" : "−"}
              {rubles(e.amount)}
            </b>
          </div>
        ))}
        {!d.entries.length && <small>Нет плановых движений за день.</small>}
        <details>
          <summary>Даты поступлений и списаний</summary>
          {days
            .filter((day) => day.entries.length)
            .map((day) => (
              <button
                type="button"
                className="sigRow"
                key={day.date}
                aria-pressed={day === d}
                onClick={() => choose(day.date)}
              >
                <span>
                  {dateLabel(day.date)}
                  <br />
                  {day.entries.map((e) => e.name).join(" · ")}
                </span>
                <b>{rubles(day.closing)}</b>
              </button>
            ))}
        </details>
      </div>
      {grace.map((t, i) => (
        <div className="sigCard sigForm" key={i}>
          <strong>{t.name} · льгота по выписке</strong>
          <small>
            На {dateLabel(t.asOf)}. Отдельно от минимального платежа, в прогноз
            не включено.
          </small>
          <p>
            {t.graceEnd ? "До " + dateLabel(t.graceEnd) : "Срок неизвестен"} ·{" "}
            {t.graceAmount === undefined
              ? "Уточните сумму"
              : rubles(t.graceAmount)}
          </p>
          {t.stale && (
            <small>
              После выписки были движения или прошёл срок. Обновите условия по
              данным банка.
            </small>
          )}
        </div>
      ))}
      {save && <Payroll {...props} />}
    </>
  );
}
