import { describe, expect, it } from "vitest";
import { blank, project, forecast, type Journal } from "../core/journal";
import { today } from "../core/time";
import { parseCapture, type Candidate } from "./parseCapture";
import { makeRows, stage, commitRows, undo, clean, type Row } from "./model";

// Synthetic inputs in major units. Expectations below are explicit ledger kopecks.
const day = today();
const candidate = (
  kind: Candidate["kind"],
  title: string,
  amount?: number,
  fields: Record<string, string> = {},
): Candidate => ({
  kind,
  title,
  amount,
  fields,
  date: day,
  currency: "RUB",
  snippet: "transient",
  issues: [],
});
const doc = (text: string, ...candidates: Candidate[]) => ({
  source: "Текст",
  text,
  candidates,
});
const checked = (rows: Row[]) => rows.map((r) => ({ ...r, accept: true }));
const rowsOf = (j: Journal, ...inputs: Candidate[]) =>
  makeRows(j, [doc("Тестовый пакет", ...inputs)]);
async function account() {
  const j = blank();
  return commitRows(j, await rowsOf(j, candidate("account", "Счёт А", 10000)));
}

describe("CAPITAL Capture · review and journal", () => {
  it("previews opening and cash flows without posting, commits exact kopecks and strips raw source text", async () => {
    const initial = blank();
    const rows = await rowsOf(
      initial,
      candidate("income", "Премия", 25.91),
      candidate("account", "Счёт", 100),
      candidate("expense", "Кофе", 12.02),
    );
    const preview = stage(initial, rows);
    expect(preview.projection.wealth).toBe(11389);
    expect(initial).toEqual(blank());
    const saved = await commitRows(initial, rows);
    expect(project(saved)).toMatchObject({
      income: 2591,
      expenses: 1202,
      wealth: 11389,
    });
    expect(saved.capture?.entries).toHaveLength(1);
    expect(
      saved.capture?.entries[0].rows.every((r) => !r.snippet && !r.original),
    ).toBe(true);
    expect(JSON.stringify(saved)).not.toContain("transient");
    expect(project(JSON.parse(JSON.stringify(saved))).wealth).toBe(11389);
  });
  it("does not partially commit if a second operation overdraws the account", async () => {
    const j = await account(),
      before = structuredClone(j);
    const rows = await rowsOf(
      j,
      candidate("income", "Премия", 25),
      candidate("expense", "Ремонт", 11000),
    );
    await expect(commitRows(j, rows)).rejects.toThrow();
    expect(j).toEqual(before);
    expect(project(j).wealth).toBe(1000000);
  });
  it("recognises exact duplicates within a batch, after posting and after a reload; refuses forced replay", async () => {
    const j = await account();
    const incoming = doc(
      "Обед 850 рублей",
      ...parseCapture("Обед 850 рублей", day),
    );
    const rows = await makeRows(j, [incoming, incoming]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ duplicate: true, skip: true });
    const saved = await commitRows(j, checked(rows));
    const restored: Journal = JSON.parse(JSON.stringify(saved));
    const again = await makeRows(restored, [incoming]);
    expect(again[0]).toMatchObject({ duplicate: true, skip: true });
    await expect(
      commitRows(
        restored,
        checked(again).map((r) => ({ ...r, skip: false })),
      ),
    ).rejects.toThrow();
    expect(project(restored).wealth).toBe(915000);
  });
  it("does not conflate distinct equal-price purchases and requests review for overlapping extracts", async () => {
    const j = await account();
    const lunch = candidate("expense", "Обед", 100);
    const rows = await rowsOf(j, lunch, candidate("expense", "Проезд", 100));
    expect(rows.some((r) => r.duplicate || r.conflict)).toBe(false);
    const saved = await commitRows(j, rows);
    const overlap = await makeRows(saved, [doc("Другая выписка", lunch)]);
    expect(overlap[0].conflict).toBeTruthy();
    await expect(commitRows(saved, overlap)).rejects.toThrow();
    expect(project(saved).expenses).toBe(20000);
  });
  it("rejects unreviewed estimates, unsupported currencies and absent amounts", async () => {
    const j = await account();
    const c = candidate("expense", "Переменные расходы", 500);
    await expect(
      commitRows(j, await rowsOf(j, { ...c, estimated: true })),
    ).rejects.toThrow();
    await expect(
      commitRows(j, checked(await rowsOf(j, { ...c, currency: "EUR" }))),
    ).rejects.toThrow();
    await expect(
      commitRows(j, checked(await rowsOf(j, { ...c, amount: undefined }))),
    ).rejects.toThrow();
    expect(project(j).expenses).toBe(0);
  });
  it("undo restores the prior state, detects intervening edits and permits a fresh import only after reversal", async () => {
    const j = await account();
    const c = candidate("expense", "Билеты", 410.99);
    const saved = await commitRows(j, await rowsOf(j, c));
    const changed = structuredClone(saved);
    changed.items[0].name = "Изменённый счёт";
    await expect(undo(changed)).rejects.toThrow();
    expect(project(changed).wealth).toBe(958901);
    const restored = await undo(JSON.parse(JSON.stringify(saved)));
    expect(restored.items).toEqual(j.items);
    expect(restored.ops).toEqual(j.ops);
    expect(restored.capture?.entries[0].reversed).toBeTruthy();
    await expect(undo(restored)).rejects.toThrow();
    const retry = await rowsOf(restored, c);
    expect(retry[0].duplicate).toBe(false);
    expect(project(await commitRows(restored, retry)).wealth).toBe(958901);
  });
  it("reconciles an explicit balance only after approval and records no fictitious income or expense", async () => {
    const j = await account();
    const rows = await rowsOf(j, candidate("account", "Счёт А", 9000.01));
    expect(rows[0].target).toBe(j.items[0].key);
    await expect(commitRows(j, rows)).rejects.toThrow();
    const saved = await commitRows(j, checked(rows));
    expect(project(saved)).toMatchObject({
      wealth: 900001,
      adjustments: -99999,
      income: 0,
      expenses: 0,
    });
    expect(project(await undo(saved)).wealth).toBe(1000000);
  });
  it("does not derive an actual payment from a reduction in a loan snapshot", async () => {
    const j = blank();
    const start = await commitRows(
      j,
      await rowsOf(
        j,
        candidate("loan", "Договор", 2000, { payment: "100", rate: "9" }),
      ),
    );
    const bad = await rowsOf(start, candidate("loan", "Договор", 1950));
    await expect(commitRows(start, checked(bad))).rejects.toThrow();
    const updated = await commitRows(
      start,
      checked(
        await rowsOf(
          start,
          candidate("loan", "Договор", 2000, { rate: "7.55" }),
        ),
      ),
    );
    expect(updated.items[0].rate).toBe(755);
    expect((await undo(updated)).items[0].rate).toBe(900);
    expect(project(updated).debt).toBe(200000);
  });
});

