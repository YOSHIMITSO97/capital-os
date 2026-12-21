import { expect, it } from "vitest";
import { budgetHealth } from "./budgetHealth";
import { blank, defaults } from "./journal";
import { plan } from "./plan";

const now = "2026-03-10";
const account = {
  key:"a", name:"Карта", kind:"account" as const, type:"Наличные",
  date:"2026-01-01", opening:100, rate:0, payment:0, term:0, due:"", archived:false,
};
const op = { ...defaults, from:"a", to:"", plan:true, date:now, amount:600 };

it("includes current bills before same-day income despite full coverage", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push({...op,id:"cost",kind:"expense"}, {...op,id:"pay",kind:"income"});
  expect(budgetHealth(plan(j,1,now,true))).toMatchObject({
    coverage:100, firstGap:now, minimum:-500, worstDay:now, outflow:600,
  });
});

it("counts debt service and excludes delayed income without rounding up", () => {
  const j = blank();
  j.items.push(account, {...account,kind:"debt",type:"Кредит",key:"d",
    opening:10000,payment:10000,due:"2026-04-12"});
  j.ops.push({...op,id:"late",kind:"income",date:"2026-03-08"},
    {...op,id:"next",kind:"income",date:"2026-04-01",amount:9999});
  expect(budgetHealth(plan(j,1,now,true))).toMatchObject({
    income:9999, outflow:10000, coverage:99, delayed:true, minimum:99,
  });
});

it("does not claim coverage for empty plans or missing debt dates", () => {
  const j = blank();
  j.items.push(account);
  expect(budgetHealth(plan(j,1,now,true)).coverage).toBeNull();
  j.items.push({...account,kind:"debt",type:"Кредит",key:"d",payment:100});
  expect(budgetHealth(plan(j,1,now,true))).toMatchObject({
    coverage:null, incompleteDebt:true,
  });
});
