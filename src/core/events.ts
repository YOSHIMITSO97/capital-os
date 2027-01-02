import {
  defaults,
  project,
  sum,
  type Journal,
  type Operation,
  type Position,
} from "./journal";
import {
  contracted,
  dueInMonth,
  type EventChange,
  type SeriesChange,
  type Scheduled,
} from "./schedule";
import { monthAt } from "./time";

export const flow = (o: Operation) =>
  o.kind === "income" || o.kind === "expense";
export const cashAmount = (o: Operation) =>
  sum([o.amount, o.interest, o.fee, o.fine]);
const debtId = (d: Position) => "scheduled:" + d.key;
const debtPlan = (d: Position): Operation => ({
  ...defaults,
  kind: "payment",
  date: d.due,
  amount: d.payment,
  category: d.name,
  plan: true,
  id: debtId(d),
  regular: d.type !== "Кредитная карта",
  to: d.key,
  from: "",
  ...(d.term > 0 ? { until: monthAt(d.due.slice(0, 7), d.term - 1) } : {}),
});

export function scheduledInstalment(d: Position, date: string) {
  return contracted(
    debtPlan({ ...d, due: date, term: 0 }),
    date.slice(0, 7),
  )[0];
}
export function automaticPayment(j: Journal, d: Position, month: string) {
  if (!d.due || !d.payment || d.archived || d.due.slice(0, 7) > month) return;
  const event = contracted(debtPlan(d), month)[0];
  if (!event) return;
  let principal = d.opening,
    accrued = d.contract?.initialInterest ?? 0;
  for (const o of j.ops) {
    if (
      o.plan ||
      o.void ||
      o.date.slice(0, 7) >= month ||
      o.planId === event.reference
    )
      continue;
    if (o.from === d.key && o.kind === "accrue")
      accrued = sum([accrued, o.amount]);
    if (o.to !== d.key) continue;
    if (o.kind === "borrow") principal = sum([principal, o.amount]);
    if (o.kind === "payment") {
      principal -= o.amount;
      accrued = Math.max(0, accrued - o.interest);
    }
  }
  if (principal <= 0 && !accrued) return;
  if (!d.rate && !d.missingRate)
    event.amount = Math.min(event.amount, sum([principal, accrued]));
  return event;
}

