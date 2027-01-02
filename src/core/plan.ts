import { paymentMonth } from "./eventProjection";
import { remainingFlows, factIndex } from "./events";
import { clampedDate, dueInMonth } from "./schedule";
import { reconcile } from "./reconcile";
import { calendar, type CashEvent } from "./calendar";
import { forecast, project, sum, type Journal } from "./journal";
import { today, monthAt } from "./time";
export function plan(
  j: Journal,
  horizon: number,
  asOf = today(),
  carry = false,
) {
  const month = asOf.slice(0, 7),
    first = monthAt(month, 1);
  const current = carry ? reconcile(j, asOf) : undefined;
  const base = current?.base ?? project(j, month, asOf);
  const opening = current?.closing ?? base;
  const lastDay = new Date(
    Date.parse(monthAt(first, 1) + "-01") - 86400000,
  ).getUTCDate();
  const undated = opening.debts.some((d) => (d.balance || d.accrued) && !d.due);
  const last = monthAt(month, horizon);
  const inRange = (date: string) =>
    date.slice(0, 7) >= first && date.slice(0, 7) <= last;
  const sources = j.ops.filter(
    (o) => o.kind === "payment" && o.plan && !o.void,
  );
  const futurePayment =
    sources.some(
      (o) =>
        inRange(o.date) ||
        (o.regular && (!o.until || o.until >= first)) ||
        Object.values(o.event?.exceptions ?? {}).some(
          (e) => e.date && inRange(e.date),
        ),
    ) ||
    j.ops.some(
      (o) =>
        o.kind === "payment" &&
        !o.plan &&
        !o.void &&
        o.planId?.startsWith("scheduled:") &&
        inRange(o.planId.slice(-10)),
    );
  const debts = opening.debts.map((d) => ({
    ...d,
    due:
      d.due.slice(0, 7) > month
        ? d.due
        : first +
          "-" +
          String(Math.min(lastDay, Number(d.due.slice(-2)) || 1)).padStart(
            2,
            "0",
          ),
    scheduledDay: Number(d.due.slice(-2)) || 1,
    statementDue: d.due,
  }));
  const linked = factIndex(j, asOf);
  const projected = debts.map((d) => ({ ...d }));
  const schedule = futurePayment
    ? Array.from({ length: horizon }, (_, index) => {
        const m = monthAt(first, index);
        const series = projected.map((d) => {
          if (d.missingRate && (d.balance || d.accrued))
            throw Error("Укажите подтверждённую ставку");
          return paymentMonth(
            d,
            sources.filter((o) => o.to === d.key),
            m,
            m + "-31",
            linked,
            true,
          );
        });
        const payments = series.flatMap((r) => r.payments);
        return {
          month: m,
          payments,
          paid: sum(payments.map((p) => p.amount)),
          interest: sum(series.map((r) => r.interest)),
          estimatedCards: projected
            .filter((_, i) => series[i].estimatedCard)
            .map((d) => d.key),
          debt: sum(projected.map((d) => sum([d.balance, d.accrued]))),
        };
      })
    : forecast(debts, 0, "rate", first, 0, "original", horizon).schedule;
  const ops = j.ops.filter(
    (o) => o.plan && !o.void && (o.kind === "income" || o.kind === "expense"),
  );
  let wealth = opening.wealth,
    liquid = opening.liquid,
    debt = opening.debt;
  const rows = Array.from({ length: horizon }, (_, index) => {
    const m = monthAt(month, index + 1);
    const due = remainingFlows(
      j,
      ops.flatMap((o) => dueInMonth(o, m, base.items.get(o.from)?.date)),
      asOf,
      linked,
    );
    const total = (kind: string) =>
      sum(due.filter((o) => o.kind === kind).map((o) => o.amount));
    const income = total("income"),
      expenses = total("expense");
    const loan = schedule.find((s) => s.month === m);
    const paid = loan?.paid ?? 0,
      interest = loan?.interest ?? 0;
    const priorDebt = debt;
    debt = loan?.debt ?? debt;
    const flow = sum([income, -expenses, -paid]);
    const events: CashEvent[] = [
      ...due.map((o) => ({
        date: o.date,
        amount: o.amount,
        kind: o.kind === "income" ? ("income" as const) : ("expense" as const),
      })),
      ...(loan?.payments ?? []).map((x) => ({ ...x, kind: "loan" as const })),
    ];
    const timeline = calendar(m, liquid, events);
    liquid = timeline.closing;
    wealth = sum([wealth, flow, priorDebt, -debt]);
    return {
      m,
      estimatedCards: loan?.estimatedCards ?? [],
      timeline,
      events,
      income,
      expenses,
      paid,
      interest,
      flow,
      liquid,
      wealth,
      debt,
    };
  });
  return {
    base,
    opening,
    current,
    asOf,
    debts,
    first,
    rows,
    undated,
    futurePayment,
    estimatedCards: rows.some((r) => r.estimatedCards.length > 0),
    empty: !rows.some((r) => r.income || r.expenses),
    missing: debts.some((d) => (d.balance || d.accrued) && !d.payment),
  };
}
export function scenario(
  rows: ReturnType<typeof plan>["rows"],
  income: number,
  expenses: number,
) {
  let offset = 0;
  return rows.map((r) => {
    const events: CashEvent[] = [
      ...r.events,
      { date: r.m + "-01", kind: "expense", amount: expenses },
      { date: clampedDate(r.m, 31), kind: "income", amount: income },
    ];
    const timeline = calendar(r.m, sum([r.liquid, -r.flow, offset]), events);
    offset = sum([offset, income, -expenses]);
    return {
      ...r,
      events,
      timeline,
      income: sum([r.income, income]),
      expenses: sum([r.expenses, expenses]),
      flow: sum([r.flow, income, -expenses]),
      wealth: sum([r.wealth, offset]),
      liquid: sum([r.liquid, offset]),
      offset,
    };
  });
}

