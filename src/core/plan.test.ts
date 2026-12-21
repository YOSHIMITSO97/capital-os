import { allocate, compareAllocation, runway } from "./allocation";
import { savingPath, capitalPath } from "./targets";
import { it, expect } from "vitest";
import { blank, defaults, forecast } from "./journal";
import { compareDecisions, plan, scenario, debtImpact } from "./plan";
const account = {
  key: "a",
  kind: "account" as const,
  type: "Наличные",
  name: "Карта",
  opening: 20000,
  date: "2026-01-01",
  rate: 0,
  due: "",
  payment: 0,
  term: 0,
  archived: false,
};
const debt = {
  ...account,
  key: "d",
  kind: "debt" as const,
  type: "Кредит",
  opening: 10000,
  payment: 6000,
  rate: 1200,
};
const now = "2026-12-19";
it("principal reduces cash and debt equally, only new interest reduces wealth", () => {
  const j = blank();
  j.items.push(account, debt);
  const { rows } = plan(j, 3, now);
  expect(rows[0]).toMatchObject({
    m: "2027-01",
    paid: 6000,
    interest: 100,
    debt: 4100,
    wealth: 9900,
    liquid: 14000,
  });
  expect(rows[1]).toMatchObject({
    paid: 4141,
    debt: 0,
    wealth: 9859,
    liquid: 9859,
  });
  expect(rows[2].paid).toBe(0);
});
it("respects delayed first instalment", () => {
  const j = blank();
  j.items.push(account, { ...debt, due: "2027-03-25" });
  expect(plan(j, 3, now).rows.map((r) => r.paid)).toEqual([0, 0, 6000]);
});
it("distinguishes actual, planned, void and recurring amounts across years", () => {
  const j = blank();
  j.items.push(account);
  const op = {
    ...defaults,
    kind: "income" as const,
    from: "a",
    to: "",
    date: "2026-12-01",
    amount: 101,
    regular: true,
  };
  j.ops.push(
    { ...op, id: "1" },
    { ...op, id: "2", plan: true },
    { ...op, id: "3", plan: true, void: true },
    {
      ...op,
      id: "4",
      plan: true,
      kind: "expense",
      date: "2027-02-01",
      regular: false,
      amount: 50,
    },
  );
  const { rows } = plan(j, 3, now);
  expect(rows.map((r) => r.flow)).toEqual([101, 51, 101]);
  expect(rows[0].wealth).toBe(20202);
  const alt = scenario(rows, 1, 10000);
  expect(alt[2].offset).toBe(-29997);
  expect(alt[2].liquid).toBeLessThan(0);
  expect(rows[2].wealth).toBe(20354);
});
it("flags missing payment and rejects overflow", () => {
  let j = blank();
  j.items.push({ ...debt, payment: 0 });
  let p = plan(j, 3, now);
  expect(p.missing).toBe(true);
  expect(() => scenario(p.rows, Number.MAX_SAFE_INTEGER, 0)).toThrow();
});
it("distinguishes redirected payments from interest savings at a common date", () => {
  const j = blank();
  j.items.push(account, debt);
  const p = plan(j, 12, now);
  const accelerated = forecast(p.debts, 0, "rate", p.first, 9000, "term");
  const impact = debtImpact(p, accelerated.schedule);
  expect(accelerated.schedule[0].extraPayments).toEqual([
    { key: "d", name: "Карта", amount: 4100 },
  ]);
  expect(impact.months[0]).toMatchObject({
    freed: -4100,
    gain: 0,
    liquid: 9900,
  });
  expect(impact.months[1]).toMatchObject({ freed: 4141, gain: 41 });
  expect(impact.end).toMatchObject({ freed: 0, gain: 41, wealth: 9900 });
  expect(
    debtImpact(
      p,
      forecast(p.debts, 0, "rate", p.first, 0, "original").schedule,
    ).months.every((m) => !m.gain && !m.freed),
  ).toBe(true);
});
it("orders actual extra transfers by rate or remaining principal and flags a cash gap", () => {
  const j = blank();
  j.items.push(debt, { ...debt, key: "b", rate: 0, opening: 7500 });
  const p = plan(j, 12, now);
  const a = forecast(p.debts, 2000, "rate", p.first),
    b = forecast(p.debts, 2000, "small", p.first);
  expect(a.schedule[0].extraPayments.map((x) => x.key)).toEqual(["d"]);
  expect(b.schedule[0].extraPayments.map((x) => [x.key, x.amount])).toEqual([
    ["b", 1500],
    ["d", 500],
  ]);
  expect(debtImpact(p, b.schedule).gap?.month).toBe("2027-01");
});
it("compares equal cash at month one with twelve months of growth and a retained purchase", () => {
  const j = blank();
  j.items.push(account, debt);
  const p = plan(j, 13, now);
  const a = compareDecisions(p, 9000, 10, -20, 5000);
  expect(a.map((x) => x.gain)).toEqual([0, 900, -1800, -4000, 41]);
  expect(a.map((x) => x.liquid)).toEqual([9859, 10759, 859, 859, 9900]);
  expect(a[4].used).toBe(4100);
  expect(compareDecisions(plan(j, 1, now), 9000, 10, -20, 5000)[1].gain).toBe(
    0,
  );
  expect(() => compareDecisions(p, 9000, 0, -101, 0)).toThrow();
});
it("keeps unavailable funds out of future payments and skips deferred loans", () => {
  const j = blank();
  j.items.push(account, { ...debt, due: "2027-02-01" });
  const a = compareDecisions(plan(j, 3, now), 15000, 0, -100, 0);
  expect(a).toHaveLength(4);
  expect(a[0].gap).toBeUndefined();
  expect(a[2].gap).toBe("2027-02");
  expect(a[2].gain).toBe(-15000);
});