describe("CAPITAL Capture · financial invariants", () => {
  it("keeps the advance inside planned salary and makes no ledger facts from plans", async () => {
    const j = await account();
    const rows = await rowsOf(
      j,
      candidate("salary", "Оклад", 165000, {
        advanceDay: "23",
        payDay: "8",
        advanceAmount: "65000",
      }),
      candidate("plan", "Продукты", 45000, { monthly: "true" }),
    );
    // The account must predate both scheduled dates.
    j.items[0].date = day.slice(0, 8) + "01";
    const saved = await commitRows(j, checked(rows));
    expect(saved.ops.map((o) => [o.kind, o.plan, o.amount])).toEqual([
      ["income", true, 6500000],
      ["income", true, 10000000],
      ["expense", true, 4500000],
    ]);
    expect(project(saved)).toMatchObject({
      wealth: 1000000,
      plannedIncome: 16500000,
      plannedExpense: 4500000,
      income: 0,
      expenses: 0,
      flow: 0,
    });
  });
  it("never adds unused credit to assets and does not infer a debt from a limit", async () => {
    const j = blank();
    const t =
      "Кредитка на восемьдесят пять тысяч. По кредитке сейчас ничего не должен.";
    const rows = await makeRows(j, [doc(t, ...parseCapture(t, day))]);
    expect(rows[0]).toMatchObject({
      kind: "card",
      amount: 0,
      fields: { limit: "85000" },
    });
    const saved = await commitRows(j, checked(rows));
    expect(saved.items[0].type).toBe("Кредитная карта");
    expect(project(saved)).toMatchObject({
      wealth: 0,
      debt: 0,
      assets: 0,
      liquid: 0,
    });
    const noDebtGiven = await rowsOf(
      j,
      candidate("card", "Карта", undefined, {
        limit: "85000",
        availableCredit: "84000",
      }),
    );
    await expect(commitRows(j, checked(noDebtGiven))).rejects.toThrow();
  });
  it("moves funds between accounts without change to wealth, income, expenses or cash flow", async () => {
    const j = await account();
    const both = await commitRows(
      j,
      await rowsOf(j, candidate("account", "Счёт Б", 100)),
    );
    const rows = await rowsOf(
      both,
      candidate("transfer", "Перевод", 42.05, { from: "Счёт А", to: "Счёт Б" }),
    );
    const saved = await commitRows(both, rows);
    expect(project(saved).list.map((p) => p.balance)).toEqual([995795, 14205]);
    expect(project(saved)).toMatchObject({
      income: 0,
      expenses: 0,
      flow: 0,
      wealth: 1010000,
    });
    await expect(
      commitRows(both, [{ ...rows[0], to: rows[0].from }]),
    ).rejects.toThrow();
  });
  it("debits payment once, separating principal from interest and fees in an early repayment", async () => {
    const j = await account();
    const start = await commitRows(
      j,
      await rowsOf(j, candidate("loan", "Кредит", 2500)),
    );
    const rows = await rowsOf(
      start,
      candidate("payment", "Погашение", 107.55, {
        interest: "6.50",
        fee: "1.05",
        early: "true",
      }),
    );
    await expect(commitRows(start, rows)).rejects.toThrow();
    const saved = await commitRows(start, checked(rows));
    expect(saved.ops[0]).toMatchObject({
      amount: 10000,
      fee: 105,
      interest: 650,
      early: true,
    });
    expect(project(saved)).toMatchObject({
      assets: 989245,
      debt: 240000,
      wealth: 749245,
      principal: 10000,
      expenses: 755,
      flow: -10755,
    });
    const over = await rowsOf(
      start,
      candidate("payment", "Погашение", 1, { interest: "5" }),
    );
    await expect(commitRows(start, checked(over))).rejects.toThrow();
  });
  it("preserves wealth for a purchase at book value, posts fees separately and computes a proportional partial sale", async () => {
    const j = await account();
    const start = await commitRows(
      j,
      await rowsOf(
        j,
        candidate("asset", "Актив", 0, { ticker: "LKOH", quantity: "0" }),
      ),
    );
    const rows = await rowsOf(
      start,
      candidate("buy", "Покупка", 3000, { ticker: "LKOH", quantity: "3" }),
    );
    const invested = await commitRows(start, checked(rows));
    expect(project(invested)).toMatchObject({
      wealth: 1000000,
      liquid: 700000,
      expenses: 0,
      investments: -300000,
    });
    const sell = await rowsOf(
      invested,
      candidate("sell", "Продажа", 1200, {
        ticker: "LKOH",
        quantity: "1",
        feePercent: "0.5",
      }),
    );
    const saved = await commitRows(invested, checked(sell));
    expect(project(saved)).toMatchObject({
      wealth: 1019400,
      liquid: 819400,
      expenses: 600,
    });
    expect(project(saved).list.find((p) => p.kind === "asset")).toMatchObject({
      balance: 200000,
      quantity: "2",
    });
    expect(project(await undo(saved)).wealth).toBe(1000000);
  });
});

