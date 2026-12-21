import {it,expect} from "vitest";
import {blank,defaults} from "./journal";
import {portfolio} from "./portfolio";

const now="2026-12-21";
function fixture(){
  const j=blank();
  const item={date:"2026-11-01",opening:10000,rate:0,due:"",payment:0,term:0,archived:false};
  j.items.push({...item,kind:"account",type:"Наличные",name:"Карта",key:"a"},
    {...item,kind:"asset",type:"Инвестиции",name:"Фонд",key:"b"},
    {...item,kind:"asset",type:"Недвижимость",name:"Дом",key:"c"});
  return j;
}
const trade={...defaults,kind:"buy" as const,from:"a",to:"b",amount:2000,date:"2026-12-02",id:"buy"};
const mark={...defaults,kind:"value" as const,from:"b",to:"",amount:15000,date:"2026-12-03",id:"mark"};
it("isolates price changes and the spread on a partial sale",()=>{
  const j=fixture();
  j.ops.push(trade,mark,{...trade,kind:"sell",bookValue:5000,amount:5500,date:"2026-12-04",id:"sell"});
  const p=portfolio(j,"2026-12",now);
  expect(p).toMatchObject({basis:12000,value:10000,result:3500,change:3500,start:10000,bought:2000,sold:5500});
  expect(p.rows.map(r=>r.share)).toEqual([1]);
  expect(portfolio(j,"2026-11",now)).toMatchObject({change:0,added:10000,value:10000});
});
it("retains closed positions, excludes cancellations and later dates",()=>{
  const j=fixture();
  j.ops.push({...trade,void:true},{...trade,id:"sale",kind:"sell",bookValue:10000,amount:9900},{...mark,date:"2026-12-24"});
  expect(portfolio(j,"2026-12",now)).toMatchObject({value:0,result:-100,rows:[{share:0}]});
});
it("has no implied return on an empty basis and rejects future months",()=>{
  const j=fixture(); j.items[1].opening=0;
  expect(portfolio(j,"2026-12",now)).toMatchObject({basis:0,result:0});
  expect(()=>portfolio(j,"2027-01",now)).toThrow();
});
it("separates the month from the cumulative result",()=>{
  const j=fixture(); j.ops.push({...mark,date:"2026-11-30"},trade);
  expect(portfolio(j,"2026-12",now)).toMatchObject({start:15000,change:0,result:5000,value:17000});
});