const goal = {
  id: "g",
  name: "Резерв",
  target: 10000,
  saved: 1000,
  linked: "",
  due: "2027-02-01",
};
it("tracks future gaps separately from actual variance and caps the final deposit", () => {
  const a = savingPath(goal, new Map(), 2000, now);
  expect(a).toMatchObject({
    variance: null,
    eta: "2027-04",
    required: 3000,
    shortfall: 3000,
  });
  expect(a.point(2)).toEqual({
    month: "2027-02",
    planned: 10000,
    projected: 7000,
  });
  expect(() => a.point(3)).toThrow();
  const b = savingPath(goal, new Map(), 4000, now, {
    date: "2026-11-01",
    saved: 0,
  });
  expect(b.variance).toBe(-1500);
  expect(b.point(2).projected).toBe(10000);
});
it("handles expired, linked, zero pace and same-day goals", () => {
  expect(savingPath(goal, new Map(), 0, now).eta).toBeNull();
  expect(savingPath(goal, new Map(), 0, goal.due).required).toBe(9000);
  expect(savingPath(goal, new Map(), 0, "2027-02-02")).toMatchObject({
    required: null,
    shortfall: null,
  });
  const j = blank();
  j.items.push(account);
  expect(
    savingPath({ ...goal, linked: "a" }, plan(j, 3, now).base.items, 0, now),
  ).toMatchObject({ eta: "2026-12", shortfall: 0 });
  expect(() => savingPath(goal, new Map(), -1, now)).toThrow();
});
it("uses projected wealth after interest, rounding extra surplus up and preserving baseline", () => {
  const j = blank();
  j.items.push(account, debt);
  const p = plan(j, 3, now);
  const a = capitalPath(p, 10000, "2027-02");
  expect(a).toMatchObject({
    shortfall: 141,
    extra: 71,
    firstProjectedMonth: null,
    incomplete: true,
  });
  expect(a.points[1].adjusted).toBe(10001);
  expect(p.rows[1].wealth).toBe(9859);
  expect(() => capitalPath(p, 10000, "2028-01")).toThrow();
});
it("reports a later crossing without treating a missed deadline as met", () => {
  const p = plan(blank(), 4, now);
  const a = capitalPath(
    { ...p, rows: scenario(p.rows, 110, 10) },
    350,
    "2027-03",
  );
  expect(a).toMatchObject({
    extra: 17,
    shortfall: 50,
    incomplete: false,
    firstProjectedMonth: "2027-04",
  });
});

