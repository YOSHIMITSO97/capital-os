import { expect, it } from "vitest";
import { blank, defaults } from "./journal";
import { debtFree } from "./debtFree";

const asOf = "2026-03-16";
function sample() {
  const j = blank();
  const debt = {
    key: "a", kind: "debt" as const, type: "Кредит", name: "А",
    opening: 100000, payment: 10000, rate: 2400, due: "2026-04-10",
    term: 0, date: asOf, archived: false,
  };
  j.items.push(debt, {...debt, key:"b", name:"Б", opening:40000, rate:0});
  return j;
}

it("directs extra to expensive debt and compares to original without journal writes", () => {
  const j = sample();
  const before = structuredClone(j);
  const x = debtFree(j, asOf, 5000);
  if (x.state !== "ready") throw Error(x.state);
  expect(x.firstExtra?.extraPayments).toEqual([{key:"a", name:"А", amount:5000}]);
  expect(x.savings).toBeGreaterThan(0);
  expect(x.result.closed).toHaveLength(2);
  expect(x.result.schedule.at(-1)?.debt).toBe(0);
  expect(j).toEqual(before);
});

it("warns before delayed income even if month closes positive", () => {
  const j = sample();
  j.items.push({...j.items[0], kind:"account", type:"Дебетовая карта", key:"cash",
    opening:0, due:"", payment:0, rate:0});
  j.ops.push({...defaults, kind:"income", from:"cash", to:"", id:"p",
    date:"2026-04-20", plan:true, amount:60000});
  const x = debtFree(j, asOf, 5000);
  if (x.state !== "ready") throw Error(x.state);
  expect(x.gap).toBe("2026-04-10");
});

it("blocks incomplete terms and carries final current payments", () => {
  const j = sample();
  j.items[0].payment = 0;
  expect(debtFree(j, asOf, 0).state).toBe("missing");
  for (const d of j.items) {
    d.payment = d.opening;
    d.due = "2026-03-20";
  }
  expect(debtFree(j, asOf, 0)).toMatchObject({state:"clear",gap:"2026-03-20"});
});

it("custom order changes only extra payments under the same budget",()=>{
  const j=sample();
  const x=debtFree(j,asOf,5000,["b","a"]);
  if(x.state!=="ready") throw Error();
  expect(x.method).toBe("custom");
  expect(x.firstExtra?.extraPayments[0].key).toBe("b");
  expect(x.result.schedule[0].paid).toBe(25000);
  expect(x.result.total).toBe(140000+x.result.cost);
  expect(x.alternatives).toHaveLength(2);
  expect(()=>debtFree(j,asOf,5000,["b","b"])).toThrow();
});
