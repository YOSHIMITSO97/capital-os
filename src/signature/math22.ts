import { parseMoney } from "../core/ledger";
import { project, goalProgress, type Journal } from "../core/journal";
import { today } from "../core/time";

export const discoveryPages: string[] = [
  "Сроки доступности",
  "После погашения",
  "Порядок списания",
  "Смена тарифа",
  "Пополнение без продаж",
];

/** These five scenario functions use integer kopecks, percentage values in basis points.
 * No writes to the ledger. A missing value stays undefined.
 */
export function parts(text: string) {
  // Use the journal's limits and precision. Never interpret 1.234 as 1,234 ₽.
  try {
    return parseMoney(text);
  } catch {
    return undefined;
  }
}

export function decisionInputs(journal: Journal, date = today()) {
  const view = project(journal, date.slice(0, 7), date);
  const open = view.list.filter((p) => !p.archived);
  const accounts = open
    .filter((p) => p.kind === "account")
    .map((p) => {
      const accessible = Math.min(
        p.balance,
        p.available ?? (p.type === "Вклад" ? 0 : p.balance),
      );
      return { name: p.name, accessible, locked: p.balance - accessible };
    });
  return {
    date,
    accounts,
    debts: open
      .filter((p) => p.kind === "debt" && (p.balance || p.accrued))
      .map((p) => ({ name: p.name, payment: p.payment })),
    goals: journal.goals.map((g) => ({
      name: g.name,
      gap: Math.max(0, g.target - goalProgress(g, view.items, date).saved),
    })),
    investments: open
      .filter((p) => p.kind === "asset" && p.type === "Инвестиции")
      .map((p) => ({ name: p.name, amount: p.balance })),
  };
}

export const sum22 = (v: number[]) => v.reduce((n, x) => n + x, 0);
const whole = (v: number) => Number.isSafeInteger(v) && v >= 0;
const validDate = (s: string) =>
  /^\d{4}-\d{2}-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export function availableBy(
  rows: { date: string; amount: number }[],
  date: string,
  need: number,
) {
  if (
    !validDate(date) ||
    !whole(need) ||
    !need ||
    !rows.length ||
    rows.some((x) => !validDate(x.date) || !whole(x.amount))
  )
    return;
  let found = "",
    running = 0;
  const calendar = [...new Set(rows.map((r) => r.date))].sort().map((dt) => {
    const unlocked = sum22(
      rows.filter((r) => r.date === dt).map((r) => r.amount),
    );
    running += unlocked;
    if (!found && running >= need) found = dt;
    return { date: dt, unlocked, running };
  });
  if (!whole(running)) return;
  const available = calendar.reduce(
    (v, row) => (row.date <= date ? row.running : v),
    0,
  );
  return { available, gap: available - need, found, calendar, total: running };
}
export function nextUse(
  monthly: number,
  months: number,
  reserveGap: number,
  goalGap: number,
  firstGoal: boolean,
) {
  const total = monthly * months;
  if (![monthly, months, reserveGap, goalGap, total].every(whole) || !total)
    return;
  const primary = Math.min(firstGoal ? goalGap : reserveGap, total);
  const secondary = Math.min(firstGoal ? reserveGap : goalGap, total - primary);
  const reserve = firstGoal ? secondary : primary,
    goal = firstGoal ? primary : secondary;
  return { total, reserve, goal, remainder: total - reserve - goal };
}
export function debitPlan(
  rows: { balance: number; floor: number }[],
  need: number,
) {
  if (
    !rows.length ||
    !whole(need) ||
    !need ||
    rows.some(
      (r) => !whole(r.balance) || !whole(r.floor) || r.floor > r.balance,
    )
  )
    return;
  let left = need;
  const draws = rows.map(({ balance, floor }) => {
    const debit = Math.min(balance - floor, left);
    left -= debit;
    return { debit, after: balance - debit };
  });
  return { draws, left, covered: need - left };
}
export function tariff(
  volume: number,
  base: number,
  rate: number,
  newBase: number,
  newRate: number,
  setup: number,
  months: number,
) {
  if (
    ![volume, base, rate, newBase, newRate, setup, months].every(whole) ||
    Math.max(rate, newRate) > 10000 ||
    months < 1
  )
    return;
  const fee = (r: number) =>
    Number((BigInt(volume) * BigInt(r) + 5000n) / 10000n);
  const current = base + fee(rate),
    next = newBase + fee(newRate),
    saving = current - next;
  if (!whole(current) || !whole(next)) return;
  const net = Number(BigInt(months) * BigInt(saving) - BigInt(setup));
  if (!Number.isSafeInteger(net)) return;
  const breakEven =
    saving > 0
      ? Number((BigInt(setup) + BigInt(saving) - 1n) / BigInt(saving))
      : null;
  return { current, next, saving, net, breakEven };
}
/** Buy-only rebalancing. Integer arithmetic avoids creating money on ties. */
export function addOnly(values: number[], targets: number[], fresh: number) {
  if (
    !values.length ||
    targets.length !== values.length ||
    !whole(fresh) ||
    fresh === 0 ||
    ![...values, ...targets].every(whole) ||
    sum22(targets) !== 10000
  )
    return;
  const before = sum22(values),
    after = before + fresh;
  if (!whole(after)) return;
  const total = BigInt(after),
    funds = BigInt(fresh);
  const gaps = values.map((n, j) => {
    const raw = total * BigInt(targets[j]) - BigInt(n) * 10000n;
    return raw > 0n ? raw : 0n;
  });
  const deficits = gaps.reduce((n, v) => n + v, 0n);
  const buys = gaps.map((d) => Number((funds * d) / deficits));
  const order = gaps
    .map((g, i) => ({ i, mod: (funds * g) % deficits }))
    .sort((a, b) => (a.mod > b.mod ? -1 : a.mod < b.mod ? 1 : a.i - b.i));
  const rest = fresh - sum22(buys);
  for (let j = 0; j < rest; j++) buys[order[j].i]++;
  const result = values.map((n, i) => n + buys[i]);
  const dist = (x: number[], base: number) =>
    base === 0
      ? null
      : sum22(x.map((v, i) => Math.abs((v / base) * 100 - targets[i] / 100))) /
        2;
  return {
    before,
    after,
    buys,
    result,
    from: dist(values, before),
    to: dist(result, after)!,
  };
}
