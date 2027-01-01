import { defaults, sum, type Journal, type Operation } from "./journal";
import { clampedDate, shiftDay, type Shift, workDays } from "./schedule";
import { monthAt } from "./time";

export type Payroll = {
  employer: string;
  before?: number;
  withheld?: number;
  accrued?: number;
  worked?: number;
  norm?: number;
  monthly: number;
  // Only the settlement leg may be due after the earning month.
  settlementOffset?: 1;
};
export type PayrollInput = {
  employer: string;
  from: string;
  month: string;
  amount: number;
  withheld?: number;
  accrued?: number;
  worked?: number;
  norm?: number;
  netOverride?: number;
  settlement: number;
  settlementNextMonth?: boolean;
  parts: { day: number; amount: number }[];
  shift: Shift;
  repeat: boolean;
};
export function salaryPlan(
  j: Journal,
  x: PayrollInput,
  uuid: () => string,
  replace = false,
) {
  const account = j.items.find(
    (p) => p.key === x.from && p.kind === "account" && !p.archived,
  );
  const employer = x.employer.trim();
  if (
    !account ||
    !employer ||
    employer.length > 80 ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(x.month)
  )
    throw Error("Проверьте месяц, работодателя и счёт");
  const norm = x.norm ?? workDays(x.month);
  const dates = [x.settlement, ...x.parts.map((p) => p.day)];
  if (
    dates.some((n) => !Number.isInteger(n) || n < 1 || n > 31) ||
    new Set(dates).size !== dates.length
  )
    throw Error("Проверьте числа выплат");
  if (
    x.worked !== undefined &&
    (!Number.isInteger(norm) ||
      norm < 1 ||
      norm > 31 ||
      !Number.isInteger(x.worked) ||
      x.worked < 1 ||
      x.worked > norm ||
      x.repeat)
  )
    throw Error("Для расчёта по дням укажите один месяц и норму рабочих дней");
  if (
    [
      x.amount,
      x.withheld,
      x.accrued,
      x.netOverride,
      ...x.parts.map((p) => p.amount),
    ].some((n) => n !== undefined && (!Number.isSafeInteger(n) || n < 0)) ||
    !x.amount ||
    x.parts.some((p) => !p.amount)
  )
    throw Error("Проверьте суммы выплат");
  const basis = x.worked
    ? Number(
        (BigInt(x.amount) * BigInt(x.worked) + BigInt(Math.floor(norm / 2))) /
          BigInt(norm),
      )
    : x.amount;
  const net = x.netOverride ?? basis - (x.withheld ?? 0);
  const final = sum([net, ...x.parts.map((p) => -p.amount)]);
  if (final <= 0 || basis < (x.withheld ?? 0))
    throw Error("Удержания и выплаты не должны исчерпывать всю сумму расчёта");
  const payroll: Payroll = {
    employer,
    monthly: net,
    ...(x.withheld !== undefined
      ? { before: x.amount, withheld: x.withheld }
      : {}),
    ...(x.accrued !== undefined ? { accrued: x.accrued } : {}),
    ...(x.worked ? { worked: x.worked, norm } : {}),
  };
  const proposed: Operation[] = [
    { day: x.settlement, amount: final },
    ...x.parts,
  ].map(({ day, amount }, idx) => {
    const deferred = idx === 0 && x.settlementNextMonth;
    const date = clampedDate(deferred ? monthAt(x.month, 1) : x.month, day);
    if (Number(date.slice(-2)) !== day)
      throw Error("Выберите число, которое есть в первом месяце");
    if (shiftDay(date, x.shift) < account.date)
      throw Error("Выплата до открытия счёта. Выберите более поздний месяц");
    return {
      ...defaults,
      id: uuid(),
      date,
      from: x.from,
      to: "",
      kind: "income",
      plan: true,
      regular: x.repeat,
      amount,
      shift: x.shift,
      category: idx ? "Аванс" : "Зарплата",
      note: employer,
      payroll: deferred
        ? { ...payroll, settlementOffset: 1 as const }
        : payroll,
    };
  });
  // Cut the previous schedule by earning month, independently for each
  // leg. January's deferred settlement belongs to December even if a bank
  // holiday moves its effective cash date back across the year boundary.
  const boundary = (o: Operation) =>
    o.payroll?.settlementOffset ? monthAt(x.month, 1) : x.month;
  const conflicts = j.ops.filter(
    (o) =>
      !o.void &&
      o.plan &&
      o.kind === "income" &&
      (o.payroll
        ? o.payroll.employer.toLowerCase() === employer.toLowerCase()
        : o.from === x.from &&
          /^(зарплата|аванс|заработная плата)$/i.test(o.category.trim())) &&
      (x.repeat || o.date.slice(0, 7) <= boundary(o)) &&
      ((o.regular && (!o.until || o.until >= boundary(o))) ||
        o.date.slice(0, 7) >= boundary(o)),
  );
  if (
    conflicts.length &&
    (!replace || !x.repeat || conflicts.some((o) => !o.payroll))
  )
    throw Error(
      "Есть пересекающийся план зарплаты. Проверьте его в операциях или подтвердите замену графика этого работодателя",
    );
  if (
    conflicts.some((o) =>
      j.ops.some(
        (f) =>
          !f.void &&
          !f.plan &&
          ((f.planId === o.id && f.date.slice(0, 7) >= boundary(o)) ||
            (f.planId?.startsWith(o.id + "~") &&
              f.planId.slice(-7) >= boundary(o))),
      ),
    )
  )
    throw Error(
      "План уже связан с фактической выплатой. Выберите следующий месяц",
    );
  const ops = j.ops.map((o) =>
    !conflicts.includes(o)
      ? o
      : o.date.slice(0, 7) >= boundary(o)
        ? { ...o, void: true }
        : { ...o, until: monthAt(boundary(o), -1) },
  );
  return {
    net,
    proposed,
    next: {
      ...j,
      ops: ops.concat(proposed),
      history: j.history.concat(conflicts),
    },
  };
}
