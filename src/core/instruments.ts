export const categories={stock:"Акции",bond:"Облигации",crypto:"Крипто",cs2:"CS2",fund:"Фонды",fx:"Валюты"};
export type Group=keyof typeof categories;
export type Instrument={id:string;group:Group;symbol:string;name:string;source:"manual"|"MOEX"|"DropsTab"|"PriceEmpire";external:string};
const security=(group:"stock"|"bond"|"fund",symbol:string,name:string):Instrument=>({group,symbol,name,source:"MOEX",external:symbol,id:"moex:"+symbol});
const coin=(symbol:string,name:string,external:string):Instrument=>({group:"crypto",symbol,name,source:"DropsTab",external,id:"coin:"+external});
const skins=["AK-47 | Redline","AWP | Asiimov","AK-47 | Asiimov","M4A1-S | Printstream"].flatMap(symbol=>
  ["Field-Tested","Well-Worn","Battle-Scarred"].map(wear=>{
    const external=symbol+" ("+wear+")";
    return {group:"cs2",symbol,name:external,source:"PriceEmpire",external,id:"cs2:"+external} as Instrument;
  }));
export const catalog:Instrument[]=[
  security("stock","SBER","Сбербанк"),security("stock","GAZP","Газпром"),
  security("stock","LKOH","Лукойл"),security("stock","YDEX","Яндекс"),
  security("stock","SBERP","Сбербанк привилегированные"),security("stock","ROSN","Роснефть"),
  security("bond","SU26238RMFS4","ОФЗ 26238"),security("bond","SU26240RMFS0","ОФЗ 26240"),
  coin("BTC","Bitcoin","bitcoin"),coin("ETH","Ethereum","ethereum"),coin("SOL","Solana","solana"),
  coin("TON","Toncoin","toncoin"),coin("USDT","Tether","tether"),...skins,
  security("fund","SBMX","БПИФ Первая Топ Рос. акций"),
  ...["USD","EUR","CNY"].map((symbol):Instrument=>({group:"fx",symbol,name:symbol+" · валюта",source:"manual",external:symbol,id:"fx:"+symbol}))
];
export const instruments=new Map(catalog.map(i=>[i.id,i]));
export type Quote={instrumentId:string;priceKopecks:number;source:Instrument["source"]|"manual";asOf:string};
export type PriceFeed={source:Instrument["source"];quotes:(externalIds:string[])=>Promise<Quote[]>};
const scale=100000000n;
export function units(id:string,s:string){
  const i=instruments.get(id);
  const a=typeof s==="string"&&/^(\d{1,14})(?:[,.](\d{1,8}))?$/.exec(s.trim());
  if(!a||!i)throw Error("Проверьте количество");
  const n=BigInt(a[1])*scale+BigInt((a[2]??"").padEnd(8,"0"));
  if(i.group==="fx"&&n%1000000n)throw Error("Укажите количество с точностью до сотых");
  if(i.group!=="crypto"&&i.group!=="fx"&&n%scale) throw Error("Количество должно быть целым");
  return n;
}
export function formatUnits(n:bigint){
  if(n<0n)throw Error("Проверьте количество");
  const tail=String(n%scale).padStart(8,"0").replace(/0+$/,"");
  return String(n/scale)+(tail?","+tail:"");
}
export function markedValue(q:bigint,price:number){
  if(q<0n||!Number.isSafeInteger(price)||price<0)throw Error("Проверьте цену");
  const n=Number((q*BigInt(price)+scale/2n)/scale);
  if(!Number.isSafeInteger(n))throw Error("Сумма слишком велика");
  return n;
}
export function proportional(value:number,part:bigint,all:bigint){
  if(!Number.isSafeInteger(value)||value<0)throw Error("Проверьте оценку актива");
  if(part<=0n||part>all)throw Error("Недостаточно единиц для продажи");
  return Number((BigInt(value)*part+all/2n)/all);
}
