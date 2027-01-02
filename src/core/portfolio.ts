import { lotAccounting } from "./lotAccounting";
import { project, sum, type Journal, type Operation } from "./journal";
import { monthAt, today } from "./time";

export function portfolio(j: Journal, month: string, asOf = today()) {
  const cutoff = month === asOf.slice(0, 7) ? asOf : month + "-31";
  if (month > asOf.slice(0, 7)) throw RangeError("Будущий месяц");
  const previous = project(j, month, monthAt(month, -1) + "-31").items;
  const { items, saleConflicts } = project(j, month, cutoff);
  const all = [...items.values()]
    .filter(
      (p) => p.kind === "asset" && p.type === "Инвестиции" && p.date <= cutoff,
    )
    .map((p) => ({
      key: p.key,
      name: p.name,
      archived: p.archived,
      value: p.balance,
      opening: p.opening,
      start: previous.get(p.key)?.balance ?? 0,
      added: p.date.startsWith(month) ? p.opening : 0,
      purchases: 0,
      sales: 0,
      bought: 0,
      sold: 0,
      last: p.date,
      trades: 0,
    }));
  const positions = new Map(all.map((p) => [p.key, p]));
  const flows = new Map<string, Operation[]>();
  for (const o of j.ops) {
    if (
      o.void ||
      o.plan ||
      o.date > cutoff ||
      (!o.investment?.assetId && !["buy", "sell", "value"].includes(o.kind))
    )
      continue;
    const p = positions.get(
      o.investment?.assetId ?? (o.kind === "value" ? o.from : o.to),
    );
    if (!p) continue;
    const bucket = flows.get(p.key) ?? [];
    bucket.push(o);
    flows.set(p.key, bucket);
    if (o.date > p.last) p.last = o.date;
    p.trades++;
    if (o.kind !== "buy" && o.kind !== "sell") continue;
    const field = o.kind === "buy" ? "purchases" : "sales";
    p[field] = sum([p[field], o.amount]);
    if (o.date.startsWith(month)) {
      const flow = o.kind === "buy" ? "bought" : "sold";
      p[flow] = sum([p[flow], o.amount]);
    }
  }
  const raw = new Map(j.items.map((p) => [p.key, p]));
  const value = sum(all.map((p) => p.value));
  const rows = all
    .map((p) => {
      const basis = sum([p.opening, p.purchases]);
      const detail = lotAccounting(
        raw.get(p.key)!,
        p.value,
        (flows.get(p.key) ?? []).sort((a, b) => a.date.localeCompare(b.date)),
        month,
      );
      return {
        ...p,
        ...detail,
        basis,
        share: value ? p.value / value : 0,
        result: sum([p.value, -basis, p.sales, detail.net]),
        change: sum([
          p.value,
          -p.start,
          -p.added,
          -p.bought,
          p.sold,
          detail.monthNet,
        ]),
      };
    })
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, "ru"));
  const total = (
    key:
      | "basis"
      | "result"
      | "change"
      | "bought"
      | "sold"
      | "sales"
      | "added"
      | "start"
      | "monthNet",
  ) => sum(rows.map((r) => r[key]));
  return {
    rows,
    value,
    monthNet: total("monthNet"),
    saleConflictCount: saleConflicts.size,
    basis: total("basis"),
    result: total("result"),
    change: total("change"),
    bought: total("bought"),
    sold: total("sold"),
    sales: total("sales"),
    added: total("added"),
    start: total("start"),
  };
}