it("shares an account once, protects reserve and does not mutate the journal", () => {
  const j = blank();
  j.items.push(account);
  j.goals.push(
    { ...goal, id: "later", linked: "a", due: "2027-03-01" },
    { ...goal, linked: "a" },
  );
  const snapshot = structuredClone(j);
  const a = allocate(j, 5000, now);
  expect(a.goals.map((g) => [g.id, g.existing, g.remaining])).toEqual([
    ["g", 10000, 0],
    ["later", 5000, 5000],
  ]);
  expect(a.periods.every((r) => r.free === 5000)).toBe(true);
  expect(j).toEqual(snapshot);
});
it("protects future debt payments even when a manual claim exceeds available cash", () => {
  const j = blank();
  j.items.push(account, debt);
  j.goals.push({ ...goal, saved: 10000 });
  const a = allocate(j, 9000, now);
  expect(a.goals[0].existing).toBe(859);
  expect(a.periods[2].free).toBe(9000);
  expect(allocate(j, 10000, now).reserveGap).toBe(141);
  j.items[1] = { ...j.items[1], payment: 0 };
  expect(() => allocate(j, 0, now)).toThrow();
});
it("uses month end income only for goals still open on that date", () => {
  const j = blank();
  j.items.push({ ...account, opening: 0 });
  j.ops.push({
    ...defaults,
    id: "o",
    from: "a",
    to: "",
    kind: "income",
    plan: true,
    date: "2027-01-15",
    amount: 8000,
  });
  j.goals.push(
    { ...goal, due: "2027-01-30" },
    { ...goal, id: "b", due: "2027-01-31" },
  );
  const a = allocate(j, 1000, now);
  expect(a.goals.map((g) => g.additional)).toEqual([0, 7000]);
  expect(a.periods[1].free).toBe(1000);
});
it("never spends a deposit twice or treats it as a reserve", () => {
  const j = blank();
  j.items.push({ ...account, type: "Вклад", opening: 12000 });
  j.goals.push({ ...goal, linked: "a" }, { ...goal, id: "z", linked: "a" });
  const a = allocate(j, 1000, now);
  expect(a.goals.map((g) => g.locked)).toEqual([10000, 2000]);
  expect(a.reserveGap).toBe(1000);
});
it("compares competing goals without moving existing savings", () => {
  const j = blank();
  j.items.push(account);
  j.goals.push(
    { ...goal, target: 30000 },
    { ...goal, id: "b", due: "2027-03-01" },
  );
  const [d, s, m] = compareAllocation(j, 5000, now, ["b", "g"], false);
  expect(d.goals.map((x) => x.additional)).toEqual([13000, 0]);
  expect(s.goals.map((x) => x.additional)).toEqual([9000, 4000]);
  expect(m.goals).toEqual(s.goals);
  expect(() => allocate(j, 0, now, ["b", "b"])).toThrow();
});
it("covers exact monthly expenses and debt before reporting first gap", () => {
  const j = blank();
  j.items.push(account, debt);
  j.ops.push({
    ...defaults,
    id: "o",
    from: "a",
    to: "",
    kind: "expense",
    regular: true,
    plan: true,
    date: "2027-01-19",
    amount: 14000,
  });
  expect(runway(j, 2, now)).toMatchObject({
    covered: 1,
    firstGap: "2027-02",
    required: 38141,
    missing: 18141,
  });
  expect(() => runway(j, 0, now)).toThrow();
});
it("removes planned income under stress and caps autonomy at the horizon", () => {
  const j = blank();
  j.items.push({ ...account, opening: 0 });
  j.goals.push(goal);
  j.ops.push({
    ...defaults,
    id: "o",
    from: "a",
    to: "",
    kind: "income",
    regular: true,
    plan: true,
    date: now,
    amount: 10000,
  });
  expect(compareAllocation(j, 0, now, ["g"], false)[0].goals[0].remaining).toBe(
    0,
  );
  expect(compareAllocation(j, 0, now, ["g"], true)[0].goals[0].remaining).toBe(
    10000,
  );
  expect(runway(j, 6, now)).toMatchObject({ covered: 12, noExpenses: true });
});
it("protects a payment before payday even with a positive closing balance", () => {
  const j = blank();
  j.items.push({ ...account, opening: 5000 }, { ...debt, due: "2027-01-08" });
  j.goals.push({ ...goal, saved: 0 });
  j.ops.push({
    ...defaults,
    id: "o",
    from: "a",
    to: "",
    kind: "income",
    regular: true,
    plan: true,
    date: "2027-01-23",
    amount: 20000,
  });
  const p = plan(j, 2, now);
  expect(p.rows[0].timeline).toMatchObject({ minimum: -1000, closing: 19000 });
  expect(p.rows[0].timeline.entries[0]).toMatchObject({
    date: "2027-01-08",
    loan: 6000,
  });
  const a = allocate(j, 0, now);
  expect(a.periods[0].assigned).toBe(0);
  expect(a.reserveGap).toBe(1000);
  expect(a.periods[1].assigned).toBe(10000);
});
it("clamps February without drifting and orders same-day debits before inflows", () => {
  const j = blank();
  j.items.push({ ...account, opening: 0 });
  for (const kind of ["income", "expense"] as const)
    j.ops.push({
      ...defaults,
      id: kind,
      from: "a",
      to: "",
      kind,
      regular: true,
      plan: true,
      date: "2027-01-31",
      amount: kind === "income" ? 101 : 100,
    });
  const p = plan(j, 3, now);
  expect(p.rows.map((r) => r.timeline.entries[0].date)).toEqual([
    "2027-01-31",
    "2027-02-28",
    "2027-03-31",
  ]);
  expect(p.rows[1].timeline).toMatchObject({ minimum: -99, closing: 2 });
  const alt = scenario(p.rows, 20, 10);
  expect(alt.map((r) => r.timeline.closing)).toEqual(alt.map((r) => r.liquid));
  expect(alt[0].timeline.minimum).toBe(-110);
});

