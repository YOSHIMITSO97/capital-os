import { useMemo, useState } from "react";
import { debtFree } from "../core/debtFree";
import { type Journal } from "../core/journal";
import { parseMoney, rubles } from "../core/ledger";
import { dateLabel } from "../core/time";

export function DebtFree({j, asOf}: {j: Journal; asOf: string}) {
  const [open, setOpen] = useState(false);
  const [order, reorder] = useState<string[]>();
  const [raw, setRaw] = useState("");
  const data = useMemo(() => {
    if (!open) return null;
    try {
      return debtFree(j, asOf, parseMoney(raw.trim() || "0"), order);
    } catch {
      return {state: "invalid"} as const;
    }
  }, [open, raw, j, asOf, order]);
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
        {data && "ids" in data && data.ids && data.ids.length>1 && <div>
          <label><input type="checkbox" checked={!!order} onChange={e=>reorder(e.target.checked ? data.ids : undefined)}/> Моя очередь погашения</label>
          {order && <>
            <small>Порядок доплат после обязательных платежей. Действует только в этом расчёте.</small>
            {order.map((id,i)=><div className="row metric" key={id}>
              <span>{i+1}. {j.items.find(x=>x.key===id)?.name}</span>
              {i>0 && <button className="link" onClick={()=>{const next=[...order]; next.splice(i,1);next.splice(i-1,0,id);reorder(next);}}>Выше</button>}
            </div>)}
          </>}
        </div>}
        {data?.state === "invalid" && <p role="alert">Проверьте суммы и формат доплаты. Укажите рубли с точностью до копейки.</p>}
        {data?.state === "manual" && <p>В будущих месяцах есть ручные планы погашения. Они могут пересекаться с графиком, поэтому срок закрытия не рассчитывается.</p>}
        {data?.state === "missing" && <p>Для расчёта укажите даты и обязательные платежи по активным долгам.</p>}
        {data?.state === "clear" && <p>После выполнения плана текущего месяца долгов не останется.{data.gap && " По бюджету возможна нехватка денег " + dateLabel(data.gap) + "."}</p>}
        {data?.state === "unfinished" && <p>Долг остаётся через 600 месяцев. Проверьте ставки и размер взноса.</p>}
        {data?.state === "ready" && (
          <>
            <div className="row metric">
              <span>Прогноз погашения</span><b>{dateLabel(data.result.lastDate)}</b>
            </div>
            {data.result.schedule.some(row => row.estimatedCards.length) && <p role="alert">После срока выписки взносы по карте являются оценкой. Сверьте график с банком.</p>}
            <p>Проценты за срок · {rubles(data.result.cost)}</p>
            {data.method==="custom" ? <p>Ваша очередь доплат</p> : <p>{data.method === "rate" ? "Сначала высокая ставка" : "Сначала малый остаток"} · минимум процентов среди завершённых вариантов при одинаковом бюджете.</p>}
            {data.alternatives.map(a=><small key={a.method} style={{display:"block"}}>{a.method==="rate"?"По ставке":"По остатку"} · {rubles(a.cost)} процентов · до {dateLabel(a.end)}</small>)}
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
