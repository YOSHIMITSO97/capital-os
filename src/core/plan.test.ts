import { it, expect } from "vitest";
import { blank, defaults } from "./journal";
import { plan, scenario } from "./plan";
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
