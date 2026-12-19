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
