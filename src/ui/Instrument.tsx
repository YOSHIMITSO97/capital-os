import {useState} from "react";
import {ArrowLeft,Search,ChevronRight,ChartNoAxesCombined,Coins,Gamepad2,Landmark} from "lucide-react";
import {catalog,categories,formatUnits,instruments,markedValue,proportional,units,type Instrument} from "../core/instruments";
import {project,defaults,type Journal} from "../core/journal";
import {rubles,parseMoney} from "../core/ledger";
import {today,dateLabel} from "../core/time";

export type Save=(next:Journal,done:()=>void)=>void;
export function Badge({item}:{item?:Instrument}){
  const Icon=item?.group==="crypto"?Coins:item?.group==="cs2"?Gamepad2:item?.group==="bond"?Landmark:ChartNoAxesCombined;
  return <span aria-hidden className={"assetIcon "+(item?.group??"")}><Icon size={21}/></span>;
}

export function MarketDesk({journal,save,initial,close}:{journal:Journal;save:Save;initial:string;close:()=>void}){
  const [id,pick]=useState(initial);
  const [group,select]=useState("");
  const [query,search]=useState("");
  const item=instruments.get(id);
  const found=catalog.filter(i=>(!group||i.group===group)&&query.trim().toLowerCase().split(/\s+/).every(t=>
    (i.symbol+" "+i.name+" "+i.external+" "+categories[i.group]).toLowerCase().includes(t)));
  return <section className="invest desk">
    <button className="link" onClick={()=>item&&!initial?pick(""):close()}><ArrowLeft size={17}/> {item&&!initial?"К каталогу":"К портфелю"}</button>
    {item?<Card item={item} journal={journal} save={save} close={close}/>:<>
      <h2>Каталог активов</h2>
      <label className="assetSearch"><Search size={19}/><input aria-label="Найти актив" type="search" placeholder="Название, тикер или скин" value={query} onChange={e=>search(e.target.value)}/></label>
      <div className="chips">{Object.entries({"":"Все",...categories}).map(([k,t])=><button key={k} aria-pressed={group===k} onClick={()=>select(k)}>{t}</button>)}</div>
      <article><small>Локальный каталог · {found.length}</small>
        {!found.length&&<p>Нет совпадений. Измените запрос или выберите «Все».</p>}
        {found.map(i=><button className="assetPick" key={i.id} onClick={()=>pick(i.id)}>
          <Badge item={i}/><span><b>{i.name}</b><small>{i.group==="cs2"?"CS2":i.symbol} · {journal.items.some(p=>p.instrument===i.id)?"В портфеле":categories[i.group]}</small></span><ChevronRight size={17}/>
        </button>)}
      </article>
    </>}
  </section>;
}
function Card({item,journal,save,close}:{item:Instrument;journal:Journal;save:Save;close:()=>void}){
  const day=today(),state=project(journal,day.slice(0,7),day);
  const pos=state.list.find(p=>p.instrument===item.id);
  const accounts=state.list.filter(a=>a.kind==="account"&&!a.archived);
  const [mode,set]=useState(pos?"value":"opening");
  const [qty,change]=useState("1");
  const [price,quote]=useState("");
  const [error,warn]=useState("");
  const trade=mode==="buy"||mode==="sell";
  const all=units(item.id,pos?.quantity??"0");
  function calc(){
    const n=mode==="value"?all:units(item.id,qty);
    if(!n)throw Error("Укажите количество больше нуля");
    const amount=markedValue(n,parseMoney(price));
    if(!amount&&mode!=="value")throw Error("Сумма должна быть не меньше копейки");
    const book=mode==="sell"?proportional(pos!.balance,n,all):0;
    return {amount,book,n};
  }
  let preview;
  try{preview=calc()}catch{/* show validation on submit */}
  const actions=pos?[["value","Оценка"],["buy","Покупка"],["sell","Продажа"]]:[["opening","Уже есть"],["buy","Покупка"]];
  return <>
    <article>
      <div className="assetTitle"><Badge item={item}/><div><small>{categories[item.group]} · {item.symbol}</small><h2>{item.name}</h2></div></div>
      {pos&&<p>{pos.quantity} шт. · {rubles(pos.balance)} · {dateLabel(day)}</p>}
      <small>Ручная оценка в ₽</small>
    </article>
    {pos?.archived?<p>Актив в архиве. Сначала верните его через «Мои активы».</p>:<article>
      <div className="chips">{actions.map(([key,title])=><button key={key} aria-pressed={mode===key} onClick={()=>{set(key);warn("");quote("")}}>{title}</button>)}</div>
      {trade&&!accounts.length?<p>Для записи сделки добавьте счёт в разделе «Финансы».</p>:
      <form onSubmit={e=>{
        e.preventDefault();
        try{
          const {amount,n,book}=calc();
          const next=structuredClone(journal);
          const key=pos?.key??crypto.randomUUID();
          if(!pos){
            if(journal.items.some(x=>x.kind==="asset"&&x.name.toLowerCase()===item.name.toLowerCase()))throw Error("Такой актив уже есть. Проверьте раздел «Мои активы».");
            next.items.push({key,kind:"asset",type:"Инвестиции",instrument:item.id,quantity:trade?"0":formatUnits(n),name:item.name,opening:trade?0:amount,date:day,archived:false,rate:0,due:"",payment:0,term:0});
          }
          if(mode!=="opening")next.ops.push({...defaults,id:crypto.randomUUID(),date:day,amount,
            category:categories[item.group],kind:mode==="sell"?"sell":mode==="buy"?"buy":"value",
            from:trade?String(new FormData(e.currentTarget).get("account")):key,to:trade?key:"",
            ...(trade?{quantity:formatUnits(n)}:{}),...(mode==="sell"?{bookValue:book}:{})});
          project(next);save(next,close);
        }catch(e){warn(e instanceof Error?e.message:"Проверьте данные")}
      }}>
        {trade&&<label>Счёт<select name="account">{accounts.map(a=><option key={a.key} value={a.key}>{a.name} · {rubles(a.balance)}</option>)}</select></label>}
        {mode!=="value"&&<label>Количество<input required inputMode="decimal" value={qty} onChange={e=>{change(e.target.value);warn("")}}/></label>}
        <label>Цена за единицу, ₽<input required inputMode="decimal" placeholder="0,00" value={price} onChange={e=>{quote(e.target.value);warn("")}}/></label>
        {item.group==="bond"&&<small>Полная цена с НКД в рублях за облигацию.</small>}
        {preview&&<p>Итого · <b>{rubles(preview.amount)}</b></p>}
        <small>{mode==="opening"?"Начальный остаток без списания со счёта":mode==="value"?"Обновится оценка всей позиции":"Только запись в журнале. Заявка не отправляется."}</small>
        {error&&<p role="alert">{error}</p>}
        <button className="primary">{pos?"Записать в журнал":"Добавить в портфель"}</button>
      </form>}
    </article>}
  </>;
}
