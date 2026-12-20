import { useMemo, useState } from "react";
import { expenseInsights } from "../core/expenseInsights";
import { rubles } from "../core/ledger";
import type { Journal } from "../core/journal";
import { dateLabel, today } from "../core/time";
import "./ExpenseInsights.css";

export function ExpenseInsights({j, month}: {j: Journal; month: string}) {
  const asOf = today();
  const data = useMemo(() => expenseInsights(j, month, asOf), [j, month, asOf]);
  const [expanded, setExpanded] = useState("");
  const all = expanded === month;
  return (
    <article className="expense-insights">
      <h2>Расходы по категориям</h2>
      <div className="row metric">
        <span>С учётом возвратов</span>
        <b>{rubles(data.total)}</b>
      </div>
      <p><small>
        {data.partial ? "С начала месяца по " : "Полный месяц по "}
        {dateLabel(data.through)}.
        {data.comparable
          ? " Сравнение с периодом с 1-го по " + dateLabel(data.priorThrough) + "."
          : " За предыдущий период расходов и возвратов не записано."}
      </small></p>
      {!data.rows.length && <p>Расходов нет</p>}
      {data.rows.slice(0, all ? undefined : 5).map(r => (
        <div className="record" key={r.name}>
          <div className="row">
            <span>{r.name}</span>
            <b>{rubles(r.amount)}</b>
          </div>
          {data.peak > 0 && (
            <div className="expense-track" aria-hidden="true">
              <div data-credit={r.amount < 0}
                style={{width: Math.abs(r.amount) / data.peak * 100 + "%"}} />
            </div>
          )}
          {r.amount < 0 && <small>Возвраты превысили расходы. </small>}
          {r.before !== null && r.delta !== null && <small>
            Ранее {rubles(r.before)} · {r.delta === 0 ? "без изменений" :
              !Number.isSafeInteger(r.delta) ? "разница вне диапазона" :
              (r.delta > 0 ? "больше на " : "меньше на ") + rubles(Math.abs(r.delta))}
          </small>}
        </div>
      ))}
      {data.rows.length > 5 && <button className="link" aria-expanded={all}
        onClick={() => setExpanded(all ? "" : month)}>
        {all ? "Свернуть категории" : "Все категории · " + data.rows.length}
      </button>}
      {data.rows.length > 0 && <details>
        <summary>Как считаются расходы</summary>
        <p>Из списаний вычитаем возвраты по дате записи. По долгам учитываем
          проценты, комиссии и штрафы. Планы и отменённые операции исключены.</p>
        <p>Длина полосы показывает размер суммы без знака относительно самой
          большой суммы в выбранном периоде. Дни без записей считаются нулевыми.</p>
      </details>}
    </article>
  );
}