// Budget views select the earning/contract month. Forecasts use the current
// due date instead. Neither view creates, deletes or duplicates a journal row.
function eventsFor(
  j: Journal,
  month: string,
  period: boolean,
  includeInactive = false,
) {
  const opened = new Map(j.items.map((i) => [i.key, i.date]));
  const result: Scheduled[] = [];
  const replaced = new Set<string>();
  for (const o of j.ops) {
    if (!o.plan || o.void || (!flow(o) && o.kind !== "payment")) continue;
    const nominal = o.payroll?.settlementOffset ? monthAt(month, 1) : month;
    const start = opened.get(o.from) ?? "";
    if (o.kind === "payment" && !o.early && contracted(o, month).length)
      replaced.add(o.to);
    const entries = period
      ? contracted(o, nominal).filter(
          (p) => p.date >= start && p.state === "active",
        )
      : dueInMonth(o, month, start, includeInactive);
    result.push(...entries);
  }
  for (const d of j.items) {
    if (d.kind !== "debt" || replaced.has(d.key)) continue;
    const p = automaticPayment(j, d, month);
    if (p) result.push(p);
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}
export function periodEvents(j: Journal, month: string) {
  return eventsFor(j, month, true);
}
export function cashEvents(j: Journal, month: string, includeInactive = false) {
  return eventsFor(j, month, false, includeInactive);
}

// The old bare planId referred to the fact's cash month. Keep matching those
// entries, even if a later exception moves the remaining amount to another month.
export function linked(o: Operation, p: Scheduled) {
  if (
    o.plan ||
    o.void ||
    !o.planId ||
    o.kind !== p.kind ||
    o.to !== p.to ||
    (p.from && o.from !== p.from)
  )
    return false;
  if (o.planId === p.reference) return true;
  if (
    !o.date.startsWith(p.initialDate.slice(0, 7)) ||
    p.event?.dates ||
    p.event?.everyDays
  )
    return false;
  const month = p.contractDate.slice(0, 7);
  return (
    o.planId ===
    (p.initialDate.startsWith(month) ? p.sourceId : p.sourceId + "~" + month)
  );
}
export function linkedFacts(j: Journal, p: Scheduled, asOf = "9999-12-31") {
  return j.ops.filter((o) => o.date <= asOf && linked(o, p));
}
export function factIndex(j: Journal, asOf: string) {
  const groups = new Map<string, Operation[]>();
  for (const o of j.ops) {
    if (!o.planId || o.date > asOf || o.plan || o.void) continue;
    const records = groups.get(o.planId) ?? [];
    records.push(o);
    groups.set(o.planId, records);
  }
  return (p: Scheduled) =>
    [p.reference, p.sourceId, p.sourceId + "~" + p.contractDate.slice(0, 7)]
      .flatMap((key) => groups.get(key) ?? [])
      .filter((o) => linked(o, p));
}
export function remainingFlows(
  j: Journal,
  plans: Scheduled[],
  asOf: string,
  matched = factIndex(j, asOf),
) {
  return plans
    .map((p) => ({
      ...p,
      amount: Math.max(0, p.amount - sum(matched(p).map((o) => o.amount))),
    }))
    .filter((p) => p.amount);
}
function revise(j: Journal, o: Operation, next: Operation) {
  const result = {
    ...j,
    ops: j.ops.map((x) => (x === o ? next : x)),
    history: [...j.history, o],
  };
  project(result);
  return result;
}
function current(j: Journal, p: Scheduled) {
  const actual = cashEvents(j, p.date.slice(0, 7), true).find(
    (x) => x.reference === p.reference,
  );
  if (
    !actual ||
    actual.amount !== p.amount ||
    actual.date !== p.date ||
    actual.state !== p.state
  )
    throw Error("График изменился. Откройте событие заново");
  return actual;
}
export function changeEvent(
  j: Journal,
  p: Scheduled,
  change: EventChange | SeriesChange,
  future = false,
) {
  current(j, p);
  const o = j.ops.find((o) => o.id === p.sourceId && o.plan);
  if (!o || (future && !o.regular))
    throw Error("Измените график в условиях обязательства");
  const event = { ...o.event };
  const key = p.contractDate;
  if (
    o.payroll &&
    (change.amount !== undefined ||
      future ||
      o.event?.exceptions?.[key]?.replaced)
  )
    throw Error("Измените выплаты вместе через «Зарплата и аванс»");
  if (future) {
    if ("date" in change || "skip" in change)
      throw Error("Для переноса выберите один платёж");
    const hasFuture = j.ops.some(
      (f) =>
        !f.plan &&
        !f.void &&
        f.planId &&
        (f.planId === o.id
          ? f.date.slice(0, 7) >= key.slice(0, 7)
          : f.planId.startsWith(o.id + "~") &&
            f.planId.slice(o.id.length + 1) >= key),
    );
    if (hasFuture)
      throw Error("Период связан с фактом. Выберите более позднюю дату");
    event.revisions = {
      ...event.revisions,
      [key]: { ...event.revisions?.[key], ...change },
    };
  } else {
    const paid = sum(linkedFacts(j, p).map(cashAmount));
    if (change.amount !== undefined && change.amount < paid)
      throw Error("Сумма меньше оплаченной части");
    if ("skip" in change && change.skip && paid)
      throw Error("Платёж уже частично исполнен");
    event.exceptions = {
      ...event.exceptions,
      [key]: { ...event.exceptions?.[key], ...change },
    };
  }
  return revise(j, o, { ...o, event });
}
export function linkFact(j: Journal, p: Scheduled, id: string) {
  current(j, p);
  const o = j.ops.find((o) => o.id === id);
  if (
    !o ||
    o.planId ||
    p.state !== "active" ||
    !flow(p) ||
    !linked({ ...o, planId: p.reference }, p)
  )
    throw Error("Проверьте счёт и назначение операции");
  return revise(j, o, { ...o, planId: p.reference });
}
export function cancelConfirmation(
  j: Journal,
  p: Scheduled,
  id: string,
  unlinkOnly = false,
) {
  const o = linkedFacts(j, p).find((o) => o.id === id);
  if (!o) throw Error("Нет подтверждения");
  const next = { ...o };
  if (unlinkOnly) delete next.planId;
  else next.void = true;
  return revise(j, o, next);
}

export type Confirmation = {
  date: string;
  amount: number;
  from?: string;
  interest?: number;
  fee?: number;
  fine?: number;
};
export function confirmEvent(
  j: Journal,
  event: Scheduled,
  payment: Confirmation,
  asOf: string,
  id: string,
) {
  const p = current(j, event);
  if (p.state !== "active" || payment.date > asOf)
    throw Error("Проверьте статус и фактическую дату");
  const fact: Operation = {
    ...defaults,
    kind: p.kind,
    from: p.from || payment.from || "",
    to: p.to,
    date: payment.date,
    id,
    category: p.category,
    note: p.note,
    amount: payment.amount,
    interest: payment.interest ?? 0,
    fee: payment.fee ?? 0,
    fine: payment.fine ?? 0,
    early: p.early,
    planId: p.reference,
  };
  const paid = linkedFacts(j, p);
  if (p.kind === "payment" && !p.from) {
    if (
      sum([
        ...paid.map((o) => sum([o.amount, o.interest])),
        fact.amount,
        fact.interest,
      ]) > p.amount
    )
      throw Error("Платёж больше остатка. Внесите досрочную часть отдельно");
  } else
    for (const key of ["amount", "interest", "fee", "fine"] as const) {
      if (sum([...paid.map((o) => o[key]), fact[key]]) > p[key])
        throw Error("Проверьте сумму и остаток платежа");
    }
  if (
    p.kind === "payment" &&
    j.ops.some(
      (o) =>
        !o.void &&
        !o.plan &&
        !o.planId &&
        o.kind === "payment" &&
        o.to === p.to &&
        o.date.startsWith(p.period) &&
        o.early === p.early,
    )
  )
    throw Error(
      "Уже есть взнос без привязки. Сверьте его в журнале обязательств",
    );
  const next = { ...j, ops: [...j.ops, fact] };
  project(next);
  return next;
}

// Turn an estimated instalment into a statement-backed obligation only after
// the owner picks the actual account and confirms the principal/interest split.
// Keep any already confirmed parts and atomically replace their references.
export function specifyPayment(
  j: Journal,
  event: Scheduled,
  from: string,
  interest: number,
  id: string,
) {
  const p = current(j, event);
  if (p.kind !== "payment" || p.from || p.state !== "active")
    throw Error("Выберите автоматический взнос");
  const account = j.items.find(
    (i) => i.kind === "account" && i.key === from && !i.archived,
  );
  if (!account || account.date > p.contractDate)
    throw Error("Уточните счёт и дату его открытия");
  if (!Number.isSafeInteger(interest) || interest < 0 || interest > p.amount)
    throw Error("Проверьте проценты в составе платежа");
  const facts = linkedFacts(j, p);
  const principal = p.amount - interest;
  if (
    facts.some((o) => o.from !== from) ||
    sum(facts.map((o) => o.interest)) > interest ||
    sum(facts.map((o) => o.amount)) > principal ||
    j.ops.some(
      (o) =>
        o.to === p.to &&
        o.kind === "payment" &&
        !o.plan &&
        !o.void &&
        !o.early &&
        !o.planId &&
        o.date.startsWith(p.period),
    )
  )
    throw Error(
      "Сверьте счета и проведённые части взноса в журнале обязательств",
    );
  const plan: Operation = {
    ...defaults,
    kind: "payment",
    id,
    from,
    to: p.to,
    date: p.contractDate,
    amount: principal,
    interest,
    fee: sum(facts.map((o) => o.fee)),
    fine: sum(facts.map((o) => o.fine)),
    category: p.category,
    plan: true,
  };
  const ops = j.ops.map((o) =>
    facts.includes(o) ? { ...o, planId: id + "~" + p.contractDate } : o,
  );
  const next = { ...j, ops: [...ops, plan], history: [...j.history, ...facts] };
  project(next);
  return next;
}

// A legacy payment has no occurrence reference. Consume its components from
// one pool per debt, month and payment kind. An earlier moved instalment
// and this month's minimum must not both claim the same unlinked rouble.
export function allocatePayments(
  plans: Scheduled[],
  operations: Operation[],
  asOf: string,
  matched: ReturnType<typeof factIndex>,
) {
  const keys = ["amount", "interest", "fee", "fine"] as const;
  const pool = (o: Operation) =>
    JSON.stringify([o.to, o.early, o.date.slice(0, 7)]);
  const empty = () => ({ amount: 0, interest: 0, fee: 0, fine: 0 });
  const buckets = new Map<string, ReturnType<typeof empty>>();
  for (const o of operations) {
    if (o.kind !== "payment" || o.plan || o.void || o.planId || o.date > asOf)
      continue;
    const id = pool(o);
    const bucket = buckets.get(id) ?? empty();
    for (const k of keys) bucket[k] = sum([bucket[k], o[k]]);
    buckets.set(id, bucket);
  }
  const allocations = new Map<string, ReturnType<typeof empty>>();
  const due = plans
    .filter((p) => p.kind === "payment" && p.state === "active")
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const p of due) {
    const linked = matched(p),
      paid = empty();
    for (const k of keys) {
      const confirmed = sum(linked.map((o) => o[k]));
      paid[k] = p.from
        ? Math.min(p[k], confirmed)
        : k === "amount" || k === "interest"
          ? confirmed
          : 0;
    }
    const bucket = buckets.get(pool(p));
    if (bucket)
      for (const k of keys) {
        const want = p.from
          ? p[k] - paid[k]
          : k === "amount" || k === "interest"
            ? p.amount - paid.amount - paid.interest
            : 0;
        const take = Math.min(bucket[k], Math.max(0, want));
        paid[k] += take;
        bucket[k] -= take;
      }
    allocations.set(p.reference, paid);
  }
  return allocations;
}

