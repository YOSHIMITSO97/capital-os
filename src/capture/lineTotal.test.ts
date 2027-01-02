import { expect, it } from "vitest";
import { blank, project } from "../core/journal";
import { amendLine, positionCents } from "./lineTotal";
import { commitRows, makeRows, partitionRows } from "./model";
import type { Candidate } from "./parseCapture";

const candidate: Candidate = {
  kind: "asset",
  title: "Тестовый выпуск",
  amount: 2000,
  currency: "RUB",
  fields: {
    ticker: "SU26238RMFS4",
    quantity: "2",
    price: "1000",
    calculated: "quantity*price",
    accruedInterest: "8",
    fee: "3",
  },
  issues: [],
  snippet: "",
};

it("пересчитывает только производный итог, блокирует старую сумму даже после подтверждения", async () => {
  const j = blank();
  const [row] = await makeRows(j, [
    { text: "Синтетическая позиция", source: "CSV", candidates: [candidate] },
  ]);
  const changed = amendLine(row, {
    fields: { ...row.fields, price: "1010,125" },
  });
  expect(changed.amount).toBe(2020.25);
  const updated = amendLine(changed, {
    fields: { ...changed.fields, quantity: "3" },
  });
  expect(updated.amount).toBe(3030.38);
  expect(updated.fields).toMatchObject({ accruedInterest: "8", fee: "3" });
  expect(row.amount).toBe(2000);
  const stale = { ...updated, amount: row.amount, accept: true };
  expect(partitionRows(j, [stale]).ready).toHaveLength(0);
  await expect(commitRows(j, [stale])).rejects.toThrow(/количество и цену/);
  const saved = await commitRows(j, [{ ...updated, accept: true }]);
  expect(project(saved).wealth).toBe(303038);
  expect(saved.ops).toHaveLength(0);
  const empty = amendLine(updated, {
    fields: { ...updated.fields, quantity: "" },
  });
  expect(empty.amount).toBeUndefined();
  await expect(
    commitRows(j, [{ ...empty, accept: true, amount: 3030.38 }]),
  ).rejects.toThrow();
});

it("не меняет явно указанный итог выписки, комиссии и НКД при редактировании цены", async () => {
  const j = blank();
  const fields = { ...candidate.fields };
  delete fields.calculated;
  const [row] = await makeRows(j, [
    {
      text: "Синтетическая выписка",
      source: "CSV",
      candidates: [{ ...candidate, fields }],
    },
  ]);
  const updated = amendLine(row, { fields: { ...fields, price: "991,5" } });
  expect(updated.amount).toBe(2000);
  expect(updated.fields).toMatchObject({ fee: "3", accruedInterest: "8" });
  expect(
    project(await commitRows(j, [{ ...updated, accept: true }])).wealth,
  ).toBe(200000);
});

it("сохраняет точность котировок и отвергает неполные числа", () => {
  expect(positionCents({ quantity: "10000000", price: "0.000000000500" })).toBe(
    1,
  );
  expect(positionCents({ quantity: "0,00000001", price: "500000" })).toBe(1);
  for (const price of [
    "",
    "invalid:1.23",
    "-2",
    "1,",
    "1.2.3",
    "100000000000000",
  ]) {
    expect(positionCents({ quantity: "1", price })).toBeUndefined();
  }
});