import { reconcile } from "./reconcile";
const bill = {
  ...defaults,
  id: "bill",
  kind: "expense" as const,
  from: "a",
  to: "",
  amount: 5000,
  date: now,
  plan: true,
};
it("links partial payments once and ignores cancelled payments", () => {
  const j = blank();
  j.items.push(account);
  const part = {
    ...bill,
    plan: false,
    id: "part",
    amount: 2000,
    planId: "bill",
  };
  j.ops.push(bill, part, { ...part, id: "void", void: true });
  expect(reconcile(j, now).timeline.closing).toBe(15000);
  j.ops.push({ ...part, id: "second", amount: 3100 });
  expect(reconcile(j, now).timeline.closing).toBe(14900);
  expect(reconcile(j, now).rows[0].remaining).toBe(0);
});
it("never guesses a match and ignores links to another account", () => {
  const j = blank();
  j.items.push(account, { ...account, key: "b" });
  j.ops.push(
    bill,
    { ...bill, id: "same", plan: false },
    { ...bill, id: "other", plan: false, from: "b", planId: "bill" },
  );
  expect(reconcile(j, now).timeline.closing).toBe(25000);
});
it("carries late debits, excludes late income, includes today after debits", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push(
    { ...bill, date: "2026-12-01" },
    { ...bill, kind: "income", id: "late", date: "2026-12-02" },
    { ...bill, id: "today", kind: "income" },
  );
  const r = reconcile(j, now);
  expect(r.rows.map((x) => x.overdue)).toEqual([true, true, false]);
  expect(r.timeline.entries).toMatchObject([
    { date: now, low: 15000, closing: 20000 },
  ]);
});
it("resets recurring plans in short months", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push(
    { ...bill, date: "2027-01-31", regular: true },
    { ...bill, id: "paid", date: "2027-01-31", plan: false, planId: "bill" },
  );
  expect(reconcile(j, "2027-02-01").timeline.entries).toMatchObject([
    { date: "2027-02-28", closing: 10000 },
  ]);
});
it("separates prepayment from scheduled debt and replaces schedule with explicit instalments", () => {
  const j = blank();
  j.items.push(account, { ...debt, due: "2026-12-17" });
  const payment = {
    ...bill,
    id: "paid",
    kind: "payment" as const,
    to: "d",
    amount: 3000,
    plan: false,
  };
  j.ops.push(payment, { ...payment, id: "early", early: true, amount: 1000 });
  expect(reconcile(j, now).timeline.closing).toBe(13000);
  j.ops.push(
    { ...payment, id: "first", amount: 2000, plan: true },
    { ...payment, id: "next", plan: true, date: "2026-12-28" },
  );
  expect(reconcile(j, now).rows.map((r) => r.remaining)).toEqual([0, 2000]);
  expect(reconcile(j, now).timeline.closing).toBe(14000);
});
it("continues from reconciled cash, without writing or repeating a one-off expense", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push(bill, {
    ...bill,
    id: "part",
    plan: false,
    amount: 2000,
    planId: bill.id,
  });
  const before = structuredClone(j);
  const p = plan(j, 3, now, true);
  expect(p.base.liquid).toBe(18000);
  expect(p.opening.liquid).toBe(15000);
  expect(p.rows.map((r) => r.liquid)).toEqual([15000, 15000, 15000]);
  expect(scenario(p.rows, 100, 0)[0].liquid).toBe(15100);
  expect(j).toEqual(before);
});
it("carries the reduced principal into next month's interest", () => {
  const j = blank();
  j.items.push(account, { ...debt, due: "2026-12-24" });
  const p = plan(j, 3, now, true);
  expect(p.opening).toMatchObject({ debt: 4000, liquid: 14000, wealth: 10000 });
  expect(p.rows[0]).toMatchObject({
    interest: 40,
    paid: 4040,
    debt: 0,
    liquid: 9960,
    wealth: 9960,
  });
});
it("caps remaining principal and keeps explicit costs outside principal", () => {
  const j = blank();
  j.items.push(account, debt);
  j.ops.push({
    ...bill,
    kind: "payment",
    to: "d",
    amount: 11000,
    interest: 300,
    fee: 100,
  });
  const p = plan(j, 3, now, true);
  expect(p.opening).toMatchObject({ debt: 0, liquid: 9600, wealth: 9600 });
  expect(p.rows[0].paid).toBe(0);
});
it("carries a deficit and repeats a monthly bill only once per month", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push({ ...bill, amount: 21000, regular: true });
  const p = plan(j, 3, now, true);
  expect(p.opening.liquid).toBe(-1000);
  expect(p.rows[0].timeline.closing).toBe(-22000);
});