// A payment already confirmed against a date must not become an unassigned
// debit because a different edit changed or removed its schedule. Validation
// at the write boundary leaves historical snapshots readable and permits
// atomic re-linking when the user confirms an individual statement.
export function validatePaymentEdit(next: Journal, previous: Journal) {
  const confirmed = (o: Operation) =>
    o.kind === "payment" &&
    !o.plan &&
    !o.void &&
    !!o.planId?.match(/~\d{4}-\d{2}-\d{2}$/);
  if (!next.ops.some(confirmed) && !previous.ops.some(confirmed)) return;
  const active = new Map(next.ops.filter((o) => !o.void).map((o) => [o.id, o]));
  const sources = next.ops.filter(
    (o) => !o.void && o.plan && o.kind === "payment",
  );
  const debt = new Map(
    next.items.filter((d) => d.kind === "debt").map((d) => [d.key, d]),
  );
  const message =
    "Взнос уже связан с планом. Сначала отмените подтверждение в календаре или уточните индивидуальный взнос";
  for (const old of previous.ops) {
    if (!confirmed(old)) continue;
    const updated = active.get(old.id);
    if (updated && !confirmed(updated)) throw Error(message);
  }
  for (const fact of next.ops) {
    if (!confirmed(fact)) continue;
    const source = fact.planId!.slice(0, -11);
    const month = fact.planId!.slice(-10, -3);
    const d = debt.get(fact.to);
    if (!d) throw Error(message);
    if (source === debtId(d)) {
      if (
        !d.due ||
        !d.payment ||
        fact.early ||
        sources.some(
          (o) => o.to === d.key && !o.early && contracted(o, month).length,
        )
      )
        throw Error(message);
      // A newer statement may replace a closed billing month. It must not
      // generate another minimum for the month that already has this debit.
      if (d.due.slice(0, 7) > month) {
        const old = previous.items.find((i) => i.key === d.key);
        if (old && old.due !== d.due) {
          const prior = automaticPayment(previous, old, month);
          if (
            prior &&
            sum(
              linkedFacts(next, prior).map((o) => sum([o.amount, o.interest])),
            ) < prior.amount
          )
            throw Error(message);
        }
        continue;
      }
      if (!contracted(debtPlan(d), month).some((p) => linked(fact, p)))
        throw Error(message);
    } else {
      const o = active.get(source);
      if (
        !o ||
        o.early !== fact.early ||
        !contracted(o, month).some(
          (p) => p.state === "active" && linked(fact, p),
        )
      )
        throw Error(message);
    }
  }
}
