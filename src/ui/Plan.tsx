import {Hint} from "./Details";
import { BudgetHealth } from "./BudgetHealth";
import { stress } from "../core/stress";
import { Month } from "./Month";
import { useMemo, useState } from "react";
import { type Journal } from "../core/journal";
import { today, dateLabel } from "../core/time";
import { rubles, parseMoney } from "../core/ledger";
import { compareDecisions, plan, scenario } from "../core/plan";
const period = (m: string) => m.slice(5) + "." + m.slice(0, 4);
export function Plan({ journal }: { journal: Journal }) {
  const [months, setMonths] = useState(6);
  const [income, earn] = useState(""),
    [expenses, spend] = useState("");
  const now = today();
  const result = useMemo(() => {
    try {
      return plan(journal, months, now, true);
    } catch {
      return null;
    }
  }, [journal, months, now]);
  if (!result)
    return (
      <article role="alert">
        Не удалось рассчитать прогноз. Проверьте суммы, сроки и ставки по долгам. Для беспроцентного долга укажите ставку 0.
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
  const days = adjusted?.flatMap((r) => r.timeline.entries) ?? [];
  const firstLow = days.find((d) => d.low < 0);
  const line = (name: string, n: number) => (
    <div className="row metric">
      <span>{name}</span>
      <b>{rubles(n)}</b>
    </div>
  );
  return (
    <>
      <Month j={journal} asOf={now} />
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
        <details className="fold" open><summary>Сценарий на месяц</summary>
        <Hint label="Как работает сценарий">
          Суммы прибавляются к плану каждый месяц. Журнал не меняется.
        </Hint>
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
      </details></article>
      {end && (
        <article>
          <details className="fold" open><summary>Доступные деньги</summary>
          {line("Сейчас", base.liquid)}
          {line("На начало прогноза полных месяцев", result.opening.liquid)}
          {line("В конце периода", end.liquid)}
          {gap && (
            <p role="alert">
              Первый дефицит на конец месяца · {period(gap.m)} · не хватает{" "}
              {rubles(-gap.liquid)}
            </p>
          )}
          <Hint label="Порядок списаний">
            В один день сначала учитываем списания. Для дополнительных сумм
            расход ставим на первое число, доход — на последнее. Если срок
            первого платежа уже наступил или не задан, используем первое число
            следующего месяца. При дефиците расчёт продолжает учитывать все
            платежи по графику.
          </Hint>
        </details></article>
      )}
      {adjusted && (
        <article>
          <details className="fold" open><summary>Платёжный календарь</summary>
          {firstLow && (
            <p role="alert">
              Нехватка до поступлений · {dateLabel(firstLow.date)} ·{" "}
              {rubles(-firstLow.low)}
            </p>
          )}
          {days.length > 0 ? (
            line(
              "Минимальный остаток",
              Math.min(...adjusted.map((r) => r.timeline.minimum)),
            )
          ) : (
            <p>В этом периоде нет плановых платежей и поступлений.</p>
          )}
          {adjusted
            .filter((r) => r.timeline.entries.length)
            .map((r) => (
              <details key={r.m}>
                <summary>
                  {period(r.m)} · минимум {rubles(r.timeline.minimum)}
                </summary>
                {r.timeline.entries.map((d) => (
                  <div key={d.date} className="record">
                    <b>{dateLabel(d.date)}</b>
                    {d.expense > 0 && line("Расходы", d.expense)}
                    {d.loan > 0 && line("Платежи по долгам", d.loan)}
                    {line("До поступлений", d.low)}
                    {d.income > 0 && line("Поступления", d.income)}
                    {line("К концу дня", d.closing)}
                  </div>
                ))}
              </details>
            ))}
        </details></article>
      )}
      {result.estimatedCards && <p role="alert">Взносы по карте после срока выписки — оценки. Для подтверждения нужна новая выписка. Рейтинг сценариев отключён.</p>}
      {result.futurePayment && <p role="alert">Прогноз учитывает договорный график. Ручные платежи будущих месяцев не включены. Рейтинг сценариев отключён.</p>}
      <BudgetHealth p={result} />
      <Stress p={result} />
      {adjusted && <Decisions projection={{ ...result, rows: adjusted }} />}
      {adjusted && (
        <article>
          <details className="fold" open><summary>Помесячный план</summary>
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
        </details></article>
      )}
      <article>
        <details className="fold"><summary>Как рассчитано</summary>
        <p>
          Полные месяцы с {period(rows[0].m)} начинаются с прогноза на конец
          текущего месяца. В текущем месяце по графику сначала погашаются уже
          начисленные проценты, затем основной долг. Для частичной оплаты явного
          плана сначала засчитываются комиссии и штрафы, затем проценты и
          основной долг. Учитываем только плановые доходы и расходы, включая
          ежемесячные. Платежи по долгам считаются отдельно. Не дублируйте их в
          расходах.
        </p>
        <p>
          Проценты начисляются с месяца первого платежа по ставке за год,
          делённой на 12. Если дата не указана или уже в текущем месяце либо
          раньше, начинаем со следующего месяца. В базовом плане будущие
          комиссии, переоценка и доходность активов не моделируются.
        </p>
      </details></article>
    </>
  );
}

function Decisions({ projection: p }: { projection: ReturnType<typeof plan> }) {
  const [values, set] = useState(["", "", "", "", ""]);
  const [amount, save, invest, resale, reserve] = values;
  const rate = (s: string) => {
    if (!/^-?\d{1,4}([.,]\d{1,2})?$/.test(s.trim())) throw Error();
    return Number(s.replace(",", "."));
  };
  let results;
  try {
    results = compareDecisions(
      p,
      parseMoney(amount),
      rate(save),
      rate(invest),
      parseMoney(resale || "0"),
      parseMoney(reserve || "0"),
    );
  } catch {}
  return (
    <article>
      <details className="fold" open><summary>Симулятор решений</summary>
      <small>
        Разовая сумма в конце {period(p.first)} после платежей. Доступно по
        сценарию месяца · {rubles(p.rows[0].liquid)}.
      </small>
      {[
        "Сумма решения, ₽",
        "Накопления, % годовых",
        "Инвестиции, % годовых",
        "Стоимость покупки в конце срока, ₽",
        "Минимум на счёте, ₽",
      ].map((title, i) => (
        <label key={title}>
          {title}
          <input
            autoComplete="off"
            inputMode={i === 2 ? "text" : "decimal"}
            placeholder={i === 3 ? "0" : undefined}
            value={values[i]}
            onChange={(e) =>
              set(values.map((s, k) => (k === i ? e.target.value : s)))
            }
          />
        </label>
      ))}
      <Hint label="Какие ставки вводить">
        Введите обе эффективные ставки после налогов и комиссий. Для инвестиций
        возможен убыток до −100%. Ставки сценарные, максимум 1 000%. Для обычной
        траты оставьте стоимость пустой.
      </Hint>
      {results ? (
        <>
          <h3>На конец {period(p.rows.at(-1)!.m)}</h3>
          <Hint label="С чем сравниваются варианты">
            Изменение капитала относительно денег на счёте без процентов
          </Hint>
          <section aria-label="Сравнение с резервом">
            <h3>Сравнение с резервом</h3>
            {results[0].incomplete ? <p>Проверьте сроки и ручные планы платежей. Рейтинг недоступен.</p> :
              results[0].before < results[0].reserve ?
                <p>Ещё до решения остаток опускается до {rubles(results[0].before)}. Сначала восстановите резерв.</p> :
              results.some(r=>r.alternative===0) ?
                <p>Наибольший расчётный капитал при сохранении резерва · {results.filter(r=>r.alternative===0).map(r=>r.name).join(", ")}</p> :
                <p>Ни один сценарий не сохраняет резерв.</p>}
            {results[0].unallocated > p.rows[0].liquid && <p>Сумма превышает доступный остаток на дату решения.</p>}
            <small>Разница с лидером показывает альтернативную стоимость. Учитываются введённые ставки и сроки. Риск потери капитала не оценён.</small>
          </section>
          {results.map((r, i) => (
            <details key={r.name}>
              <summary>
                {r.name} ·{" "}
                <b>
                  {r.gain > 0 ? "+" : ""}
                  {rubles(r.gain)}
                </b>
              </summary>
              <p>Доступно сразу после решения · {rubles(r.afterDecision)}</p>
              <p>Минимум после решения · {rubles(r.minimum)}</p>
              {r.breach && <p>Резерв нарушен · {dateLabel(r.breach)}. Максимальная нехватка до резерва · {rubles(r.shortfall)}</p>}
              {r.alternative !== null && <p>Разница с лидером · {rubles(r.alternative)}</p>}
              {r.unallocated>0 && <p>Не распределено из запрошенной суммы · {rubles(r.unallocated)}</p>}
              {i > 0 && (
                <div className="row metric">
                  <span>Направлено</span>
                  <b>{rubles(r.used)}</b>
                </div>
              )}
              <div className="row metric">
                <span>Чистый капитал</span>
                <b>{rubles(r.wealth)}</b>
              </div>
              <div className="row metric">
                <span>Доступно в конце</span>
                <b>{rubles(r.liquid)}</b>
              </div>
            </details>
          ))}
          {results
            .filter((r) => r.gap)
            .map((r) => (
              <p role="alert" key={r.name}>
                {r.name} · первый дефицит в {period(r.gap!)}
              </p>
            ))}
          {results.length === 4 && (
            <small>
              Досрочный вариант недоступен. Проверьте обязательные платежи и
              наличие остатка долга после платежей первого месяца.
            </small>
          )}
        </>
      ) : (
        amount && (
          <p role="alert">
            Укажите сумму больше нуля и обе ставки. Проверьте значения и
            точность до двух знаков.
          </p>
        )
      )}
      <details>
        <summary>Условия сравнения</summary>
        <p>
          Доходность начисляется со второго месяца по сложной ставке. Накопления
          доступны в конце срока. Инвестиции и покупка остаются в капитале без
          продажи. Введите их оценки с учётом издержек.
        </p>
        <p>
          Резерв проверяется по дням до возврата накоплений. Списания учитываются раньше зачислений. Доплата идёт на долги с высокой ставкой после первого обязательного
          платежа. Остаток суммы остаётся на счёте. При дефиците расчёт
          условный. Журнал не меняется.
        </p>
      </details>
      <button className="link" onClick={() => set(["", "", "", "", ""])}>
        Очистить сравнение
      </button>
    </details></article>
  );
}

function Stress({ p }: { p: ReturnType<typeof plan> }) {
  const [loss, setLoss] = useState("100"),
    [growth, setGrowth] = useState("0"),
    [once, setOnce] = useState("");
  let result;
  try {
    if (/^\d{1,3}$/.test(loss) && /^\d{1,4}$/.test(growth))
      result = stress(p, +loss, +growth, parseMoney(once || "0"));
  } catch {}
  return (
    <article>
      <details>
        <summary>Финансовый стресс-тест</summary>
        <p>
          С {dateLabel(p.asOf)} до конца {period(p.rows.at(-1)!.m)}. Меняем
          только оставшиеся плановые доходы и расходы. Платежи по долгам
          сохраняются. Дополнительные суммы из сценария выше не включены.
        </p>
        {p.current?.unknown.length || p.missing ? (
          <p role="alert">
            У части долгов нет даты или суммы. Резерв может быть занижен.
          </p>
        ) : null}
        {!p.rows.some((r) => r.expenses) && (
          <p>
            На полные месяцы расходы не запланированы. Добавьте планы для оценки
            резерва.
          </p>
        )}
        <label>
          Снижение доходов, %
          <input
            inputMode="numeric"
            value={loss}
            onChange={(e) => setLoss(e.target.value)}
          />
        </label>
        <label>
          Рост расходов, %
          <input
            inputMode="numeric"
            value={growth}
            onChange={(e) => setGrowth(e.target.value)}
          />
        </label>
        <label>
          Разовая трата сегодня, ₽
          <input
            inputMode="decimal"
            value={once}
            onChange={(e) => setOnce(e.target.value)}
          />
        </label>
        {result ? (
          <div aria-live="polite">
            <p>Без стресса к концу срока · {rubles(p.rows.at(-1)!.liquid)}</p>
            <p>После стресса · {rubles(result.cash)}</p>
            <p>Минимальный остаток · {rubles(result.minimum)}</p>
            <p>
              Исчерпание резерва ·{" "}
              {result.exhausted
                ? dateLabel(result.exhausted)
                : "не ожидается в этом периоде"}
            </p>
            <p>
              Первая нехватка денег при стрессе ·{" "}
              {result.gap ? dateLabel(result.gap) : "нет"}
            </p>
            <b>Дополнительно нужно · {rubles(result.shortfall)}</b>
            <p>
              В пределах дня списания идут раньше поступлений. Расчёт до
              распределения денег на цели.
            </p>
          </div>
        ) : (
          <p role="alert">
            Введите целые проценты снижения от 0 до 100 и роста от 0 до 1000.
            Проверьте сумму траты.
          </p>
        )}
        <button
          onClick={() => {
            setLoss("0");
            setGrowth("0");
            setOnce("");
          }}
        >
          Убрать стресс
        </button>
      </details>
    </article>
  );
}
