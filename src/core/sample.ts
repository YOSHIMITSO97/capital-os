import {blank, defaults, project, type Operation, type Position} from "./journal";
import {today,monthAt} from "./time";

export function sample(day=today()){
  const j=blank(), m=day.slice(0,7), date=monthAt(m,-11)+"-01";
  const after=(n:number)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
  function item(key:string,name:string,kind:Position["kind"],type:string,rubles:number,extra:Partial<Position>={}){
    j.items.push({key,name,kind,type,opening:rubles*100,date,archived:false,rate:0,due:"",payment:0,term:0,...extra});
  }
  item("card","Основная карта","account","Дебетовая карта",75000);
  item("safe","Резерв","account","Накопительный счёт",200000,{available:0});
  item("fund","Индексный фонд","asset","Инвестиции",160000);
  item("bond","ОФЗ 26238","asset","Инвестиции",120000,{instrument:"moex:SU26238RMFS4",quantity:"150"});
  item("loan","Кредит на ремонт","debt","Кредит",1955000,{rate:1200,payment:7500000,due:after(4)});
  function add(kind:Operation["kind"],date:string,rubles:number,category:string,extra:Partial<Operation>={}){
    j.ops.push({...defaults,id:"sample-"+j.ops.length,from:"card",to:"",date,kind,amount:rubles*100,category,...extra});
  }
  const categories=["Продукты","Транспорт","Кафе","Дом","Здоровье","Спорт"];
  for(let i=0;i<11;i++){
    const month=monthAt(m,i-11);
    add("income",month+"-01",165000,"Зарплата");
    add("income",month+"-08",35000,"Подработка");
    add("expense",month+"-03",30000,"Жильё");
    for(let n=0;n<42;n++){
      const d=String(1+Math.floor(n*27/42)).padStart(2,"0");
      add("expense",month+"-"+d,400+(n*137+i*73)%1100,categories[(n+i)%6]);
    }
    add("payment",month+"-15",55000,"Кредит",{to:"loan",interest:2000000});
    add("buy",month+"-20",5000,"Инвестиции",{to:"fund"});
    add("value",month+"-27",165000+i*6000+(i%3)*4000,"Оценка",{from:"fund"});
  }
  add("expense",day,850,"Продукты");
  add("value",day,230000,"Оценка",{from:"fund"});
  add("expense",after(1),4500,"Продукты",{plan:true,regular:true});
  add("expense",after(3),30000,"Жильё",{plan:true,regular:true});
  add("income",after(8),165000,"Зарплата",{plan:true,regular:true});
  add("income",after(15),35000,"Подработка",{plan:true,regular:true});
  add("expense",after(16),35500,"Повседневные расходы",{plan:true,regular:true});
  add("expense",monthAt(m,2)+"-10",900000,"Ремонт",{plan:true});
  ["Подушка безопасности","Отпуск","Обучение","Автомобиль","Первый взнос"].forEach((name,i)=>{
    j.goals.push({name,id:"goal-"+i,linked:i?"":"safe",saved:0,target:[450000,150000,85000,1800000,3500000][i]*100,due:monthAt(m,[12,8,5,36,60][i])+"-20"});
  });
  project(j);
  return j;
}
