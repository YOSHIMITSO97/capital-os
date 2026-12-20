import {it,expect} from "vitest";
import type {Quest} from "./quests";
import {questPace} from "./questPace";
const q:Quest={id:"a",owner:"personal",period:"month",area:"career",kind:"KPI",priority:1,
  kpi:"A",unit:"шт.",baseline:0,target:100,actual:0,direction:"up",milestones:[],dependencies:[],
  startOn:"2026-12-27",measuredOn:"2026-12-27",deadline:"2027-01-06",zone:"Europe/Moscow"};
const d="2027-01-01";
it("compares progress across years and projects the date from two days",()=>{
  const p=questPace([q,{...q,measuredOn:d,actual:25}],d);
  expect(p).toMatchObject({expected:50,deviation:-25,required:15,forecast:"2027-01-16",status:"Отставание"});
});
it("reverses declining KPI sign and keeps the speed positive",()=>{
  const down:Quest={...q,direction:"down",baseline:100,target:0,actual:100};
  expect(questPace([down,{...down,measuredOn:d,actual:40}],d)).toMatchObject({deviation:10,required:8,forecast:"2027-01-05"});
});
it("does not extrapolate same-day edits, stale or phased plans",()=>{
  expect(questPace([q,{...q,actual:2}],d).forecast).toBeNull();
  const g={...q,measuredOn:d,actual:10};
  expect(questPace([q,g],"2027-01-08")).toMatchObject({stale:true,forecast:null,status:"Срок прошёл"});
  expect(questPace([q,{...g,milestones:[30,60]}],d)).toMatchObject({stage:30,forecast:null,expected:null});
});
it("separates no start, expired and same-day deadline",()=>{
  expect(questPace([q],d).notStarted).toBe(true);
  expect(questPace([{...q,deadline:q.startOn!}],q.measuredOn)).toMatchObject({status:"Срок сегодня",speed:null,required:null});
  expect(questPace([q],"2027-01-07").status).toBe("Срок прошёл");
});
