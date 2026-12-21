import type { Quest } from "./quests";
const ms = 86400000;
const day = (s:string) => Date.parse(s+"T00:00:00Z")/ms;

export function questPace(history: readonly Quest[], asOf:string) {
  const g = history.at(-1)!;
  const sign = g.direction === "up" ? 1 : -1;
  const start = day(g.startOn ?? history[0].measuredOn);
  const end = day(g.deadline);
  const now = day(asOf);
  const measured = day(g.measuredOn);
  const age = now-measured;
  const threshold = g.reviewDays ?? (g.period === "day" ? 1 : 7);
  const stale = age >= threshold;
  const remaining = Math.max(0, sign*(g.target-g.actual));
  const days = end-now;
  const required = days > 0 && remaining ? remaining/days : null;
  const stage = g.milestones.find(x=>sign*(x-g.actual)>0);
  const phased = g.milestones.length>0;
  const duration = end-start;
  const valid = duration>0 && measured>=start && measured<=now;
  const expected = valid && !phased
    ? g.baseline + (g.target-g.baseline)*Math.min(1,Math.max(0,(measured-start)/duration))
    : null;
  const deviation = expected===null ? null : sign*(g.actual-expected);
  // Only observations from the current plan in chronological order.
  let first = g;
  for(let i=history.length-2;i>=0;i--){
    const old = history[i];
    if(old.target!==g.target || old.unit!==g.unit || old.baseline!==g.baseline ||
       old.measuredOn>first.measuredOn || day(old.measuredOn)<start ||
       old.deadline!==g.deadline || old.startOn!==g.startOn || old.kpi!==g.kpi) break;
    if(old.measuredOn<first.measuredOn) first=old;
  }
  const span = measured-day(first.measuredOn);
  const speed = valid && span>0 ? sign*(g.actual-first.actual)/span : null;
  const eta = speed!==null && speed>0 && !stale && !phased && remaining
    ? measured+Math.ceil(remaining/speed) : null;
  const forecast = eta!==null && eta>=now && eta<=day("9999-12-31") ?
    new Date(eta*ms).toISOString().slice(0,10) : null;
  const notStarted = g.actual===g.baseline && !history.some(v=>v.actual!==g.baseline && v.unit===g.unit);
  const status = !remaining ? "Показатель достигнут" : days<0 ? "Срок прошёл" :
    days===0 ? "Срок сегодня" : stale ? "Обновите факт" : notStarted ? "Нет старта" :
    phased ? "По этапам" : !valid ? "Недостаточно данных" :
    deviation!==null && deviation<0 ? "Отставание" :
    forecast && forecast>g.deadline ? "Риск опоздания" : "По плану";
  return {status,remaining,days,required,stale,age,expected,deviation,forecast,speed,stage,phased,notStarted};
}
