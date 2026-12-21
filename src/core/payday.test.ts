import {it,expect} from "vitest";
import {sample} from "./sample";
import {payday} from "./payday";
import {project} from "./journal";
import {portfolio} from "./portfolio";

for(const date of ["2026-12-21","2027-01-31","2028-02-29"]){
  it("balances sample on "+date,()=>{
    const j=sample(date);
    expect(j.ops.length).toBeGreaterThan(500);
    expect(project(j,date.slice(0,7),date).debt).toBe(135000000);
    expect(portfolio(j,date.slice(0,7),date).value).toBe(35000000);
    const p=payday(j,date);
    expect(p.days).toBe(8);
    expect(p.reserved).toBe(10950000);
    expect(p.daily).toBe(Math.floor((p.available-p.reserved)/8));
    expect(p.payments).toHaveLength(3);
  });
}
it("includes payday debits, ignores new income and prevents negative limits",()=>{
  const day="2026-12-21",j=sample(day);
  j.items[0].available=1000;
  expect(payday(j,day,"2026-12-22")).toMatchObject({reserved:450000,daily:0});
  expect(payday(j,day,day).daily).toBeNull();
  j.items[4].due="";
  expect(payday(j,day).daily).toBeNull();
});
it("never guesses a date from arbitrary income",()=>{
  const j=sample("2026-12-21");
  j.ops=j.ops.filter(o=>o.category!=="Зарплата"||!o.plan);
  expect(payday(j,"2026-12-21").daily).toBeNull();
});
