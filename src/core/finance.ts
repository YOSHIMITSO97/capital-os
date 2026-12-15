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
export function interest(balance: number, annualRate: number) {
  return finite(nonnegative(balance) * (nonnegative(annualRate) / 12));
}
export function annuity(principal: number, annualRate: number, term: number) {
  const rate = nonnegative(annualRate) / 12;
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
export function futureValue(initial: number, annualRate: number, term: number) {
  const rate = finite(annualRate) / 12;
  if (rate <= -1) throw new RangeError("Недопустимая ставка");
  return finite(
    nonnegative(initial) * Math.exp(months(term) * Math.log1p(rate)),
  );
}
export function fibonacci(low: number, high: number) {
  const span = positive(nonnegative(high) - nonnegative(low));
  return [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((ratio) => ({
    ratio,
    value: high - span * ratio,
  }));
}
