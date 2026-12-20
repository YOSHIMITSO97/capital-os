import { test, expect } from "vitest";
import type { Quest } from "./quests";
import { award, ranges, stats } from "./questRewards";

const day = "2028-02-29";
const q: Quest = {
  owner:"personal", id:"a", period:"day", kind:"KPI", area:"career", kpi:"A",
  unit:"шт.", direction:"up", baseline:0, target:1, actual:1, measuredOn:day,
  deadline:day, zone:"Europe/Moscow", milestones:[], priority:1, dependencies:[],
};

test("award is unique by owner and instance across retries, reopening and rescheduling", () => {
  const first = award([], [q,q], day);
  expect(first).toEqual([{id:"a",owner:"personal",xp:100,day,version:1}]);
  const reopened = award(first, [], day);
  const replay = {...q, deadline:"2028-03-10", rewardXP:200};
  expect(award(reopened,[replay],"2028-03-01")).toEqual(first);
  expect(award(first,[{...q,id:"b"}],day)).toHaveLength(2);
  expect(first).toHaveLength(1);
});

test("rejects foreign, duplicate, corrupt or incompatible rewards", () => {
  const [r] = award([], [q], day);
  expect(() => award([r],[{...q,owner:"other"}],day)).toThrow();
  expect(() => award([r,r],[],day)).toThrow();
  for (const patch of [{xp:31},{xp:12.5},{owner:"other"},{version:2},{day:"2027-02-29"}])
    expect(() => stats([{...r,...patch}],day)).toThrow();
});

test("each tier uses its inclusive bounds", () => {
  for (const tier of Object.keys(ranges) as (keyof typeof ranges)[]) {
    const [lo, hi] = ranges[tier];
    const give = (rewardXP:number) => award([], [{...q,rewardTier:tier,rewardXP}],day);
    expect(give(lo)[0].xp).toBe(lo);
    expect(give(hi)[0].xp).toBe(hi);
    expect(() => give(lo-1)).toThrow();
    expect(() => give(hi+1)).toThrow();
  }
});

test("level changes exactly at 1000 XP", () => {
  for (const xp of [999,1000]) {
    const rewards = award([], [500,xp-500].map((rewardXP,i) =>
      ({...q,id:String(i),rewardTier:"Main" as const,rewardXP})),day);
    expect(stats(rewards,day).level).toBe(xp===999 ? 1 : 2);
  }
});

test("streak counts unique calendar days, survives midnight and retains achievements", () => {
  const [r] = award([], [q], day);
  const rewards = ["2028-02-28",day,day,"2028-03-01"].map((d,i)=>({...r,id:String(i),day:d}));
  expect(stats(rewards,"2028-03-01").streak).toBe(3);
  expect(stats(rewards,"2028-03-02").streak).toBe(3);
  expect(stats(rewards,"2028-03-03").streak).toBe(0);
  expect(stats(rewards,"2028-03-03").achievements).toContain("Три дня подряд");
});
