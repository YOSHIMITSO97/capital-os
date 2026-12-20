import { useMemo, useState } from "react";
import { debtFree } from "../core/debtFree";
import { type Journal } from "../core/journal";
import { parseMoney, rubles } from "../core/ledger";
import { dateLabel } from "../core/time";

export function DebtFree({j, asOf}: {j: Journal; asOf: string}) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const data = useMemo(() => {
    if (!open) return null;
    try {
      return debtFree(j, asOf, parseMoney(raw.trim() || "0"));
    } catch {
      return {state: "invalid"} as const;
    }
  }, [open, raw, j, asOf]);
  return (
    <article>
      <details onToggle={e => setOpen(e.currentTarget.open)}>
        <summary>Debt Free · План выхода из долгов</summary>
        <p>Сначала учитываем оставшиеся платежи этого месяца. Со следующего месяца направляем освободившиеся взносы на другие долги.</p>
        <label>
          Дополнительно каждый месяц, ₽
          <input inputMode="decimal" autoComplete="off" placeholder="0,00"
            value={raw} onChange={e => setRaw(e.target.value)} />
        </label>
        {data?.state === "invalid" && <p role="alert">Проверьте суммы и формат доплаты. Укажите рубли с точностью до копейки.</p>}
        {data?.state === "missing" && <p>Для расчёта укажите даты и обязательные платежи по активным долгам.</p>}
        {data?.state === "clear" && <p>После выполнения плана текущего месяца долгов не останется.{data.gap && " По бюджету возможна нехватка денег " + dateLabel(data.gap) + "."}</p>}
        {data?.state === "unfinished" && <p>Обе стратегии оставляют долг через 600 месяцев. Проверьте ставки и размер взноса.</p>}
        {data?.state === "ready" && (
          <>
            <div className="row metric">
              <span>Прогноз погашения</span><b>{dateLabel(data.result.lastDate)}</b>
            </div>
            <p>{data.method === "rate" ? "Сначала высокая ставка" : "Сначала малый остаток"} · минимум процентов среди завершённых вариантов при одинаковом бюджете.</p>
            {data.savings === undefined ? (
              <p>Исходный график не завершён за 600 месяцев. Экономия не определена.</p>
            ) : (
              <>
                <div className="row metric">
                  <span>{data.savings >= 0 ? "Экономия на процентах" : "Дополнительные проценты"}</span>
                  <b>{rubles(Math.abs(data.savings))}</b>
                </div>
                <small>По сравнению с обязательными платежами без доплат и переноса освободившихся денег.</small>
                {!!data.monthsSaved && data.monthsSaved > 0 && <p>Срок короче на {data.monthsSaved} мес.</p>}
              </>
            )}
            {data.gap && <p role="alert">По плану возможна нехватка денег {dateLabel(data.gap)}. Проверьте бюджет перед доплатой.</p>}
            {data.noFlows && <p>На следующие 12 месяцев не указаны доходы и расходы.</p>}
            {data.firstExtra && <>
              <h3>Первая доплата · {dateLabel(data.firstExtra.month)}</h3>
              {data.firstExtra.extraPayments.map(x => (
                <div key={x.key} className="row metric"><span>{x.name}</span><b>{rubles(x.amount)}</b></div>
              ))}
            </>}
            <h3>Когда закроются долги</h3>
            {data.result.closed.map((line,i) => (
              <div className="row metric" key={i}>
                <span>{line.slice(11)}</span><b>{dateLabel(line.slice(0,10))}</b>
              </div>
            ))}
            <small>Расчёт по месячным ставкам. Без новых комиссий и льготных периодов. Нехватку денег проверяем до конца месяца и ещё на 12 месяцев по внесённым планам. Платежи не создаются.</small>
          </>
        )}
      </details>
    </article>
  );
}