import { stress } from "./stress";
it("includes today's outstanding bill in runway and budget for goals", () => {
  const j = blank();
  j.items.push(account, debt);
  j.ops.push({ ...bill, amount: 14000, regular: true });
  expect(runway(j, 2, now)).toMatchObject({
    covered: 0,
    firstGap: "2027-01",
    required: 52141,
    missing: 32141,
  });
  expect(compareAllocation(j, 0, now, [], true)[0].reserveGap).toBe(
    runway(j, 12, now).missing,
  );
});
it("distinguishes exhaustion from a later shortfall, respects same-day order", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push(
    { ...bill, kind: "income", amount: 10000 },
    { ...bill, id: "out", amount: 5000, date: "2026-12-23" },
  );
  const p = plan(j, 3, now, true);
  expect(stress(p, 50, 20, 20000)).toMatchObject({
    exhausted: now,
    gap: "2026-12-23",
    shortfall: 1000,
    cash: -1000,
  });
  expect(stress(p, 0, 0, 0).cash).toBe(p.rows.at(-1)!.liquid);
  expect(() => stress(p, 101, 0, 0)).toThrow();
  expect(() => stress(p, 0, 0, -1)).toThrow();
});
it("shocks only unpaid expenses and keeps future debt service fixed", () => {
  const j = blank();
  j.items.push(account, { ...debt, due: "2026-12-28" });
  j.ops.push(bill, {
    ...bill,
    id: "partial",
    plan: false,
    amount: 2001,
    planId: bill.id,
  });
  const before = structuredClone(j);
  const p = plan(j, 3, now, true);
  expect(stress(p, 100, 50, 10).cash).toBe(
    20000 - 2001 - 4499 - 10 - 6000 - 4040,
  );
  expect(j).toEqual(before);
});

