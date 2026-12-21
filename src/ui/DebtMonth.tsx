import { useMemo } from "react";
import { debtMonth } from "../core/debtMonth";
import type { Journal } from "../core/journal";
import { rubles } from "../core/ledger";
import { dateLabel } from "../core/time";

export function DebtMonth({j, asOf, home, navigate}: {
  j: Journal;
  asOf: string;
  home?: boolean;
  navigate: (page: string) => void;
}) {
  const data = useMemo(() => {
    try { return debtMonth(j, asOf); }
    catch { return null; }
  }, [j, asOf]);
  if (!data) return <p role="alert">Проверьте суммы в бюджете. План платежей недоступен.</p>;
  const {loans, pending, unknown, remaining, dueNow, shortfall, firstGap} = data;
  const next = pending[0];
  if (home && !next && !unknown.length) return null;
  if(home && next && !shortfall && !unknown.length && !next.overdue && j.items.some(i=>i.kind==="account"))
    return <button className="link" onClick={()=>navigate("Долги")}>Долги до конца месяца · {rubles(remaining)} →</button>;
  return (
    <article className="debtMonth" aria-label="Платежи текущего месяца">
      <h2>Платежи до конца месяца</h2>
      {unknown.length > 0 && <p className="caution">Расчёт неполный. Уточните дату или сумму платежа по долгам — {unknown.join(", ")}.</p>}
      {loans.length > 0 && <div className="row metric">
        <span>Осталось по плану</span><b>{rubles(remaining)}</b>
      </div>}
      {dueNow > 0 && <div className="row metric">
        <span>В том числе к сегодняшнему дню</span><b>{rubles(dueNow)}</b>
      </div>}
      {!next && !unknown.length && <p>{loans.length ? "Платежи по плану учтены" : "На этот месяц платежей нет"}</p>}
      {home && next && <p>{next.overdue ? "Проверьте оплату" : "Ближайший платёж"} · {dateLabel(next.date)}<br/>{next.name} · {rubles(next.remaining)}</p>}
      {!home && loans.map((r,i) => (
        <div className="record" key={i}>
          <div className="row"><span>{r.name}</span><b>{r.remaining ? rubles(r.remaining) : "Учтено"}</b></div>
          <small>{dateLabel(r.date)} · План {rubles(r.target)} · Зачтено {rubles(Math.min(r.fact, r.target))}</small>
          {r.overdue && <p>Дата прошла. Проверьте оплату.</p>}
        </div>
      ))}
      {shortfall > 0 && next && <p className="caution">По бюджету {firstGap && "с " + dateLabel(firstGap)} возможна нехватка денег. Максимум за месяц · {rubles(shortfall)}. В один день списания считаем раньше поступлений.</p>}
      {!home && <small>Плановые платежи заменяют обычный график на этот месяц. Досрочные взносы учитываются отдельно. Даты прошлых месяцев повторяются по числу месяца.</small>}
      <button className="link" onClick={() => navigate(home ? "Долги" : "Бюджет")}>
        {home ? "К платежам по долгам →" : "Сверить с бюджетом →"}
      </button>
    </article>
  );
}
