import { sum, type Balance, type Operation } from "./journal";
import { type factIndex, scheduledInstalment } from "./events";
import { clampedDate, contracted, dueInMonth } from "./schedule";

// Replay a forecast month on private debt copies only. A statement replaces
// its nominal month's schedule even when the remaining cash payment moved.
// The next nominal month still has its own separate obligation.
export function paymentMonth(
  d: Balance,
  sources: Operation[],
  month: string,
  end: string,
  linked: ReturnType<typeof factIndex>,
  projection = false,
) {
  const explicit = sources.flatMap((o) => dueInMonth(o, month));
  const result: {
    payments: { date: string; amount: number; estimate: boolean }[];
    interest: number;
    unknown: boolean;
    estimatedCard: boolean;
  } = {
    payments: [],
    interest: 0,
    unknown: false,
    estimatedCard: false,
  };
  if (!d.balance && !d.accrued && !explicit.length) return result;
  const replacement = sources.some(
    (o) => !o.early && contracted(o, month).length > 0,
  );
  if (!replacement && (!d.payment || !d.due) && d.due <= end)
    result.unknown = true;
  const schedule = explicit.map((p) => {
    const facts = linked(p);
    const left = (key: "amount" | "interest" | "fee" | "fine") =>
      Math.max(0, p[key] - sum(facts.map((o) => o[key])));
    return {
      date: p.date,
      amount: sum([
        left("amount"),
        left("interest"),
        left("fee"),
        left("fine"),
      ]),
      principal: left("amount"),
      interest: left("interest"),
    };
  });
  // Only an actual statement fixes a card minimum. In scenario projections,
  // keep the existing indicative instalment and flag that month as estimated.
  if (
    !replacement &&
    d.due &&
    (d.payment || projection) &&
    month >= d.due.slice(0, 7)
  ) {
    const card =
      d.type === "Кредитная карта" &&
      !(d.statementDue ?? d.due).startsWith(month);
    if (card && !projection) result.unknown = true;
    else {
      result.estimatedCard = card && !!d.payment;
      const date = clampedDate(
        month,
        d.scheduledDay ?? Number(d.due.slice(-2)),
      );
      const paid = sum(
        linked(scheduledInstalment(d, date)).map((o) =>
          sum([o.amount, o.interest]),
        ),
      );
      schedule.push({
        date,
        amount: Math.max(0, d.payment - paid),
        principal: -1,
        interest: 0,
      });
    }
  }
  for (const p of schedule.sort((a, b) => a.date.localeCompare(b.date))) {
    if (p.date > end) continue;
    const estimate = p.principal < 0;
    let amount = p.amount;
    if (estimate) {
      if (d.missingRate && d.type !== "Кредитная карта") result.unknown = true;
      const interest = Number(
        (BigInt(d.balance) * BigInt(d.rate) + 60000n) / 120000n,
      );
      result.interest = sum([result.interest, interest]);
      d.accrued = sum([d.accrued, interest]);
      if (!d.missingRate && (projection || d.type !== "Кредитная карта"))
        amount = Math.min(amount, sum([d.balance, d.accrued]));
      const charges = Math.min(d.accrued, amount);
      d.accrued -= charges;
      if (!d.missingRate) d.balance = Math.max(0, d.balance - amount + charges);
    } else {
      if (p.principal > d.balance) {
        result.unknown = true;
        amount -= p.principal - d.balance;
      }
      result.interest = sum([
        result.interest,
        Math.max(0, p.interest - d.accrued),
      ]);
      d.balance = Math.max(0, d.balance - p.principal);
      d.accrued = Math.max(0, d.accrued - p.interest);
    }
    if (amount) result.payments.push({ date: p.date, amount, estimate });
  }
  return result;
}
