import { PreviewLayout } from "./Home";
import { useState, type ReactNode, type ComponentProps } from "react";
import { Finance } from "./Finance";
import { sample } from "../core/sample";
import { project } from "../core/journal";
import {LayoutDashboard, WalletCards, Target, ChartCandlestick, Menu} from "lucide-react";
import "./daily.css";

export function Example({exit,controls,hidden}:{exit:()=>void;controls:ReactNode;hidden:boolean}){
  const [journal,setJournal]=useState(()=>sample());
  const [route,set]=useState<{page:string;quick?:ComponentProps<typeof Finance>["quick"];id:number}>({page:"Главная",id:0});
  const [error,warn]=useState("");
  const tabs=["Главная","Финансы","Цели","Рынки","Ещё"];
  const navigate:ComponentProps<typeof Finance>["navigate"]=(page,quick)=>{
    warn(""); set(r=>({page,quick,id:r.id+1})); window.scrollTo(0,0);
  };
  return <PreviewLayout><div className="pf example">
    <header className="row"><b>Пример · {route.page}</b><div className="tools">{controls}</div></header>
    <div className="demoBar"><span>Пробные изменения сбросятся при выходе</span><button onClick={exit}>Выйти из примера</button></div>
    {error&&<p role="alert">{error}</p>}
    <fieldset>
      <Finance key={route.id} journal={journal} section={route.page} quick={route.quick} navigate={navigate} hidden={hidden} example
        save={(next,done)=>{
          try{project(next)}catch(e){warn(e instanceof Error?e.message:"Проверьте значения");return}
          warn("");setJournal(next);done();
        }}/>
    </fieldset>
    <nav>{tabs.map((name,i)=>{
      const Icon=[LayoutDashboard,WalletCards,Target,ChartCandlestick,Menu][i];
      return <button key={name} aria-current={route.page===name?"page":undefined} onClick={()=>navigate(name)}><Icon size={20}/>{name}</button>;
    })}</nav>
  </div></PreviewLayout>;
}
