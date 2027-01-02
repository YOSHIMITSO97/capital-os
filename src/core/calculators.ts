import { debtSchedule } from "./agreement";
import { linkedFacts } from "./events";
import { sum, type Balance, type Journal } from "./journal";
import { clampedDate, contracted } from "./schedule";
import { monthAt } from "./time";

function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw RangeError(message);
}
function money(...values: number[]) {
  check(
    values.every((v) => Number.isSafeInteger(v) && v >= 0),
    "Проверьте суммы в рублях",
  );
}
function rateCheck(rate: number) {
  check(
    Number.isSafeInteger(rate) && rate >= 0 && rate <= 100000,
    "Укажите годовую ставку от 0 до 1 000% с точностью до сотых",
  );
}
function horizon(term: number) {
  check(
    Number.isSafeInteger(term) && term > 0 && term <= 600,
    "Укажите от 1 до 600 целых месяцев",
  );
}

// Monthly investment proceeds are rounded once, before the end-of-month deposit.
// The same operation is used by the direct and inverse calculators.
function nextBalance(value: bigint, rate: bigint, monthly: bigint) {
  return value + (value * rate + 60000n) / 120000n + monthly;
}
type Replacement = { month: number; amount: number };
function validateReplacement(r: Replacement | undefined, months: number) {
  if (!r) return;
  money(r.amount);
  check(
    Number.isSafeInteger(r.month) && r.month >= 1 && r.month <= months,
    "Укажите номер взноса в пределах расчёта",
  );
}
export function accumulation(
  initial: number,
  monthly: number,
  rate: number,
  months: number,
  target?: number,
  replacement?: Replacement,
) {
  rateCheck(rate);
  horizon(months);
  money(initial, monthly, target ?? 0);
  validateReplacement(replacement, months);
  const values = [initial];
  let principal = initial;
  let lastContribution = 0;
  for (let i = 0; i < months; i++) {
    const current = values[i];
    if (target !== undefined && current >= target) break;
    const contribution =
      replacement?.month === i + 1 ? replacement.amount : monthly;
    const before = nextBalance(BigInt(current), BigInt(rate), 0n);
    lastContribution =
      target === undefined
        ? contribution
        : Math.min(contribution, Math.max(0, target - Number(before)));
    const value = Number(before + BigInt(lastContribution));
    check(
      Number.isSafeInteger(value),
      "Итог превысил точность расчёта. Уменьшите срок или сумму.",
    );
    values.push(value);
    principal = sum([principal, lastContribution]);
  }
  const total = values.at(-1)!;
  return {
    values,
    principal,
    total,
    interest: total - principal,
    months: values.length - 1,
    reached: target === undefined || total >= target,
    monthly,
    lastContribution,
  };
}

export function targetDeposit(
  initial: number,
  target: number,
  rate: number,
  months: number,
  replacement?: Replacement,
) {
  money(initial, target);
  validateReplacement(replacement, months);
  rateCheck(rate);
  horizon(months);
  check(target > 0, "Укажите сумму цели");
  const enough = (amount: bigint) => {
    let value = BigInt(initial);
    for (let i = 0; i < months && value < target; i++)
      value = nextBalance(
        value,
        BigInt(rate),
        replacement?.month === i + 1 ? BigInt(replacement.amount) : amount,
      );
    return value >= target;
  };
  let lo = 0n,
    hi = BigInt(Math.max(0, target - initial));
  check(
    enough(hi),
    "Взнос для сравнения недостаточен. Увеличьте его или продлите срок.",
  );
  while (lo < hi) {
    const mid = (hi + lo) / 2n;
    if (enough(mid)) hi = mid;
    else lo = mid + 1n;
  }
  return accumulation(initial, Number(lo), rate, months, target, replacement);
}

export type ScheduleEntry = {
  date: string;
  principal: number;
  interest: number;
  fee: number;
  fine: number;
};
export type ScenarioDebt = { debt: Balance; entries?: ScheduleEntry[] };

