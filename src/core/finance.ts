function finite(n: number) {
  if (!Number.isFinite(n)) throw new RangeError("Требуется конечное число");
  return n;
}
function positive(n: number) {
  if (finite(n) <= 0) throw new RangeError("Ожидается положительное число");
  return n;
}
function nonnegative(n: number) {
  if (finite(n) < 0) throw new RangeError("Отрицательное значение");
  return n;
}
function months(n: number) {
  if (!Number.isSafeInteger(n))
    throw new RangeError("Ожидается целое число месяцев");
  return nonnegative(n);
}
export function netWorth(assets: number, liabilities: number) {
  return nonnegative(assets) - nonnegative(liabilities);
}
export function cashFlow(income: number, expenses: number) {
  return nonnegative(income) - nonnegative(expenses);
}
export function interest(balance: number, nominalAnnualRate: number) {
  return finite(nonnegative(balance) * (nonnegative(nominalAnnualRate) / 12));
}
export function annuity(
  principal: number,
  nominalAnnualRate: number,
  term: number,
) {
  const rate = nonnegative(nominalAnnualRate) / 12;
  positive(months(term));
  nonnegative(principal);
  return rate === 0
    ? principal / term
    : finite((principal * rate) / -Math.expm1(-term * Math.log1p(rate)));
}
export function roi(finalValue: number, cost: number) {
  return finite(finite(finalValue) / positive(cost) - 1);
}
export function margin(revenue: number, cost: number) {
  return finite(1 - nonnegative(cost) / positive(revenue));
}
export function futureValue(
  initial: number,
  nominalAnnualRate: number,
  term: number,
) {
  const rate = finite(nominalAnnualRate) / 12;
  if (rate <= -1) throw new RangeError("Недопустимая ставка");
  nonnegative(initial);
  months(term);
  if (initial === 0) return 0;
  return finite(initial * Math.exp(term * Math.log1p(rate)));
}
export function fibonacci(low: number, high: number) {
  const span = positive(nonnegative(high) - nonnegative(low));
  return [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((ratio) => ({
    ratio,
    value: ratio === 1 ? low : high - span * ratio,
  }));
}

// Percent for a positive base only. Defer rounding to display.
export function percentOf(amount: number, base: number) {
  return base > 0 ? (amount / base) * 100 : null;
}
