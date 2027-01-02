import {validatePaymentEdit} from "./events";
import { dueInMonth, validEvent } from "./schedule";
import {checkValuation,checkInvestment} from "./assetDetails";
import {units,formatUnits,validInstrument,proportional} from "./instruments";
import type { Reward } from "./questRewards";
import type { Revision } from "./quests";
import { summarize, type Book, type Item, movements } from "./ledger";
import { today, monthAt } from "./time";
export const types = {
  ...movements,
  borrow: "Получение кредита",
  refund: "Возврат расхода",
  add: "Корректировка +",
  subtract: "Корректировка −",
  accrue: "Начисление процентов",
  value: "Переоценка",
  buy: "Покупка актива",
  sell: "Продажа актива",
} as const;
export const classes = {
  account: [
    "Банковский счёт",
    "Дебетовая карта",
    "Наличные",
    "Накопительный счёт",
    "Вклад",
    "Другой счёт",
  ],
  asset: ["Инвестиции", "Недвижимость", "Иной актив"],
  debt: ["Кредит", "Кредитная карта", "Рассрочка", "Ипотека", "Личный долг", "Беспроцентный заём", "Прочий долг"],
};
export type Position = Item & {
  contract?: import("./agreement").DebtAgreement;
  // Statement terms, never part of personal funds or a source of realised income.
  cardTerms?: { limit?: number; graceEnd?: string; graceAmount?: number; asOf: string };
  missingRate?: boolean;
  instrument?:string;
  customInstrument?:import("./instruments").Instrument;
  valuation?:import("./assetDetails").Valuation;
  quantity?:string;
  type: string;
  date: string;
  archived: boolean;
  available?: number;
  rate: number;
  due: string;
  payment: number;
  term: number;
};
export type Operation = {
  shift?: import("./schedule").Shift;
  interval?: 1|3|6|12;
  event?: import("./schedule").EventRule;
  until?: string;
  payroll?: import("./payroll").Payroll;
  id: string;
  date: string;
  kind: keyof typeof types;
  from: string;
  to: string;
  amount: number;
  interest: number;
  fee: number;
  fine: number;
  bookValue?: number;
  investment?:import("./assetDetails").InvestmentDetail;
  quantity?:string;
  category: string;
  note: string;
  plan: boolean;
  planId?: string;
  regular: boolean;
  early: boolean;
  void: boolean;
};
export type Goal = {
  id: string;
  name: string;
  target: number;
  due: string;
  linked: string;
  saved: number;
};
export type Limit = { month: string; category: string; amount: number; annual?: boolean; carry?: boolean };
export type Journal = {
  capture?: import("../capture/model").CaptureStore;
  signature?: import("../signature/preferences").Preferences;
  version: 3;
  questRewards?: readonly Reward[];
  questRevisions?: readonly Revision[];
  items: Position[];
  ops: Operation[];
  history: Operation[];
  goals: Goal[];
  limits: Limit[];
  legacy?: Book;
};
export function blank(): Journal {
  return { version: 3, items: [], ops: [], history: [], goals: [], limits: [] };
}
export const defaults = {
  interest: 0,
  fee: 0,
  fine: 0,
  category: "Прочее",
  note: "",
  regular: false,
  plan: false,
  early: false,
  void: false,
};
export function migrate(book: Book) {
  const report = summarize(book);
  const j = blank();
  j.legacy = book;
  const first = book.entries.map((e) => e.date).sort()[0] ?? today();
  for (const { kind, key, name, opening } of report.items.values())
    j.items.push({
      kind,
      key,
      name,
      opening,
      type: classes[kind][0],
      date: first,
      rate: 0,
      due: "",
      payment: 0,
      term: 0,
      archived: false,
    });
  for (const e of book.entries)
    if ("from" in e) j.ops.push({ ...defaults, ...e });
  const state = project(j);
  if (
    state.wealth !== report.wealth ||
    [...report.items].some(
      ([key, p]) => state.items.get(key)?.balance !== p.balance,
    )
  )
    throw Error("Остатки не совпали");
  return j;
}
function assert(x: unknown, msg = "Проверьте журнал и реквизиты"): asserts x {
  if (!x) throw Error(msg);
}
const label = (s: string) =>
  typeof s === "string" && s.trim().length > 0 && s.length <= 100;
