import {createContext,useContext,useState,type ReactNode} from "react";
import {ChevronUp,ChevronDown,Pin,PinOff,SlidersHorizontal,ArrowUpRight} from "lucide-react";
import {rubles} from "../core/ledger";
import {dateLabel} from "../core/time";
import "./home.css";

const titles={
  capital:"Капитал и график",actions:"Быстрые действия",setup:"Добавление счёта",
  daily:"До зарплаты",payments:"Ближайшие платежи",portfolio:"Инвестиции",goals:"Мои цели",debt:"Долги",
  calendar:"Календарь",quests:"Квесты",month:"Итоги месяца",analysis:"Аналитика",forecast:"Прогноз"
};
type Key=keyof typeof titles;
const keys=Object.keys(titles) as Key[];
type Layout={order:Key[];off:Key[];pin:string};
const initial:Layout={order:keys,off:[],pin:""};
const storage="capital.home.v1";
function read():Layout{
  try{
    const x=JSON.parse(localStorage.getItem(storage)??"null");
    if(!Array.isArray(x?.order)||!Array.isArray(x?.off))return initial;
    const order=Array.from(new Set<Key>(x.order.filter((k:Key)=>keys.includes(k))));
    return {order:[...order,...keys.filter(k=>!order.includes(k))],off:keys.filter(k=>x.off.includes(k)),pin:typeof x.pin==="string"?x.pin:""};
  }catch{return initial}
}
const Preview=createContext<{layout:Layout;update:(x:Layout)=>void}|null>(null);
export function PreviewLayout({children}:{children:ReactNode}){
  const [layout,update]=useState(initial);
  return <Preview.Provider value={{layout,update}}>{children}</Preview.Provider>
}
type GoalRow={id:string;name:string;target:number;due:string;saved:number;pace:number;status:string};
export function Home({blocks,goals,edit,open}:{
  blocks:Record<Exclude<Key,"goals">,ReactNode>;goals:GoalRow[];
  edit:(id:string)=>void;open:()=>void;
}){
  const demo=useContext(Preview);
  const [local,write]=useState(()=>demo?initial:read());
  const layout=demo?.layout??local;
  const [failed,fail]=useState(false);
  const [tuning,tune]=useState(false);
  function apply(next:Layout){
    if(demo){demo.update(next);return}
    write(next);
    try{localStorage.setItem(storage,JSON.stringify(next));fail(false)}catch{fail(true)}
  }
  function move(k:Key,delta:number){
    const order=layout.order.slice(),i=order.indexOf(k);
    order.splice(i,1);order.splice(i+delta,0,k);apply({...layout,order});
  }
  const sorted=[...goals].sort((a,b)=>Number(b.id===layout.pin)-Number(a.id===layout.pin)||
    Number(a.saved>=a.target)-Number(b.saved>=b.target)||a.due.localeCompare(b.due)||a.name.localeCompare(b.name,"ru"));
  const pinned=sorted.some(g=>g.id===layout.pin);
  const list=<article className="goalShelf">
    <div className="homeHeading"><h2>Мои цели · {sorted.length}</h2><button onClick={open} aria-label="Открыть все цели"><ArrowUpRight size={20}/></button></div>
    {!sorted.length?<button className="link" onClick={open}>Создать первую цель</button>:<>
      <small>{pinned?"Закреплённая сверху · остальные по сроку":"По сроку · выполненные внизу"}</small>
      {sorted.map(g=>{
        const top=g.id===layout.pin,done=g.saved>=g.target;
        const percent=Math.min(100,100*g.saved/g.target);
        return <div key={g.id} className="goalLine" data-pin={top}>
          <div className="homeHeading">
            <button className="goalName" onClick={()=>edit(g.id)}>{g.name}</button>
            <button aria-pressed={top} aria-label={(top?"Открепить ":"Закрепить ")+g.name} onClick={()=>apply({...layout,pin:top?"":g.id})}>{top?<PinOff size={17}/>:<Pin size={17}/>}</button>
          </div>
          <div className="goalData"><span>{rubles(g.saved)} из {rubles(g.target)}</span><b>{Math.floor(percent)}%</b></div>
          <div className="goalRail"><span style={{width:percent+"%"}}/></div>
          <div className="goalData"><small>{top?"Закреплена · ":""}{done?"Достигнута":(g.status==="Срок прошёл"?"Срок прошёл · ":"До ")+dateLabel(g.due)}</small>
          {sorted.length===1?<button className="link" onClick={()=>edit(g.id)}>Изменить</button>:g.pace>0&&<small>{rubles(g.pace)}/мес.</small>}</div>
        </div>
      })}
    </>}
  </article>;
  const content={...blocks,goals:list};
  const shown=layout.order.filter(k=>!layout.off.includes(k)&&content[k]);
  return <div className="homeView">
    <div className="homeTools"><button aria-expanded={tuning} onClick={()=>tune(!tuning)}><SlidersHorizontal size={16}/>{tuning?"Готово":"Настроить главную"}</button></div>
    {failed&&<p role="status">Браузер не сохранил настройки.</p>}
    {tuning&&<article className="homePrefs">
      <h2>Блоки главной</h2>
      {layout.order.map((k,i)=><div className="prefLine" key={k}>
        <label><input type="checkbox" checked={!layout.off.includes(k)} onChange={e=>apply({...layout,off:e.target.checked?layout.off.filter(v=>v!==k):[...layout.off,k]})}/>{titles[k]}</label>
        <button aria-label={"Выше · "+titles[k]} disabled={!i} onClick={()=>move(k,-1)}><ChevronUp size={18}/></button>
        <button aria-label={"Ниже · "+titles[k]} disabled={i===keys.length-1} onClick={()=>move(k,1)}><ChevronDown size={18}/></button>
      </div>)}
      <button className="link" onClick={()=>apply(initial)}>Вернуть стандартный вид</button>
      <button className="primary" onClick={()=>{tune(false);window.scrollTo(0,0)}}>Завершить настройку</button>
    </article>}
    {!tuning&&!shown.length&&<p>Выберите блоки в настройках главной.</p>}
    {shown.map(k=><div className="homeBlock" data-block={k} key={k}>{content[k]}</div>)}
  </div>
}