it("tests liquidity before maturity and before late income without spending reserve",()=>{
  const j=blank();
  j.items.push({...account,opening:10000});
  for(const kind of ["income","expense"] as const)
    j.ops.push({...defaults,kind,amount:6000,plan:true,id:kind,from:"a",to:"",
      date:kind==="income"?"2027-03-28":"2027-03-01"});
  const p=plan(j,3,now,true);
  const [base,saved]=compareDecisions(p,8000,0,0,0);
  expect(base.minimum).toBe(4000);
  expect(saved).toMatchObject({gap:"2027-03",minimum:-4000,liquid:10000,breach:"2027-03-01",alternative:null});
  const guarded=compareDecisions(p,2000,0,0,0,3000)[1];
  expect(guarded).toMatchObject({minimum:2000,shortfall:1000,gap:undefined,liquid:10000});
  expect(compareDecisions(p,2000,0,0,0,2000)[1].alternative).toBe(0);
});
it("compares eligible alternatives on equal capital and excludes unknown debt terms",()=>{
  const j=blank(); j.items.push(account);
  const options=compareDecisions(plan(j,13,now,true),10000,10,5,0);
  expect(options.map(o=>o.alternative)).toEqual([1000,0,500,11000]);
  j.items.push({...debt,payment:0});
  expect(compareDecisions(plan(j,3,now,true),5000,10,0,0).every(o=>o.alternative===null)).toBe(true);
});

it("retains the contractual day after February and pays December once",()=>{
  const j=blank(); j.items.push(account,{...debt,rate:0,opening:30000,due:"2026-12-31"});
  const p=plan(j,3,now,true);
  expect(p.opening.liquid).toBe(14000);
  expect(p.rows.map(r=>r.events[0].date)).toEqual(["2027-01-31","2027-02-28","2027-03-31"]);
});
it("detects a shortfall before payday despite positive closing cash",()=>{
  const j=blank(); j.items.push({...account,opening:0},{...debt,rate:0,due:"2027-01-10"});
  j.ops.push({...defaults,kind:"income",from:"a",to:"",plan:true,date:"2027-01-20",id:"x",amount:10000});
  const p=plan(j,1,now,true);
  expect(p.rows[0].liquid).toBe(4000);
  expect(debtImpact(p,forecast(p.debts,0,"rate",p.first,0,"original").schedule).dayGap).toMatchObject({date:"2027-01-10",low:-6000});
});
it("avoids ranking overlapping manual loan plans",()=>{
  const j=blank(); j.items.push(account,{...debt,due:"2027-01-10"});
  j.ops.push({...defaults,kind:"payment",from:"a",to:"d",plan:true,early:true,date:"2027-01-15",id:"x",amount:1000});
  expect(compareDecisions(plan(j,3,now,true),1000,10,0,0).every(o=>o.alternative===null)).toBe(true);
});

it("limits reserve coverage and the first cash gap to the selected months", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push({...bill, date:"2027-01-05"}, {...bill, id:"later", date:"2027-03-08", amount:18000});
  expect(runway(j,1,now)).toMatchObject({selectedCoverage:1, required:5000, firstShortfall:undefined});
  expect(runway(j,3,now)).toMatchObject({selectedCoverage:null, uncoveredMonths:["2027-02"], required:23000, firstShortfall:{date:"2027-03-08",low:-3000}});
  expect(runway(j,12,now).uncoveredMonths).toHaveLength(10);
});
it("does not use a later expense to infer spending in the selected month", () => {
  const j = blank();
  j.items.push(account);
  j.ops.push({...bill,date:"2027-02-01"});
  expect(runway(j,1,now)).toMatchObject({selectedCoverage:null,noExpenses:true});
});
