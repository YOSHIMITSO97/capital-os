import {useState} from "react";
import {RubleField} from "../ui/MoneyInput";
import {parseMoney} from "../core/ledger";

// Capture candidates use major units, while the money editor owns the exact
// decimal draft. A trailing comma, empty or ambiguous edit must never retain
// the previous amount as a postable value.
export function CaptureAmount({initial,change,negative=false}:{initial?:number;change:(n?:number)=>void;negative?:boolean}) {
  const [value,set]=useState(String(initial??""));
  return <RubleField value={value} allowNegative={negative} onValue={(raw,valid)=>{
    set(raw);
    if(!valid||!raw)return change(undefined);
    try{
      const signed=negative&&raw.startsWith("-");
      const cents=parseMoney(signed?raw.slice(1):raw);
      const n=(signed?-cents:cents)/100;
      if(parseMoney(String(Math.abs(n)))!==cents)throw Error();
      change(n);
    }catch{change(undefined)}
  }}/>;
}
export const moneyKeys=new Set([
  "before","fullCostAmount","advanceAmount","net","cashLimit","payment","interest","limit",
  "availableCredit","available","ownFunds","blocked","payoff","minPayment","initialPrincipal",
  "settlementAmount","usedLimit","graceAmount","fee","price","averageCost","nominal",
  "accruedInterest","coupon","amortization","result","bookValue"
]);
