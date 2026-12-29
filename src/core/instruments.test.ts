import {it,expect} from "vitest";
import {catalog,units,markedValue,formatUnits,proportional} from "./instruments";
import {sample} from "./sample";
import {project,defaults} from "./journal";
it("preserves fractional coins and rounds once at the position level",()=>{
  expect(new Set(catalog.map(a=>a.id)).size).toBe(catalog.length);
  const n=units("coin:bitcoin","0,00000001");
  expect(formatUnits(n)).toBe("0,00000001");
  expect(markedValue(n,150000000)).toBe(2);
  expect(()=>units("moex:SBER","1.5")).toThrow();
  expect(()=>units("coin:bitcoin","-1")).toThrow();
});
it("selling part of a holding retains the remaining basis and units",()=>{
  const j=sample("2026-12-21");
  const bookValue=proportional(12000000,50n,150n);
  j.ops.push({...defaults,id:"sale",kind:"sell",from:"card",to:"bond",quantity:"50",amount:4300000,bookValue,date:"2026-12-21"});
  expect(project(j).items.get("bond")).toMatchObject({quantity:"100",balance:8000000});
  expect(project(j,"2026-12","2026-12-20").items.get("bond")?.quantity).toBe("150");
  j.ops.at(-1)!.quantity="151";
  expect(()=>project(j)).toThrow();
});
it("prevents duplicate identifiers, leaves manual assets unchanged",()=>{
  const j=sample("2026-12-21");
  expect(project(j).items.get("fund")?.instrument).toBeUndefined();
  j.items.push({...j.items.find(x=>x.key==="bond")!,key:"other"});
  expect(()=>project(j)).toThrow();
});
it("manual foreign balances use their entered RUB rate and fractional currency units",()=>{
  expect(markedValue(units("fx:USD","10,05"),9800)).toBe(98490);
  expect(()=>units("fx:USD","1,002")).toThrow();
  expect(()=>units("moex:SBMX","1,5")).toThrow();
});
