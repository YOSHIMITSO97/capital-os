import { questPace } from "../core/questPace";
import { questBoard } from "../core/questBoard";
import type { Quest, Revision } from "../core/quests";
import { dateLabel } from "../core/time";

const num = (n:number) => n!==0 && Math.abs(n)<0.01 ? "< 0,01" :
  Math.abs(n).toLocaleString("ru-RU",{maximumFractionDigits:2});

export function QuestPace({past, day}:{past: Quest[];day:string}) {
  const g = past.at(-1)!;
  const p = questPace(past,day);
  return <div className="questPace">
    <b>{p.status}</b>
    <p>Замер {dateLabel(g.measuredOn)} · осталось {num(p.remaining)} {g.unit}</p>
    {p.stale && <p>Данные не обновлялись {p.age} дн. Уточните факт для прогноза.</p>}
    {p.deviation!==null && <p>{p.deviation===0 ? "Точно по плану на дату замера" :
      (p.deviation>0 ? "Опережение" : "Отставание") + " на дату замера · "+num(p.deviation)+" "+g.unit}</p>}
    {p.stage!==undefined && <p>До следующего этапа · {num(p.stage-g.actual)} {g.unit}</p>}
    {p.required!==null && <p>Чтобы успеть, нужно {g.direction==="up"?"прибавлять":"снижать"} в среднем на {num(p.required)} {g.unit} в день.</p>}
    {p.phased ? <small>Этапы без дат. Линейный прогноз не применяется.</small> :
      p.forecast ? <p>При текущем темпе · {dateLabel(p.forecast)}</p> :
      !p.stale && <small>{p.speed===null ? "Для прогноза нужны два замера в разные дни и ненулевой срок." :
      p.speed<=0 ? "Пока нет движения к цели." : "Обновите замер для уточнения прогноза."}</small>}
  </div>;
}

export function QuestFocus({history,day,open}:{history?:readonly Revision[];day:string;open:()=>void}) {
  if(!history?.length) return null;
  let board;
  try { board=questBoard(history); } catch { return null; }
  const active=board.rows.filter(r=>!r.completed && !r.blockedBy.length);
  const next=active.find(r=>r.overdue) ?? active.find(r=>board.byId.get(r.id)!.deadline===day) ?? active[0];
  if(!next) return null;
  const g=board.byId.get(next.id)!;
  const p=questPace(board.versions.get(g.id)!,day);
  return <article className="questFocus" aria-label="Квест в фокусе">
    <div className="row"><small>{p.status}</small><small>До {dateLabel(g.deadline)}</small></div>
    <h2>{g.kpi}</h2>
    <div className="row"><b>{g.actual} из {g.target} {g.unit}</b><span>{Math.floor(next.progress*100)}%</span></div>
    <progress max={1} value={next.progress} aria-label="Прогресс квеста"/>
    <button className="link" onClick={open}>К квестам →</button>
  </article>;
}
