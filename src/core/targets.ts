import { goalProgress, sum, type Balance, type Goal } from "./journal";
import type { plan } from "./plan";
import { monthAt, today } from "./time";

function check(ok: boolean) {
  if (!ok) throw new RangeError("Некорректные данные цели");
}
function positive(value: number) {
  check(Number.isSafeInteger(value) && value > 0);
}
function date(s: string) {
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      new Date(s).toISOString().slice(0, 10) === s,
  );
}
function distance(a: string, b: string) {
  return (
    (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + +b.slice(5, 7) - +a.slice(5, 7)
  );
}
function ceil(n: number, d: number) {
  return Number((BigInt(n) + BigInt(d) - 1n) / BigInt(d));
}

// Amounts in kopecks. A checkpoint is the opening balance BEFORE the
// first contribution. Compare only completed months, never a partial one.
export function savingPath(
  g: Goal,
  items: Map<string, Balance>,
  monthly: number,
  asOf = today(),
  opening?: { date: string; saved: number },
) {
  date(asOf);
  date(g.due);
  positive(g.target);
  check(Number.isSafeInteger(monthly) && monthly >= 0);
  if (g.linked) {
    const kind = items.get(g.linked)?.kind;
    check(kind === "account" || kind === "asset");
  }
  const progress = goalProgress(g, items, asOf);
  const { saved, months, pace } = progress;
  check(Number.isSafeInteger(saved) && saved >= 0);
  const left = Math.max(0, sum([g.target, -saved]));
  const required = !left ? 0 : months ? pace : null;
  const count = left === 0 ? 0 : monthly ? ceil(left, monthly) : null;
  const start = asOf.slice(0, 7);
  const eta =
    count === null || count > distance(start, "9999-12") + 1
      ? null
      : monthAt(start, Math.max(0, count - 1));
  const capped = (n: number, step: number) =>
    Number(
      [BigInt(left), BigInt(n) * BigInt(step)].reduce((a, b) =>
        a < b ? a : b,
      ),
    );
  let variance: number | null = null;
  if (opening) {
    date(opening.date);
    check(opening.date <= asOf && opening.date <= g.due);
    check(Number.isSafeInteger(opening.saved) && opening.saved >= 0);
    const total = distance(opening.date, g.due) + 1;
    const elapsed = asOf > g.due ? total : distance(opening.date, asOf);
    const need = Math.max(0, sum([g.target, -opening.saved]));
    const planned = BigInt(ceil(need, total)) * BigInt(elapsed);
    variance = sum([
      saved,
      -opening.saved,
      -Number(planned > BigInt(need) ? BigInt(need) : planned),
    ]);
  }
  return {
    ...progress,
    required,
    variance,
    eta,
    shortfall: asOf > g.due ? null : left - capped(months, monthly),
    // Generate only requested points even for distant deadlines.
    point: (index: number) => {
      check(Number.isInteger(index) && index >= 0 && index < months);
      return {
        month: monthAt(start, index),
        planned: sum([saved, capped(index + 1, pace)]),
        projected: sum([saved, capped(index + 1, monthly)]),
      };
    },
  };
}

// Net worth is already inclusive of retained income. Transfers into
// savings cannot increase it. Additional surplus means NEW net income.
export function capitalPath(
  p: ReturnType<typeof plan>,
  target: number,
  deadline: string,
) {
  positive(target);
  const i = p.rows.findIndex((r) => r.m === deadline);
  check(i >= 0);
  const shortfall = Math.max(0, sum([target, -p.rows[i].wealth]));
  const extra = ceil(shortfall, i + 1);
  return {
    shortfall,
    extra,
    alreadyReached: p.base.wealth >= target,
    firstProjectedMonth: p.rows.find((r) => r.wealth >= target)?.m ?? null,
    firstCashGap: p.rows.find((r) => r.liquid < 0)?.m ?? null,
    incomplete:
      p.missing || p.undated || p.futurePayment || !!p.current?.unknown.length ||
      p.rows.slice(0, i + 1).some(r => r.estimatedCards.length > 0) ||
      !p.rows.slice(0, i + 1).some((r) => r.income) ||
      !p.rows.slice(0, i + 1).some((r) => r.expenses),
    points: p.rows.slice(0, i + 1).map((r, k) => {
      // The product can exceed the safe range even if negative wealth
      // brings the adjusted value back into range.
      const adjusted = Number(BigInt(r.wealth) + BigInt(extra) * BigInt(k + 1));
      check(Number.isSafeInteger(adjusted));
      return { month: r.m, wealth: r.wealth, adjusted };
    }),
  };
}
