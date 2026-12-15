import { it, expect } from "vitest";
import {
  summarize,
  parseMoney,
  decimal,
  rubles,
  empty,
  type Book,
  type Entry,
} from "./ledger";
import { encrypt, decrypt } from "../storage/backup";
const date = "2026-01-02";
const initial: Entry[] = [
  { id: "a", key: "a", kind: "account", name: "Карта", opening: 10000, date },
  { id: "b", key: "b", kind: "account", name: "Банк", opening: 0, date },
  { id: "d", key: "d", kind: "debt", name: "Долг", opening: 5000, date },
  { id: "c", key: "c", kind: "asset", name: "Актив", opening: 2000, date },
];
const expense = {
  id: "e",
  kind: "expense",
  date,
  from: "a",
  to: "",
  amount: 1234,
  interest: 0,
} as const;
const transfer = { ...expense, kind: "transfer", to: "b", id: "t" } as const;
const payment = {
  ...expense,
  kind: "payment",
  to: "d",
  amount: 2000,
  interest: 100,
  id: "p",
} as const;
const book = (...events: Entry[]): Book => ({
  version: 1,
  entries: [...initial, ...events],
});
const report = (...events: Entry[]) => summarize(book(...events), "2026-01");
it("starts empty", () => expect(summarize(empty()).wealth).toBe(0));
it("parses decimal strings exactly", () => {
  expect(parseMoney("0,01") + parseMoney("0.29")).toBe(30);
  expect(parseMoney(decimal(Number.MAX_SAFE_INTEGER))).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  expect(rubles(-1)).toBe("-0,01 ₽");
});
it.each(["1.005", "-1", "1e4", "", "NaN", "90071992547409.92", "0,0.2"])(
  "rejects %s",
  (s) => expect(() => parseMoney(s)).toThrow(),
);
it("does not count transfers as income or expense", () => {
  const r = report(transfer);
  expect(r.flow).toBe(0);
  expect(r.wealth).toBe(7000);
  expect(r.items.get("b")?.balance).toBe(1234);
  expect(r.items.get("a")?.balance).toBe(8766);
});
it("principal reduces cash and liability, only interest reduces wealth", () => {
  const r = report(payment);
  expect(r).toMatchObject({
    flow: -2100,
    wealth: 6900,
    debt: 3000,
    expenses: 100,
    principal: 2000,
  });
});
it("supports interest only and full repayment", () => {
  expect(report({ ...payment, amount: 0 }).debt).toBe(5000);
  expect(report({ ...payment, amount: 5000, interest: 0 })).toMatchObject({
    debt: 0,
    wealth: 7000,
  });
});
it("edits opening values without duplicating activity", () => {
  expect(
    report(expense, { ...initial[0], id: "edit", opening: 15000 } as Entry),
  ).toMatchObject({ flow: -1234, wealth: 10766 });
});
it("isolates monthly flows from current net worth", () => {
  const r = report(expense, {
    ...expense,
    id: "in",
    date: "2026-02-01",
    kind: "income",
  });
  expect(r).toMatchObject({ wealth: 7000, flow: -1234 });
});
it.each([
  book(expense, expense),
  book({ ...expense, amount: 0 }),
  book({ ...expense, amount: 0.01 }),
  book({ ...transfer, to: "a" }),
  book({ ...transfer, to: "missing" }),
  book({ ...payment, amount: 5001 }),
  book({ ...expense, amount: 10001 }),
  book({ ...expense, interest: 2 }),
  book({ ...expense, date: "2026-02-30" }),
  book({ ...expense, kind: "income", amount: Number.MAX_SAFE_INTEGER }),
  book({ ...expense, from: "d" }),
  book({ ...expense, amount: -2 }),
  { ...book(), version: 2 },
  { ...book(), additional: true },
  { entries: [null], version: 1 },
  book(
    { ...expense, kind: "income", date: "2026-01-03" },
    { ...expense, id: "old", amount: 10100 },
  ),
])("rejects invalid ledger %#", (b) =>
  expect(() => summarize(b as Book)).toThrow(),
);
it("authenticates backups and uses fresh salts and IVs", async () => {
  const password = "test-passphrase-123";
  const first = await encrypt(book(payment), password);
  const second = await encrypt(book(payment), password);
  expect(await first.text()).not.toContain("Карта");
  expect(await first.text()).not.toBe(await second.text());
  expect(await decrypt(first, password)).toEqual(book(payment));
  await expect(decrypt(first, password + "!")).rejects.toThrow();
  const bytes = new Uint8Array(await first.arrayBuffer());
  bytes[bytes.length - 1] ^= 1;
  await expect(decrypt(new Blob([bytes]), password)).rejects.toThrow();
  await expect(decrypt(new Blob(["invalid"]), password)).rejects.toThrow();
}, 15000);