const validDate = (s: string) =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  new Date(s).toISOString().slice(0, 10) === s;
function safe(n: number) {
  assert(Number.isSafeInteger(n), "Превышен лимит суммы");
  return n;
}
const amount = (n: number) => safe(n) >= 0;
export const sum = (values: number[]) =>
  values.reduce((s, n) => safe(s + n), 0);
// Only cash costs enter the expense budget. Interest recorded as due
// changes debt, not spending, until the corresponding payment is posted.
export function postedExpense(o: Operation) {
  if (o.plan || o.void) return 0;
  if (o.kind === "expense") return o.amount;
  if (o.kind === "refund") return -o.amount;
  return o.kind === "payment" ? sum([o.interest, o.fee, o.fine]) : 0;
}

export type Balance = Position & { balance: number; accrued: number; scheduledDay?: number; statementDue?: string };
export function project(
  j: Journal,
  month = today().slice(0, 7),
  cutoff = "9999-12-31",
  timeline?: {dates: readonly string[], emit: (date: string, balances: readonly Balance[]) => void},
) {
  assert(
    j.version === 3 &&
      [j.items, j.ops, j.history, j.goals, j.limits].every(Array.isArray),
  );
  const ids = new Set<string>();
  function unique(value: string) {
    assert(label(value) && !ids.has(value), "Повтор идентификатора");
    ids.add(value);
  }
  const items = new Map<string, Balance>();
  const catalogIds=new Set<string>();
  for (const p of j.items) {
    unique(p.key);
    assert(validInstrument(p.instrument,p.customInstrument),"Проверьте код инструмента");
    assert(p.valuation===undefined||(p.kind==="asset"&&checkValuation(p.valuation,p.instrument,p.quantity,p.opening)),"Проверьте источник и оценку актива");
    if(p.instrument!==undefined){
      assert(p.kind==="asset" && p.type==="Инвестиции" && !catalogIds.has(p.instrument),"Позиция уже существует или недоступна");
      catalogIds.add(p.instrument);
      assert(units(p.instrument,p.quantity??"")>0n || p.opening===0,"Проверьте начальное количество");
    }else assert(p.quantity===undefined);
    assert(
      Object.hasOwn(classes, p.kind) &&
        classes[p.kind].includes(p.type) &&
        label(p.name) &&
        validDate(p.date) &&
        amount(p.opening) &&
        (p.available === undefined ||
          (p.kind === "account" && amount(p.available))) &&
        amount(p.rate) &&
        p.rate <= 100000 &&
        amount(p.payment) &&
        amount(p.term) &&
        typeof p.archived === "boolean" &&
        (!p.due || validDate(p.due)),
    );
    if (p.contract) {
      const t=p.contract;
      assert(p.kind==="debt" && [t.original,t.initialInterest,t.usedLimit,t.ownFunds,t.spendable,t.graceDays,t.insurance,t.fees]
        .every(v=>v===undefined||amount(v)) && [t.fullCost,t.purchaseRate,t.cashRate].every(v=>v===undefined||(amount(v)&&v<=100000)) &&
        [t.issued,t.statementStart,t.statementEnd,t.paymentStart,t.graceStart,t.changed,t.holidayUntil].every(v=>v===undefined||validDate(v)) &&
        [t.policy,t.scheme,t.cashTerms,t.exclusions,t.refinanced].every(v=>v===undefined||(typeof v==="string"&&v.length<=500)),
        "Проверьте реквизиты договора");
      assert(!t.statementStart||!t.statementEnd||t.statementStart<=t.statementEnd,"Проверьте расчётный период");
      assert(!t.paymentStart||!p.due||t.paymentStart<=p.due,"Проверьте платёжный период");
      assert(!t.graceStart||!p.cardTerms?.graceEnd||t.graceStart<=p.cardTerms.graceEnd,"Проверьте льготный период");
      assert(!t.holidayUntil||!p.due||p.due>t.holidayUntil,"Укажите первый платёж после каникул");
    }
    if (p.cardTerms) {
      const t=p.cardTerms
      assert(p.kind==="debt" && p.type==="Кредитная карта" && validDate(t.asOf) &&
        (t.graceEnd===undefined||validDate(t.graceEnd)) &&
        (t.limit===undefined||amount(t.limit)) && (t.graceAmount===undefined||amount(t.graceAmount)),
        "Проверьте параметры кредитной карты")
    }
    items.set(p.key, {
      ...p,
      balance: p.date <= cutoff ? p.opening : 0,
      ...(p.instrument && p.date > cutoff ? { quantity: "0" } : {}),
      accrued: p.date <= cutoff ? (p.contract?.initialInterest ?? 0) : 0,
    });
  }
  for (const g of j.goals) {
    unique(g.id);
    assert(
      label(g.name) &&
        amount(g.target) &&
        g.target > 0 &&
        amount(g.saved) &&
        validDate(g.due) &&
        (!g.linked ||
          ["account", "asset"].includes(items.get(g.linked)?.kind ?? "")),
    );
  }
  for (const l of j.limits) {
    assert(
      validDate(l.month + "-01") &&
        amount(l.amount) &&
        (l.annual === undefined || typeof l.annual === "boolean") &&
        (l.carry === undefined || typeof l.carry === "boolean") &&
        (l.category === "" || label(l.category)),
    );
    unique("budget:" + l.month + ":" + l.category);
  }
  const breakdown = new Map<string, number>();
  const saleConflicts = new Map<string, number>();
  let income = 0,
    expenses = 0,
    principal = 0,
    borrowed = 0,
    plannedIncome = 0,
    plannedExpense = 0,
    investments = 0,
    adjustments = 0;
  // Observe only completed days. Use the same ledger pass for the header
  // as for balances. A later account must not leak into an earlier date.
  let sample = 0;
  function flush(until: string) {
    if (!timeline) return;
    while (sample < timeline.dates.length && timeline.dates[sample] < until) {
      const day = timeline.dates[sample++];
      if (day > cutoff) return;
      timeline.emit(day, [...items.values()].filter(p => p.date <= day).map(p=>({...p})));
    }
  }
  const trades=new Map<string,Operation>();
  for (const op of [...j.ops].sort((a, b) => a.date.localeCompare(b.date))) {
    unique(op.id);
    const { kind, from, to, date } = op;
    assert(
      Object.hasOwn(types, kind) &&
        validDate(date) &&
        label(op.category) &&
        typeof op.note === "string" &&
        op.note.length <= 500 &&
        [op.plan, op.regular, op.void, op.early].every(
          (x) => typeof x === "boolean",
        ),
    );
    assert([op.amount, op.interest, op.fee, op.fine].every(amount));
    const charges = sum([op.interest, op.fee, op.fine]);
    const total = sum([op.amount, charges]);
    assert(
      (total > 0 || kind === "value") && (!charges || kind === "payment"),
      "Проверьте сумму",
    );
    const a = items.get(from),
      b = items.get(to);
    assert(
      a &&
        a.kind ===
          (kind === "value"
            ? "asset"
            : kind === "accrue"
              ? "debt"
              : "account") &&
        a.date <= date,
      "Проверьте источник и дату открытия",
    );
    if (kind === "sell")
      assert(
        op.bookValue !== undefined && amount(op.bookValue) && (op.bookValue > 0 || !!b?.instrument),
        "Укажите стоимость выбывающей части до продажи",
      );
    else assert(op.bookValue === undefined);
    if (kind === "buy" || kind === "sell")
      assert(
        b?.kind === "asset" && b.date <= date,
        "Выберите актив и проверьте дату",
      );
    else if (kind === "transfer" || kind === "payment" || kind === "borrow")
      assert(
        b &&
          a !== b &&
          b.kind === (kind === "transfer" ? "account" : "debt") &&
          b.date <= date,
        "Выберите правильный счёт или долг",
      );
    else assert(to === "");
    if (op.event !== undefined) assert(op.plan && validEvent(op.event,validDate,a.date,op.date),"Проверьте исключения графика");
    if (op.void) continue;
    if(!op.plan&&(kind==="buy"||kind==="sell"))trades.set(op.id,op);
    if(op.investment?.tradeId!==undefined){
      const trade=trades.get(op.investment.tradeId);
      assert(trade&&!op.plan&&trade.date===date&&trade.from===from&&trade.to===op.investment.assetId,"Проверьте связь расхода со сделкой");
    }
    if(op.investment!==undefined&&op.date<=cutoff)assert(checkInvestment(op,items),"Проверьте оценку, источник и инструмент");
    if (op.plan) {
      assert((op.shift===undefined||["none","earlier","later"].includes(op.shift)) &&
        (op.interval===undefined||[1,3,6,12].includes(op.interval)) &&
        (op.until===undefined||(validDate(op.until+"-01") && op.until>=date.slice(0,7))),
        "Проверьте параметры повторения");
      if (op.payroll) assert(label(op.payroll.employer)&&amount(op.payroll.monthly)&&
        (op.payroll.starts===undefined||validDate(op.payroll.starts))&&
        (op.payroll.settlementOffset===undefined||op.payroll.settlementOffset===1)&&
        [op.payroll.before,op.payroll.withheld,op.payroll.accrued,op.payroll.worked,op.payroll.norm].every(n=>n===undefined||amount(n)),
        "Проверьте начисления");
      for (const instance of dueInMonth(op,month,a.date)) {
        if (kind === "income") plannedIncome = safe(plannedIncome + instance.amount);
        if (kind === "expense") plannedExpense = safe(plannedExpense + instance.amount);
      }
      continue;
    }
    if (date > cutoff) continue;
    if (timeline) flush(date);
    if (kind === "value") {
      if(a.instrument)assert(units(a.instrument,a.quantity!)>0n||!total,"Нет единиц для оценки");
      a.balance = total;
      continue;
    }
    if (kind === "accrue") {
      a.accrued = safe(a.accrued + total);
      continue;
    }
    const sign = ["income", "borrow", "refund", "add", "sell"].includes(kind)
      ? 1
      : -1;
    a.balance = safe(a.balance + sign * total);
    assert(
      a.balance >= 0,
      "Недостаточно средств на " + date.split("-").reverse().join("."),
    );
    if (kind === "buy" || kind === "sell") {
      const before = b!.balance;
      b!.balance = safe(before + (kind === "buy" ? total : -op.bookValue!));
      assert(b!.balance >= 0, "Списание превышает оценку актива");
      if(b!.instrument){
        const id=b!.instrument, n=units(id,op.quantity??"");
        assert(n>0n,"Укажите количество");
        const held = units(id,b!.quantity!);
        const left=held+(kind==="buy"?n:-n);
        assert(left>=0n,"Недостаточно единиц для продажи");
        assert(left!==0n||b!.balance===0,"При полной продаже спишите всю оценку");
        if (kind === "sell") {
          const expected = proportional(before, n, held);
          if (expected !== op.bookValue) saleConflicts.set(op.id, expected);
        }
        b!.quantity=formatUnits(left);
      }
      if (date.startsWith(month))
        investments = safe(investments + sign * total);
    }
    if (kind === "transfer" || kind === "borrow")
      b!.balance = safe(b!.balance + total);
    if (kind === "payment") {
      b!.balance -= op.amount;
      assert(b!.balance >= 0, "Платёж превышает основной долг");
      b!.accrued = Math.max(0, b!.accrued - op.interest);
    }
    if (!date.startsWith(month)) continue;
    if (kind === "income") income = safe(income + total);
    if (kind === "borrow") borrowed = safe(borrowed + total);
    if (kind === "payment") principal = safe(principal + op.amount);
    if (kind === "add" || kind === "subtract")
      adjustments = safe(adjustments + sign * total);
    const cost = postedExpense(op);
    expenses = safe(expenses + cost);
    if (cost)
      breakdown.set(
        op.category,
        safe((breakdown.get(op.category) ?? 0) + cost),
      );
  }
  if (timeline) flush("9999-12-32");
  const list = [...items.values()].filter((p) => p.date <= cutoff);
  const debts = list.filter((p) => p.kind === "debt");
  const assets = sum(
    list.filter((p) => p.kind !== "debt").map((p) => p.balance),
  );
  const debt = sum(debts.map((p) => safe(p.balance + p.accrued)));
  const liquid = sum(
    list
      .filter((p) => p.kind === "account")
      .map((p) =>
        Math.min(
          p.balance,
          p.available ?? (p.type === "Вклад" ? 0 : p.balance),
        ),
      ),
  );
  const monthly = sum(
    debts.filter((p) => p.balance || p.accrued).map((p) => p.payment),
  );
  const free = sum([income, -expenses, -principal]);
  return {
    items,
    list,
    debts,
    assets,
    debt,
    liquid,
    monthly,
    wealth: assets - debt,
    breakdown,
    saleConflicts,
    income,
    expenses,
    principal,
    borrowed,
    adjustments,
    plannedIncome,
    plannedExpense,
    free,
    investments,
    flow: sum([free, borrowed, investments]),
  };
}
// Never rewrite a historical sale on read. Reject new inconsistent sales
// and earlier edits which invalidate a later proportional disposal.
export function validateEdit(next: Journal, previous: Journal) {
  const { saleConflicts, list } = project(next);
  validatePaymentEdit(next, previous);
  // A sum of individually valid lots may no longer fit the quantity
  // parser. Do not write a position that cannot be traded again.
  for (const asset of list) {
    if (asset.instrument && asset.quantity && asset.quantity.split(",")[0].length > 14) {
      const prior = project(previous).items.get(asset.key);
      assert(prior?.quantity === asset.quantity, "Превышено допустимое количество инструмента");
    }
  }
  if (!saleConflicts.size) return;
  const before = project(previous).saleConflicts;
  const original = new Map(previous.ops.map(o => [o.id, o]));
  for (const o of next.ops) {
    if (!saleConflicts.has(o.id)) continue;
    const prior = original.get(o.id);
    if (!prior || before.get(o.id) !== saleConflicts.get(o.id) ||
        prior.bookValue !== o.bookValue || prior.date !== o.date ||
        prior.quantity !== o.quantity || prior.to !== o.to)
      throw Error("После изменения не совпадает оценка проданной части. Проверьте сумму списания и предыдущие сделки.");
  }
}

