import {Hint} from "./Details";
import { useMemo, useState } from "react";
import { payday } from "../core/payday";
import type { Journal } from "../core/journal";
import { rubles } from "../core/ledger";
import { dateLabel } from "../core/time";

export function Daily({j,day,paymentsOnly=false}:{j:Journal;day:string;paymentsOnly?:boolean}){
  const [date,set]=useState("");
  const p=useMemo(()=>{try{return payday(j,day,date)}catch{return null}},[j,day,date]);
  if(!p) return paymentsOnly?null:<p role="alert">Проверьте суммы в плане платежей.</p>;
  if(paymentsOnly) return p.payments.length?<article className="payList">{!!p.payments.length && <>{p.payments.map((r,i)=><div className="row metric" key={i}><span>{r.name}<br/><small>{dateLabel(r.date)}{r.date<day?" · проверьте оплату":""}</small></span><b>{rubles(r.amount)}</b></div>)}</>}</article>:null;
  return <article className="dayBudget">
    <small className="payUntil">До зарплаты{p.until && " · "+dateLabel(p.until)}</small>
    {p.daily!==null && <>
      {p.left<0?<p role="alert">Не хватает {rubles(-p.left)}</p>:<div className="dailyPair"><div><small>После платежей</small><b>{rubles(p.left)}</b></div><div><small>В день по плану</small><b>{rubles(p.daily)}</b></div></div>}
      {!p.reserved && <small>До этой даты платежи не запланированы.</small>}
    </>}
    {date && (date<=day || date>p.end) && <p role="alert">Выберите дату после сегодняшней до {dateLabel(p.end)} включительно.</p>}
    {p.uncertain && <p role="alert">Уточните график долгов для расчёта.</p>}
    <details key={p.until?"set":"empty"}>
      <summary>{p.until?"Изменить дату":"Выбрать дату зарплаты"}</summary>
      <label>Дата для расчёта<input type="date" min={new Date(Date.parse(day)+86400000).toISOString().slice(0,10)} max={p.end} value={date||p.until} onChange={e=>set(e.target.value)}/></label>
      {date&&<button className="link" onClick={()=>set("")}>Вернуть дату из плана</button>}
      {p.until && <p>Доступно {rubles(p.available)} · платежи {rubles(p.reserved)}</p>}
    </details>
    <Hint label="Как рассчитан бюджет"><small>Учитываем доступные деньги и внесённые расходы и долги по день выплаты включительно. Остаток делим на дни до выплаты, начиная с сегодняшнего. Будущие доходы не прибавляем. Дату берём из планов «Зарплата» или «Аванс». Ручная дата действует до ухода с экрана.</small></Hint>
  </article>
}
