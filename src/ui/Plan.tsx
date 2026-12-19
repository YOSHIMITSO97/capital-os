import { useMemo, useState } from "react";
import { type Journal } from "../core/journal";
import { today } from "../core/time";
import { rubles, parseMoney } from "../core/ledger";
import { plan, scenario } from "../core/plan";
const period = (m: string) => m.slice(5) + "." + m.slice(0, 4);
export function Plan({ journal }: { journal: Journal }) {
  const [months, setMonths] = useState(6);
  const [income, earn] = useState(""),
    [expenses, spend] = useState("");
  const now = today();
  const result = useMemo(() => {
    try {
      return plan(journal, months, now);
    } catch {
      return null;
    }
  }, [journal, months, now]);
  if (!result)
    return (
      <article role="alert">
        Не удалось рассчитать прогноз. Проверьте суммы и параметры долгов.
      </article>
    );
  const { base, rows, empty, missing } = result;
  let adjusted;
  try {
    adjusted = scenario(
      rows,
      parseMoney(income || "0"),
      parseMoney(expenses || "0"),
    );
  } catch {}
  const end = adjusted?.at(-1),
    gap = adjusted?.find((r) => r.liquid < 0);
  const line = (name: string, n: number) => (
    <div className="row metric">
      <span>{name}</span>
      <b>{rubles(n)}</b>
    </div>
  );
  return (
    <>
      <h2>Прогноз капитала</h2>
      <div className="chips">
        {[3, 6, 12, 24].map((n) => (
          <button
            key={n}
            aria-pressed={months === n}
            onClick={() => setMonths(n)}
          >
            {n} мес.
          </button>
        ))}
      </div>
      {end && (
        <article className="finance-summary">
          <span>Чистый капитал · {period(end.m)}</span>
          <b>{rubles(end.wealth)}</b>
          <span>Сейчас · {rubles(base.wealth)}</span>
          <span>Без дополнительных сумм · {rubles(rows.at(-1)!.wealth)}</span>
        </article>
      )}
      {empty && (
        <p>
          В этом периоде нет плановых доходов и расходов. Фактические операции
          автоматически не повторяются.
        </p>
      )}
      {missing && (
        <p role="alert">
          Есть долг без суммы платежа. В прогнозе по нему нет списаний.
        </p>
      )}
      <article>
        <h2>Сценарий на месяц</h2>
        <small>
          Суммы прибавляются к плану каждый месяц. Журнал не меняется.
        </small>
        <label>
          Дополнительный доход, ₽
          <input
            inputMode="decimal"
            autoComplete="off"
            value={income}
            onChange={(e) => earn(e.target.value)}
          />
        </label>
        <label>
          Дополнительные расходы, ₽
          <input
            inputMode="decimal"
            autoComplete="off"
            value={expenses}
            onChange={(e) => spend(e.target.value)}
          />
        </label>
        {end ? (
          line("Разница с базовым планом", end.offset)
        ) : (
          <p role="alert">
            Проверьте суммы. Введите положительные числа с точностью до копейки
            в пределах лимита.
          </p>
        )}
        <button
          className="link"
          onClick={() => {
            earn("");
            spend("");
          }}
        >
          Сбросить сценарий
        </button>
      </article>
      {end && (
        <article>
          <h2>Доступные деньги</h2>
          {line("Сейчас", base.liquid)}
          {line("В конце периода", end.liquid)}
          {gap && (
            <p role="alert">
              Первый дефицит на конец месяца · {period(gap.m)} · не хватает{" "}
              {rubles(-gap.liquid)}
            </p>
          )}
          <small>
            Внутри месяца остаток может быть ниже. При дефиците расчёт
            продолжает учитывать все платежи по графику.
          </small>
        </article>
      )}
      {adjusted && (
        <article>
          <h2>Помесячный план</h2>
          {adjusted.map((r) => (
            <details key={r.m}>
              <summary>
                {period(r.m)} · поток {rubles(r.flow)}
              </summary>
              {line("Доходы", r.income)}
              {line("Расходы без кредитов", r.expenses)}
              {line("Платежи по долгам", r.paid)}
              {line("Начислено процентов", r.interest)}
              {line("Остаток долга", r.debt)}
              {line("Доступно", r.liquid)}
              {line("Чистый капитал", r.wealth)}
            </details>
          ))}
        </article>
      )}
      <article>
        <h2>Как рассчитано</h2>
        <p>
          От сегодняшних остатков считаем полные месяцы с {period(rows[0].m)}.
          Остаток текущего месяца пропущен. Учитываем только плановые доходы и
          расходы, включая ежемесячные. Платежи по долгам считаются отдельно. Не
          дублируйте их в расходах.
        </p>
        <p>
          Проценты начисляются с месяца первого платежа по ставке за год,
          делённой на 12. Если дата не указана или уже в текущем месяце либо
          раньше, начинаем со следующего месяца. Будущие комиссии, переоценка и
          доходность активов не моделируются.
        </p>
      </article>
    </>
  );
}
