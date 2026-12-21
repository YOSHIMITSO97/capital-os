import {it, expect} from "vitest";
import {questBoard} from "./questBoard";
import {reviseQuest, type Quest} from "./quests";
const now = new Date("2027-05-01T10:00:00Z");
const goal: Quest = {id:"a",owner:"personal",period:"month",kind:"KPI",area:"career",kpi:"A",unit:"шт.",direction:"up",baseline:0,target:2,actual:1,measuredOn:"2027-04-01",deadline:"2027-04-30",zone:"Europe/Moscow",milestones:[],priority:2,dependencies:[]};
it("opens a legacy journal and keeps the original revision after progress",()=>{
  expect(questBoard(undefined,now).rows).toEqual([]);
  const first = reviseQuest("personal",[],{command:"1",base:0,goal},now);
  const two = reviseQuest("personal",first,{command:"2",base:0,goal:{...goal,id:"b",priority:1,dependencies:["a"]}},now);
  expect(questBoard(two,now).rows[0]).toMatchObject({id:"b",blockedBy:["a"],overdue:true});
  const done = reviseQuest("personal",two,{command:"3",base:1,goal:{...goal,actual:2}},now);
  const board = questBoard(JSON.parse(JSON.stringify(done)),now);
  expect(board.rows[0].blockedBy).toEqual([]);
  expect(board.versions.get("a")?.map(v=>v.actual)).toEqual([1,2]);
  expect(()=>questBoard([...done,...first],now)).toThrow();
});
