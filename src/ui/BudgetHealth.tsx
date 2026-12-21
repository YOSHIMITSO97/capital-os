import type { plan } from "../core/plan";
import { budgetHealth } from "../core/budgetHealth";
import { rubles } from "../core/ledger";
import { dateLabel } from "../core/time";

export function BudgetHealth({p}: {p: ReturnType<typeof plan>}) {
  const h = budgetHealth(p);
  const money = (n: number | null) => n === null ? "За пределами лимита" : rubles(n);
  const start = p.current ? p.asOf : p.first + "-01";
  return (
    <article aria-label="Устойчивость бюджета">
      <h2>Устойчивость бюджета</h2>
      <small>Базовый план с {dateLabel(start)} до конца {dateLabel(p.rows.at(-1)?.m ?? start.slice(0,7))}.
        {" "}Доплаты из сценария не учитываются.</small>
      {h.incompleteDebt && <p role="alert">Уточните даты и суммы платежей по долгам.
        Списания могут быть занижены. Покрытие пока не рассчитано.</p>}
      {h.coverage !== null && <>
        <div className="row metric">
          <span>Доля списаний, покрытая доходами</span>
          <b>{!h.noIncome && h.coverage === 0 ? "<1" : h.coverage}%</b>
        </div>
        <progress aria-label="Покрытие списаний" max={100} value={h.coverage} />
      </>}
      {h.firstGap && <p role="alert">
        Денег может не хватить уже {dateLabel(h.firstGap)}.
        {" "}Наибольшая нехватка · {rubles(-h.minimum)}
        {h.worstDay && " · " + dateLabel(h.worstDay)}.
      </p>}
      {h.noFutureIncome && <p>На следующие месяцы нет плановых доходов.</p>}
      {h.noFutureExpenses && <p>На следующие месяцы нет бытовых расходов в плане.
        Проверьте регулярные траты.</p>}
      {h.delayed && <p>Задержанные поступления исключены из расчёта.</p>}
      <details>
        <summary>Из чего складывается покрытие</summary>
        <div className="row metric"><span>Поступления по плану</span><b>{money(h.income)}</b></div>
        <div className="row metric"><span>Расходы и платежи по долгам</span><b>{money(h.outflow)}</b></div>
        <small>Доля показывает, сколько списаний за весь период покрывают доходы без начального остатка.
          При проверке нехватки учитываем доступный остаток и даты. Сначала списываем деньги, затем зачисляем поступления за день.</small>
      </details>
    </article>
  );
}