describe("CAPITAL Capture · identity, review and provenance", () => {
  it("uses account-scoped statement IDs across overlapping files and blocks conflicts", async () => {
    const initial = await account();
    const c = candidate("expense", "Кофе", 150, { externalId: "merchant-A42" });
    const first = await commitRows(
      initial,
      await makeRows(initial, [{ ...doc("extract one", c), source: "CSV 1" }]),
    );
    const changedTitle = { ...c, title: "Оплата кофе" };
    const repeat = await makeRows(first, [
      { ...doc("extract two", changedTitle), source: "XLSX 2" },
    ]);
    expect(repeat[0]).toMatchObject({ skip: true, duplicate: true });
    await expect(
      commitRows(first, [{ ...repeat[0], accept: true, skip: false }]),
    ).rejects.toThrow(/ID операции/);
    const conflict = await makeRows(first, [
      doc("extract three", { ...c, amount: 200 }),
    ]);
    expect(conflict[0].conflict).toMatch(/ID операции/);
    await expect(commitRows(first, checked(conflict))).rejects.toThrow(
      /ID операции/,
    );
    expect(JSON.stringify(first)).not.toContain("merchant-A42");
    const second = await commitRows(
      first,
      await rowsOf(first, candidate("account", "Счёт Б", 300)),
    );
    const otherRows = await rowsOf(second, {
      ...c,
      fields: { ...c.fields, from: "Счёт Б" },
    });
    expect(otherRows[0].duplicate).toBe(false);
    expect(project(await commitRows(second, checked(otherRows))).expenses).toBe(
      30000,
    );
  });
  it("does not substitute the only account for a missing named account", async () => {
    const j = await account();
    const rows = await rowsOf(
      j,
      candidate("expense", "Автобус", 80, { from: "Другой банк" }),
    );
    expect(rows[0].from).toBe("");
    await expect(commitRows(j, checked(rows))).rejects.toThrow();
    const transfers = await rowsOf(
      j,
      candidate("transfer", "Перевод", 80, {
        from: "Счёт А",
        to: "Новый счёт",
      }),
    );
    expect(transfers[0].to).toBe("");
  });
  it("refuses unsettled and declined transactions even with a checked box", async () => {
    const j = await account();
    const rows = await rowsOf(
      j,
      candidate("expense", "Бронь в обработке", 950),
    );
    expect(rows[0].conflict).toBeTruthy();
    await expect(commitRows(j, checked(rows))).rejects.toThrow(/Непровед/);
    const declined = await rowsOf(
      j,
      candidate("income", "Поступление", 950, { status: "declined" }),
    );
    await expect(commitRows(j, checked(declined))).rejects.toThrow();
    expect(project(j).wealth).toBe(1000000);
  });
  it("applies same-day closing balances after actual movements and keeps accessibility distinct", async () => {
    const j = await account();
    const rows = await rowsOf(
      j,
      candidate("account", "Счёт А", 9900, { available: "9000" }),
      candidate("expense", "Кафе", 100),
    );
    const saved = await commitRows(j, checked(rows));
    expect(project(saved)).toMatchObject({
      wealth: 990000,
      liquid: 900000,
      expenses: 10000,
      adjustments: 0,
    });
    expect(project(await undo(saved)).liquid).toBe(1000000);
    await expect(
      commitRows(
        j,
        checked(
          await rowsOf(
            j,
            candidate("account", "Счёт А", 100, { available: "101" }),
          ),
        ),
      ),
    ).rejects.toThrow();
  });
  it("never infers a wear variant or an unrelated generic trade position", async () => {
    const j = await account();
    const rows = await rowsOf(
      j,
      candidate("asset", "Предмет", 100, {
        ticker: "AK-47 | Redline",
        quantity: "1",
      }),
    );
    expect(rows[0].conflict).toBeTruthy();
    await expect(commitRows(j, rows)).rejects.toThrow();
    const generic = await commitRows(j, checked(rows));
    expect(generic.items[1].instrument).toBeUndefined();
    const buy = await rowsOf(
      generic,
      candidate("buy", "Покупка", 2500, { ticker: "LKOH", quantity: "1" }),
    );
    expect(buy[0].to).toBe("");
    await expect(
      commitRows(generic, [
        { ...buy[0], accept: true, to: generic.items[1].key },
      ]),
    ).rejects.toThrow();
    const explicit = await rowsOf(
      j,
      candidate("asset", "AK-47 | Redline (Well-Worn)", 100, {
        ticker: "AK-47 | Redline",
        quantity: "1",
      }),
    );
    expect((await commitRows(j, checked(explicit))).items[1].instrument).toBe(
      "cs2:AK-47 | Redline (Well-Worn)",
    );
  });
  it("blocks an ambiguous percentage in a loan payment instead of silently waiving it", async () => {
    const j = await account();
    const start = await commitRows(
      j,
      await rowsOf(j, candidate("loan", "Кредит", 1000)),
    );
    const rows = await rowsOf(
      start,
      candidate("payment", "Погашение", 100, { feePercent: "1" }),
    );
    await expect(commitRows(start, checked(rows))).rejects.toThrow(
      /комиссию в рублях/,
    );
  });
  it("keeps safe per-field lineage through review and never upgrades the origin of an estimate", async () => {
    const j = await account();
    const input = {
      ...candidate("asset", "Оценка", 2500, {
        bank: "Банк",
        pin: "0000",
        externalId: "sensitive-ref",
      }),
      estimated: true,
    };
    const [r] = await makeRows(j, [
      { source: "Фото 3 · OCR", text: "transient", candidates: [input] },
    ]);
    const edited = { ...r, amount: 2600, manual: true, accept: true };
    const draft = clean(edited);
    expect(draft.evidence).toMatchObject({
      sourceType: "Фото",
      method: "OCR",
      ordinal: 1,
      asOf: day,
      fields: { amount: "ESTIMATED", "fields.bank": "EXTRACTED" },
      verification: "REVIEW_REQUIRED",
      prior: { amount: 2500 },
    });
    expect(draft.fields).toEqual({ bank: "Банк" });
    expect(draft.original).toBe("");
    const saved = await commitRows(j, [draft]);
    const entry = saved.capture!.entries[0];
    expect(entry.rows[0].evidence).toMatchObject({
      verification: "CONFIRMED",
      confirmedAt: entry.at,
      fields: { amount: "ESTIMATED" },
    });
    expect(entry.rows[0].estimated).toBe(true);
    expect(entry.rows[0].amount).toBe(2600);
    expect(JSON.stringify(saved)).not.toContain("sensitive-ref");
  });
});
it("keeps card statement terms outside wealth and blocks assuming a missing APR is zero", async () => {
  const j = await account();
  const rows = await rowsOf(
    j,
    candidate("card", "Карта", 700, {
      limit: "10000",
      graceAmount: "500",
      graceEnd: "2030-07-12",
    }),
  );
  const result = await commitRows(j, checked(rows));
  const p = project(result);
  expect(p.wealth).toBe(930000);
  expect(p.debts[0].cardTerms).toEqual({
    limit: 1000000,
    graceAmount: 50000,
    graceEnd: "2030-07-12",
    asOf: day,
  });
  expect(() => forecast(p.debts, 0, "rate")).toThrow("укажите ставку");
  expect(project(await undo(result)).debt).toBe(0);
});
it("does not attribute units to a date before an instrument was first recorded", async () => {
  const j = blank();
  const next = await commitRows(
    j,
    checked(
      await rowsOf(
        j,
        candidate("asset", "Акции", 355, { ticker: "SBER", quantity: "1" }),
      ),
    ),
  );
  const earlier = project(next, "2020-01", "2020-01-01");
  expect(earlier.wealth).toBe(0);
  expect(earlier.items.get(next.items[0].key)?.quantity).toBe("0");
});

