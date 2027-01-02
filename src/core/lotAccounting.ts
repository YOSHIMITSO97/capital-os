import { formatUnits, proportional, units } from "./instruments";
import { sum, type Operation, type Position } from "./journal";

type Lot = {
  date: string;
  remaining: bigint;
  basis: number;
  quantity: string;
  cost: number;
};
type Method = { basis: number; realised: number; unrealised: number };
export function lotAccounting(
  p: Position,
  value: number,
  flows: Operation[],
  month: string,
) {
  const id = p.instrument;
  let quantity = 0n,
    average = 0,
    fifo = 0,
    sales = 0,
    fees = 0,
    taxes = 0,
    income = 0,
    withheld = 0,
    monthNet = 0,
    first = 0;
  let mark = {
    date: p.date,
    source: p.valuation?.source ?? "Вручную",
    approximate: p.valuation?.approximate,
  };
  const lots: Lot[] = [];
  if (id) {
    quantity = units(id, p.quantity!);
    fifo = average = p.opening;
    if (quantity)
      lots.push({
        date: p.date,
        remaining: quantity,
        basis: p.opening,
        quantity: p.quantity!,
        cost: p.opening,
      });
  }
  // Deal-linked expenses are real cash postings. Include fees in acquisition cost
  // only when the corresponding purchase is still active as of the cutoff.
  const costs = new Map<string, number>();
  for (const o of flows) {
    const d = o.investment;
    if (d?.role === "income") {
      income = sum([income, o.amount]);
      withheld = sum([withheld, d.withheld ?? 0]);
      if (o.date.startsWith(month)) monthNet = sum([monthNet, o.amount]);
    }
    if (d?.role === "commission" || d?.role === "tax") {
      if (d.role === "tax") taxes = sum([taxes, o.amount]);
      else {
        fees = sum([fees, o.amount]);
        if (d.tradeId)
          costs.set(d.tradeId, sum([costs.get(d.tradeId) ?? 0, o.amount]));
      }
      if (o.date.startsWith(month)) monthNet = sum([monthNet, -o.amount]);
    }
  }
  let acquisitionFees = 0,
    spent = p.opening;
  for (const o of flows) {
    if (o.kind === "value" || o.kind === "buy")
      mark = {
        date: o.date,
        source: o.investment?.source ?? "Вручную",
        approximate: o.investment?.approximate,
      };
    if (o.kind !== "buy" && o.kind !== "sell") continue;
    if (o.kind === "buy") spent = sum([spent, o.amount]);
    else sales = sum([sales, o.amount]);
    if (!id) continue;
    const q = units(id, o.quantity!);
    if (o.kind === "buy") {
      const fee = costs.get(o.id) ?? 0;
      acquisitionFees = sum([acquisitionFees, fee]);
      const basis = sum([fee, o.amount]);
      lots.push({
        date: o.date,
        remaining: q,
        basis,
        quantity: o.quantity!,
        cost: basis,
      });
      average = sum([average, basis]);
      fifo = sum([fifo, basis]);
      quantity += q;
    } else {
      average -= proportional(average, q, quantity);
      quantity -= q;
      let left = q;
      while (left > 0n) {
        const lot = lots[first];
        const take = lot.remaining > left ? left : lot.remaining;
        const consumed = proportional(lot.basis, take, lot.remaining);
        fifo -= consumed;
        lot.basis -= consumed;
        lot.remaining -= take;
        left -= take;
        if (!lot.remaining) first++;
      }
    }
  }
  // Each partial disposal is rounded in kopecks, with the final sale consuming
  // the exact residual cost. Net payouts already exclude withheld tax.
  const net = sum([income, -fees, -taxes]);
  const method = (basis: number): Method => ({
    basis,
    realised: sum([
      sales,
      -(sum([spent, acquisitionFees]) - basis),
      -(fees - acquisitionFees),
      -taxes,
    ]),
    unrealised: sum([value, -basis]),
  });
  return {
    fees,
    taxes,
    income,
    withheld,
    net,
    monthNet,
    mark,
    methods: id
      ? {
          fifo: method(fifo),
          average: method(average),
          lots: lots.map((l) => ({
            ...l,
            remaining: formatUnits(l.remaining),
          })),
        }
      : undefined,
  };
}
