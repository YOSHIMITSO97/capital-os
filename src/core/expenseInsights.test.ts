import { it, expect } from "vitest";
import { blank, defaults, type Operation } from "./journal";
import { expenseInsights } from "./expenseInsights";

function sample() {
  const j = blank();
  j.items.push({key:"a", name:"Карта", date:"2023-01-01", opening:100000,
    kind:"account", type:"Дебетовая карта", archived:false, due:"", rate:0, term:0, payment:0});
  function add(date: string, amount: number, patch: Partial<Operation> = {}) {
    j.ops.push({...defaults, date, kind:"expense", from:"a", to:"", amount,
      id: "op-" + j.ops.length, ...patch});
  }
  return { j, add };
}

it("matches the day cutoff and keeps prior-only categories", () => {
  const { j, add } = sample();
  add("2023-12-10", 1200, {category:"Транспорт"});
  add("2023-12-11", 3000);
  add("2024-01-10", 800);
  add("2024-01-11", 1500);
  const r = expenseInsights(j, "2024-01", "2024-01-10");
  expect(r.priorThrough).toBe("2023-12-10");
  expect(r.rows.map(x => x.delta)).toEqual([800,-1200]);
  expect(r.total).toBe(800);
});

it("keeps net credits, ignores planned and void entries, caps at leap day", () => {
  const { j, add } = sample();
  add("2024-03-01", 100);
  add("2024-03-01", 300, {kind:"refund"});
  add("2024-03-01", 100, {void:true});
  add("2024-03-01", 100, {plan:true});
  const r = expenseInsights(j, "2024-03", "2024-03-30");
  expect(r.priorThrough).toBe("2024-02-29");
  expect(r.rows[0]).toMatchObject({amount:-200,delta:null});
  expect(r.peak).toBe(200);
});

it("compares whole months after close and preserves exact cancellation", () => {
  const { j, add } = sample();
  add("2024-01-31", 300);
  add("2024-02-29", 100);
  add("2024-02-29", 100, {kind:"refund"});
  const r = expenseInsights(j, "2024-02", "2024-03-10");
  expect(r.rows[0].delta).toBe(-300);
  expect(r.peak).toBe(0);
});