// Reuse planned cash flows and replace only debt cash payments and interest.
export function debtImpact(
  baseline: ReturnType<typeof plan>,
  schedule: ReturnType<typeof forecast>["schedule"],
) {
  let liquid = baseline.opening.liquid,
    wealth = baseline.opening.wealth;
  const months = baseline.rows.map((r) => {
    const loan = schedule.find((s) => s.month === r.m);
    const paid = loan?.paid ?? 0;
    const daily = calendar(r.m, liquid, [
      ...r.events.filter((e) => e.kind !== "loan"),
      ...(loan?.payments ?? []).map((x) => ({ ...x, kind: "loan" as const })),
    ]);
    liquid = daily.closing;
    wealth = sum([wealth, r.income, -r.expenses, -(loan?.interest ?? 0)]);
    return {
      month: r.m,
      dayGap: daily.entries.find((e) => e.low < 0),
      liquid,
      wealth,
      freed: sum([r.paid, -paid]),
      gain: sum([wealth, -r.wealth]),
    };
  });
  return {
    end: months[months.length - 1],
    dayGap:
      baseline.current?.timeline.entries.find((e) => e.low < 0) ??
      months.find((m) => m.dayGap)?.dayGap,
    gap: months.find((r) => r.liquid < 0),
    months,
  };
}

// One decision after the first month's scheduled payments. Rates are net annual %.
export function compareDecisions(
  p: ReturnType<typeof plan>,
  cash: number,
  savings: number,
  investment: number,
  resale: number,
  reserve = 0,
) {
  if (!Number.isSafeInteger(reserve) || reserve < 0) throw RangeError();
  const start = p.rows[0],
    end = p.rows.at(-1)!;
  if (
    !Number.isSafeInteger(cash) ||
    cash <= 0 ||
    !Number.isSafeInteger(resale) ||
    resale < 0 ||
    ![savings, investment].every(
      (v) => Number.isFinite(v) && v >= -100 && v <= 1000,
    ) ||
    savings < 0
  )
    throw Error();
  // Decision occurs after the first full month's ordinary cash flows.
  const before = Math.min(
    p.current?.timeline.minimum ?? p.opening.liquid,
    start.timeline.minimum,
  );
  function liquidity(
    used: number,
    schedule?: ReturnType<typeof forecast>["schedule"],
  ) {
    let cash = sum([start.liquid, -used]);
    let minimum = cash;
    let breach = cash < reserve ? start.m : undefined;
    let gap = cash < 0 ? start.m : undefined;
    for (const row of p.rows.slice(1)) {
      const events = schedule
        ? [
            ...row.events.filter((e) => e.kind !== "loan"),
            ...(schedule.find((s) => s.month === row.m)?.payments ?? []).map(
              (x) => ({ ...x, kind: "loan" as const }),
            ),
          ]
        : row.events;
      const t = calendar(row.m, cash, events);
      cash = t.closing;
      minimum = Math.min(minimum, t.minimum);
      breach ??= t.entries.find((e) => e.low < reserve)?.date;
      if (t.minimum < 0) gap ??= row.m;
    }
    return {
      minimum,
      breach,
      gap,
      shortfall: Math.max(0, sum([reserve, -minimum])),
    };
  }
  const options: {
    minimum: number;
    shortfall: number;
    breach: string | undefined;
    name: string;
    used: number;
    gain: number;
    wealth: number;
    liquid: number;
    gap: string | undefined;
  }[] = [];
  const add = (
    name: string,
    used: number,
    value: number,
    available: boolean,
  ) => {
    const gain = sum([value, -used]);
    options.push({
      name,
      used,
      gain,
      wealth: sum([end.wealth, gain]),
      liquid: sum([end.liquid, -used, available ? value : 0]),
      ...liquidity(used),
    });
  };
  const grow = (rate: number) =>
    Math.round(cash * Math.pow(1 + rate / 100, (p.rows.length - 1) / 12));
  add("Оставить на счёте", 0, 0, false);
  add("Накопления", cash, grow(savings), true);
  add("Инвестиции", cash, grow(investment), false);
  add("Покупка", cash, resale, false);
  if (
    !p.missing &&
    p.debts.some((d) => d.due.startsWith(start.m) && (d.balance || d.accrued))
  ) {
    const schedule = forecast(
      p.debts,
      0,
      "rate",
      start.m,
      cash,
      "once",
      p.rows.length,
    ).schedule;
    const used = sum(schedule[0].extraPayments.map((x) => x.amount));
    if (used) {
      const impact = debtImpact(p, schedule);
      options.push({
        name: "Досрочное погашение",
        used,
        gain: impact.end.gain,
        wealth: impact.end.wealth,
        liquid: impact.end.liquid,
        ...liquidity(used, schedule),
      });
    }
  }
  const incomplete =
    p.estimatedCards ||
    p.futurePayment ||
    p.undated ||
    p.missing ||
    !!p.current?.unknown.length;
  const eligible = options.filter(
    (o) => !o.shortfall && !incomplete && before >= reserve,
  );
  const best = Math.max(...eligible.map((o) => o.wealth));
  return options.map((o) => ({
    ...o,
    before,
    reserve,
    incomplete,
    unallocated: cash - o.used,
    afterDecision: sum([start.liquid, -o.used]),
    alternative:
      !o.shortfall && eligible.length ? sum([best, -o.wealth]) : null,
  }));
}