it("starts recurring pay on or after the new account date and preserves the monthly total across New Year", async () => {
  const j = await account();
  j.items[0].date = "2025-12-19";
  const rows = await rowsOf(j, {
    ...candidate("salary", "План", 80000, {
      payDay: "5",
      advanceDay: "21",
      advanceAmount: "17000",
    }),
    date: "2025-12-19",
  });
  const result = await commitRows(j, checked(rows));
  expect(result.ops.map((o) => [o.date, o.amount])).toEqual([
    ["2025-12-21", 1700000],
    ["2026-01-05", 6300000],
  ]);
  expect(project(result, "2025-12").plannedIncome).toBe(1700000);
  expect(project(result, "2026-01")).toMatchObject({
    plannedIncome: 8000000,
    income: 0,
    wealth: 1000000,
  });
  expect(j.ops).toHaveLength(0);
});

it("does not shift one-off bills or silently normalise an impossible recurring day", async () => {
  const j = await account();
  j.items[0].date = "2025-12-19";
  const rows = await rowsOf(j, {
    ...candidate("plan", "Разовый платёж", 1100, { dueDay: "5" }),
    date: "2025-12-19",
  });
  expect(() => stage(j, rows)).toThrow(/дату открытия/);
  rows[0].fields.monthly = "true";
  expect(stage(j, rows).next.ops.at(-1)?.date).toBe("2026-01-05");
  rows[0].date = "2026-02-01";
  rows[0].fields.dueDay = "31";
  expect(() => stage(j, rows)).toThrow(/нет такого числа/);
});
