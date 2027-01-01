import type { Balance } from "./journal";
import { sum } from "./journal";
import { clampedDate } from "./schedule";
import { monthAt } from "./time";

// Optional, statement-only facts. With the exception of initialInterest they do
// not post any movements. Percentages use basis points like Position.rate.
export type DebtAgreement = {
  original?: number;
  issued?: string;
  fullCost?: number;
  initialInterest?: number;
  usedLimit?: number;
  ownFunds?: number;
  spendable?: number;
  statementStart?: string;
  statementEnd?: string;
  paymentStart?: string;
  graceStart?: string;
  graceDays?: number;
  cashRate?: number;
  purchaseRate?: number;
  policy?: string;
  scheme?: string;
  insurance?: number;
  fees?: number;
  changed?: string;
  holidayUntil?: string;
  refinanced?: string;
  cashTerms?: string;
  exclusions?: string;
};

// Equal principal or fixed instalment simulation only. No assumptions on card
// grace, daily bank conventions, restructured schedules or future extra fees.
export function debtSchedule(
  d: Balance,
  asOf: string,
  extra = 0,
  reduce = false,
) {
  if (!Number.isSafeInteger(extra) || extra < 0 || extra > d.balance)
    throw Error("Досрочное погашение превышает основной долг");
  if (
    d.missingRate ||
    !d.due ||
    d.due < asOf ||
    d.type === "Кредитная карта" ||
    d.contract?.scheme === "other"
  )
    throw Error(
      "Укажите подтверждённую ставку и ближайшую дату стандартного платежа",
    );
  const equal = d.contract?.scheme === "principal";
  const length = d.term;
  if (
    (equal || reduce) &&
    (!Number.isSafeInteger(length) || length < 1 || length > 600)
  )
    throw Error("Для пересчёта укажите оставшийся срок до 600 месяцев");
  let balance = d.balance - extra;
  const opening = balance;
  const rate = BigInt(d.rate);
  const rounded = (n: bigint, divisor: bigint) =>
    Number((n + divisor / 2n) / divisor);
  let fixed = d.payment;
  if (reduce && !equal) {
    const pow = BigInt(length);
    const a = (120000n + rate) ** pow;
    fixed = rate
      ? rounded(BigInt(opening) * rate * a, 120000n * (a - 120000n ** pow))
      : rounded(BigInt(opening), pow);
  }
  // MATH-12 applies only to cost-free equal principal installments.
  // Keep the quoted payment or existing loan rounding for other agreements.
  const residualAtEnd =
    equal &&
    d.type === "Рассрочка" &&
    d.rate === 0 &&
    !d.accrued &&
    !d.contract?.initialInterest &&
    !d.contract?.fees &&
    !d.contract?.insurance &&
    !d.contract?.fullCost;
  const basis = reduce ? opening : d.balance;
  let principalStep = 0;
  if (equal)
    principalStep = residualAtEnd
      ? Number(BigInt(basis) / BigInt(length))
      : Math.ceil(basis / length);
  const rows = [];
  let total = extra;
  for (let i = 0; i < 600 && (balance > 0 || (!i && d.accrued)); i++) {
    const date = clampedDate(
      monthAt(d.due.slice(0, 7), i),
      Number(d.due.slice(-2)),
    );
    // Treat any opening interest as an additional amount paid on first date.
    const interest = rounded(BigInt(balance) * rate, 120000n);
    const principal = Math.min(
      balance,
      (residualAtEnd || reduce) && i === length - 1
        ? balance
        : equal
          ? principalStep
          : fixed - interest,
    );
    if (principal <= 0 && balance > 0)
      throw Error("Платёж не покрывает проценты или слишком мал");
    balance -= principal;
    const charge = sum([interest, i ? 0 : d.accrued]);
    const payment = sum([charge, principal]);
    total = sum([total, payment]);
    rows.push({ date, charge, payment, principal, balance });
  }
  if (balance) throw Error("Срок превышает 600 месяцев");
  return { rows, total, interest: total - d.balance };
}

export function refinancing(
  currentCost: number,
  months: number,
  payment: number,
  fees: number,
) {
  if (
    ![currentCost, months, payment, fees].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    !payment ||
    !months ||
    months > 600
  )
    throw Error("Укажите сумму и число платежей по предложению");
  const cost = sum([payment * months, fees]);
  return { cost, savings: sum([currentCost, -cost]) };
}