// A manual plan is usable only as a complete, outstanding schedule. Never
// silently combine its instalments with inferred payments on the same debt.
export function manualSchedule(j: Journal, key: string, asOf: string) {
  const result: ScheduleEntry[] = [];
  for (const o of j.ops) {
    if (!o.plan || o.void || o.kind !== "payment" || o.to !== key) continue;
    if (o.regular) {
      if (!o.until || o.until >= asOf.slice(0, 7))
        throw Error("Для сравнения введите индивидуальный график по датам");
      continue;
    }
    const p = contracted(o, o.date.slice(0, 7))[0];
    if (!p || p.state !== "active" || p.date < asOf) continue;
    const facts = linkedFacts(j, p, asOf);
    const rest = (k: "amount" | "interest" | "fee" | "fine") =>
      Math.max(0, p[k] - sum(facts.map((f) => f[k])));
    const row = {
      date: p.date,
      principal: rest("amount"),
      interest: rest("interest"),
      fee: rest("fee"),
      fine: rest("fine"),
    };
    if (row.principal || row.interest || row.fee || row.fine) result.push(row);
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

function proportional(value: number, part: number, total: number) {
  return total
    ? Number(
        (BigInt(value) * BigInt(part) + BigInt(total) / 2n) / BigInt(total),
      )
    : 0;
}

function schedule(
  s: ScenarioDebt,
  asOf: string,
  extra: number,
  reduce: boolean,
) {
  const { debt: d, entries } = s;
  if (!entries?.length) {
    check(
      d.contract?.scheme !== "other",
      "Заполните индивидуальный график в расчёте",
    );
    // A card estimate uses the quoted fixed amount only, never the limit.
    const modeled = d.type === "Кредитная карта" ? { ...d, type: "Кредит" } : d;
    return debtSchedule(modeled, asOf, extra, reduce).rows.map((r) => ({
      ...r,
      fee: 0,
      fine: 0,
    }));
  }
  check(
    sum(entries.map((r) => r.principal)) === d.balance,
    "Сумма основного долга по графику должна совпадать с остатком",
  );
  check(
    sum(entries.map((r) => r.interest)) >= d.accrued,
    "Включите в график уже начисленные проценты",
  );
  let previous = asOf;
  let original = d.balance;
  let remaining = original - extra;
  let accrued = d.accrued;
  return entries
    .map((r) => {
      money(r.principal, r.interest, r.fee, r.fine);
      check(
        validDay(r.date) && r.date >= previous,
        "Проверьте даты графика и их порядок",
      );
      previous = r.date;
      const principal = reduce
        ? remaining -
          proportional(d.balance - extra, original - r.principal, d.balance)
        : Math.min(remaining, r.principal);
      const due = Math.min(r.interest, accrued);
      accrued -= due;
      const charge = extra
        ? sum([due, proportional(r.interest - due, remaining, original)])
        : r.interest;
      const open = remaining > 0 || !extra || due > 0;
      const fee = open ? r.fee : 0,
        fine = open ? r.fine : 0;
      const payment = sum([charge, principal, fee, fine]);
      remaining -= principal;
      original -= r.principal;
      return {
        date: r.date,
        payment,
        charge,
        principal,
        fee,
        fine,
        balance: remaining,
      };
    })
    .filter((r) => r.payment > 0);
}

function validDay(s: string) {
  return (
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
export const strategies = {
  original: "Действующий график",
  term: "Сократить срок",
  payment: "Уменьшить платёж",
  rate: "Высокая ставка",
  small: "Небольшие долги",
  mixed: "Комбинированная",
  placement: "Разместить средства",
};
type Method = keyof typeof strategies;
export type Costs = {
  fee: number;
  fine: number;
  other: number;
  yieldRate: number;
};

function allocate(input: ScenarioDebt[], amount: number, method: Method) {
  const allocations = new Map<string, number>();
  function tranche(budget: number, rule: "small" | "rate") {
    const balance = (d: Balance) => d.balance - (allocations.get(d.key) ?? 0);
    const sorted = input
      .map((x) => x.debt)
      .sort((a, b) =>
        rule === "small"
          ? balance(a) - balance(b) || b.rate - a.rate
          : b.rate - a.rate || balance(a) - balance(b),
      );
    for (const d of sorted) {
      const value = Math.min(budget, balance(d));
      if (!value) continue;
      allocations.set(d.key, (allocations.get(d.key) ?? 0) + value);
      budget -= value;
    }
  }
  if (method === "mixed") {
    const half = Math.floor(amount / 2);
    tranche(half, "small");
    tranche(amount - half, "rate");
  } else tranche(amount, method === "small" ? "small" : "rate");
  return allocations;
}

const monthIndex = (s: string) =>
  Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
// End-of-month anniversaries follow the same clamping as loan due days.
export function fullPeriods(from: string, to: string) {
  check(validDay(from) && validDay(to), "Проверьте даты");
  const anniversary = clampedDate(to.slice(0, 7), Number(from.slice(-2)));
  return Math.max(
    0,
    monthIndex(to) - monthIndex(from) - (to < anniversary ? 1 : 0),
  );
}
function simulate(
  input: ScenarioDebt[],
  amount: number,
  asOf: string,
  costs: Costs,
  method: Method,
) {
  const early = method !== "original" && method !== "placement" && amount > 0;
  const allocations = allocate(input, early ? amount : 0, method);
  const opening = sum(input.map((x) => x.debt.balance));
  const rows = input
    .flatMap((s) =>
      schedule(
        s,
        asOf,
        allocations.get(s.debt.key) ?? 0,
        method === "payment" && allocations.has(s.debt.key),
      ).map((r) => ({ ...r, name: s.debt.name })),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
  const interest = sum(rows.map((r) => r.charge));
  const fees = sum([early ? costs.fee : 0, ...rows.map((r) => r.fee)]);
  const fines = sum([early ? costs.fine : 0, ...rows.map((r) => r.fine)]);
  const outlay = early ? sum([amount, costs.fee, costs.fine, costs.other]) : 0;
  const total = sum([outlay, ...rows.map((r) => r.payment)]);
  const lastDate = rows.at(-1)?.date ?? asOf;
  const periods = monthIndex(lastDate) - monthIndex(asOf);
  check(periods <= 600, "Горизонт сравнения — до 600 месяцев");
  const months = Array.from({ length: periods + 1 }, (_, i) => ({
    month: monthAt(asOf.slice(0, 7), i),
    payment: 0,
    principal: 0,
  }));
  for (const r of rows) {
    const m = months[monthIndex(r.date) - monthIndex(asOf)];
    m.payment = sum([m.payment, r.payment]);
    m.principal = sum([m.principal, r.principal]);
  }
  let balance = opening - (early ? amount : 0);
  const curve = [opening, ...months.map((m) => (balance -= m.principal))];
  check(balance === 0, "График не закрывает основной долг");
  return {
    method,
    opening,
    allocations,
    rows,
    months,
    curve,
    total,
    interest,
    fees,
    fines,
    outlay,
    lastDate,
  };
}

export function compareDebts(
  input: ScenarioDebt[],
  amount: number,
  asOf: string,
  costs: Costs,
) {
  money(amount, costs.fee, costs.fine, costs.other);
  rateCheck(costs.yieldRate);
  check(validDay(asOf), "Проверьте дату расчёта");
  check(
    input.length > 0 &&
      new Set(input.map((x) => x.debt.key)).size === input.length,
    "Выберите долги для сравнения",
  );
  for (const { debt: d, entries } of input) {
    money(d.balance, d.payment, d.accrued);
    rateCheck(d.rate);
    check(
      !d.missingRate && d.balance > 0,
      "Укажите основной долг и ставку. Для беспроцентного займа введите 0.",
    );
    if (!validDay(d.due))
      check(entries?.length, "Укажите дату следующего взноса");
  }
  check(
    amount <= sum(input.map((x) => x.debt.balance)),
    "Сумма превышает основной долг",
  );
  const original = simulate(input, amount, asOf, costs, "original");
  const firstPayment = original.months.findIndex((m) => m.payment > 0);
  const methods: Method[] =
    input.length === 1
      ? ["term", "payment", "placement"]
      : ["rate", "small", "mixed", "payment", "placement"];
  // Recast over the *remaining* number of instalments from the reference
  // schedule. A stale original term must not extend an existing loan.
  const recast = input.map((s) =>
    s.entries?.length || s.debt.contract?.scheme === "principal"
      ? s
      : { ...s, debt: { ...s.debt, term: schedule(s, asOf, 0, false).length } },
  );
  const variants = methods.map((method) => {
    const alt = simulate(
      method === "payment" ? recast : input,
      amount,
      asOf,
      costs,
      method,
    );
    const placement = method === "placement" ? amount : 0;
    const fullMonths = fullPeriods(asOf, original.lastDate);
    const earnings =
      placement && fullMonths
        ? accumulation(placement, 0, costs.yieldRate, fullMonths).interest
        : 0;
    const flow = original.months.map((m, i) => ({
      month: m.month,
      change: sum([m.payment, -(alt.months[i]?.payment ?? 0)]),
    }));
    const wealth = sum([original.total, -alt.total, earnings]);
    const paymentChange = 0 - (flow[firstPayment]?.change ?? 0);
    const todayDelta = sum([
      -alt.outlay,
      -placement,
      ...original.rows.filter((r) => r.date === asOf).map((r) => r.payment),
      ...alt.rows.filter((r) => r.date === asOf).map((r) => -r.payment),
    ]);
    return {
      ...alt,
      interestSaved: original.interest - alt.interest,
      earnings,
      wealth,
      flow,
      todayDelta,
      paymentChange,
    };
  });
  return { original, variants };
}