export function goalProgress(
  g: Goal,
  items: Map<string, Balance>,
  now = today(),
) {
  const saved = g.linked ? items.get(g.linked)!.balance : g.saved;
  const left = Math.max(0, g.target - saved);
  const months = Math.max(
    1,
    (+g.due.slice(0, 4) - +now.slice(0, 4)) * 12 +
      +g.due.slice(5, 7) -
      +now.slice(5, 7) +
      1,
  );
  return {
    saved,
    months: left && g.due >= now ? months : 0,
    first: left && g.due >= now ? now : null,
    pace:
      g.due < now
        ? 0
        : Number((BigInt(left) + BigInt(months - 1)) / BigInt(months)),
    status: !left ? "Достигнута" : g.due < now ? "Срок прошёл" : "В работе",
  };
}
// Monthly nominal APR in basis points. Round half up to kopecks.
export function forecast(
  input: Balance[],
  extra: number,
  order: "rate" | "small" | readonly string[],
  start = today().slice(0, 7),
  once = 0,
  mode: "term" | "payment" | "original" | "once" = "term",
  maxMonths = 600,
) {
  assert(amount(extra) && amount(once));
  const debts = input
    .filter((x) => x.balance || x.accrued)
    .map((x) => ({ ...x }));
  assert(!debts.some(d=>d.missingRate), "Для расчёта укажите ставку. При беспроцентном долге введите 0.")
  const rank = typeof order === "string" ? null : new Map(order.map((id,i)=>[id,i]));
  const opening = sum(debts.map((d) => safe(d.balance + d.accrued)));
  const closed: string[] = [];
  const now = today();
  const first = (d: Balance) =>
    d.due && d.due.slice(0, 7) >= start
      ? start === now.slice(0, 7) && d.due < now
        ? now
        : d.due
      : monthAt(start, 1) + "-01";
  const firstDate = debts.map(first).sort()[0];
  let total = 0,
    lastDate = "",
    firstPaid = "";
  let cost = 0,
    months = 0;
  const schedule: {
    month: string;
    debt: number;
    interest: number;
    paid: number;
    payments: { date: string; amount: number }[];
    estimatedCards: string[];
    extraPayments: { key: string; name: string; amount: number }[];
  }[] = [];
  function pay(d: Balance, cash: number) {
    const paid = Math.min(cash, safe(d.balance + d.accrued));
    const i = Math.min(paid, d.accrued);
    d.accrued -= i;
    d.balance -= paid - i;
    return paid;
  }
  while (
    debts.some((d) => d.balance || d.accrued) &&
    months < Math.min(maxMonths, 600)
  ) {
    const month = monthAt(firstDate.slice(0, 7), months);
    const active = debts.filter((d) => first(d).slice(0, 7) <= month);
    // A card statement fixes only its own period. Reusing the quoted
    // instalment in simulations does not make it a confirmed minimum.
    const estimatedCards = active.filter(d => d.type === "Кредитная карта" &&
      (d.balance || d.accrued) && d.payment &&
      !(d.statementDue ?? d.due).startsWith(month)).map(d => d.key);
    const required = sum(
      active.map((d) =>
        mode === "term" || d.balance || d.accrued ? d.payment : 0,
      ),
    );
    const budget = sum([required, extra, months === 0 ? once : 0]);
    const extraPayments: (typeof schedule)[number]["extraPayments"] = [];
    const paidOn: string[] = [];
    const payments: (typeof schedule)[number]["payments"] = [];
    const transfer = (d: Balance, cash: number) => {
      const paid = pay(d, cash);
      if (paid) {
        const maxDay = new Date(
          Date.parse(monthAt(month, 1) + "-01") - 86400000,
        ).getUTCDate();
        const date =
          month +
          "-" +
          String(Math.min(maxDay, d.scheduledDay ?? +first(d).slice(-2))).padStart(2, "0");
        paidOn.push(date);
        payments.push({ date, amount: paid });
        if (!d.balance && !d.accrued) closed.push(date + " " + d.name);
      }
      return paid;
    };
    let remaining = budget,
      interest = 0;
    for (const d of active) {
      const charge = safe(
        Number((BigInt(d.balance) * BigInt(d.rate) + 60000n) / 120000n),
      );
      interest = safe(interest + charge);
      d.accrued = safe(d.accrued + charge);
      remaining -= transfer(d, d.payment);
    }
    cost = safe(cost + interest);
    active.sort((a, b) =>
      rank ? (rank.get(a.key) ?? rank.size) - (rank.get(b.key) ?? rank.size) :
      order === "rate" ? b.rate - a.rate : a.balance - b.balance,
    );
    if (mode === "once")
      remaining = Math.min(remaining, months === 0 ? once : 0);
    if (mode !== "original")
      for (const d of active) {
        const before = d.balance;
        if (!remaining) break;
        const topUp = transfer(d, remaining);
        if (topUp)
          extraPayments.push({ key: d.key, name: d.name, amount: topUp });
        remaining -= topUp;
        // Scale the next instalment by remaining principal, rounding up to a kopeck.
        if (mode === "payment" && before > d.balance) {
          d.payment = safe(
            Number(
              (BigInt(d.payment) * BigInt(d.balance) + BigInt(before - 1)) /
                BigInt(before),
            ),
          );
        }
      }
    const actuallyPaid = sum(payments.map(p => p.amount));
    total = safe(total + actuallyPaid);
    if (paidOn.length) {
      lastDate = paidOn.sort().at(-1)!;
      firstPaid ||= paidOn[0];
    }
    months++;
    schedule.push({
      month,
      estimatedCards,
      payments,
      extraPayments,
      paid: actuallyPaid,
      debt: sum(debts.map((d) => safe(d.balance + d.accrued))),
      interest,
    });
  }
  return {
    months,
    firstDate: firstPaid,
    lastDate,
    total,
    closed: closed.sort(),
    opening,
    cost,
    schedule,
    finished: !debts.some((d) => d.balance || d.accrued),
  };
}
