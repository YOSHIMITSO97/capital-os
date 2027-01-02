import type { Position, Operation, Journal } from "./journal";
import { convertQuote, units } from "./instruments";

export type Valuation = {
  source: string;
  approximate?: boolean;
  quote?: { price: number; currency: string; fx: string; accrued: number };
};
export type InvestmentDetail = Valuation & {
  assetId?: string;
  tradeId?: string;
  role?: "income" | "commission" | "tax";
  withheld?: number; // Informational only: the income posted to cash is already net.
};

const manual = { source: "Вручную" };
export function positionDetails(
  pos: Position | null | undefined,
  openingUnits: string,
  date: string,
  opening: number,
) {
  if (!pos || pos.kind !== "asset") return {};
  const unchanged =
    pos.opening === opening &&
    pos.date === date &&
    (!pos.instrument || pos.quantity === openingUnits);
  return {
    ...(pos.instrument
      ? { instrument: pos.instrument, quantity: openingUnits }
      : {}),
    ...(pos.customInstrument ? { customInstrument: pos.customInstrument } : {}),
    valuation: unchanged && pos.valuation ? pos.valuation : manual,
  };
}
export function operationDetails(
  op: Operation | null | undefined,
  type: Operation["kind"],
  from: string,
  to: string,
  date: string,
  amount: number,
  tradeUnits: string,
) {
  if (op?.investment && op.kind === type) {
    const same =
      op.from === from &&
      op.to === to &&
      op.date === date &&
      op.amount === amount &&
      (!op.quantity || tradeUnits === op.quantity);
    if (same) return { investment: op.investment };
    if (op.investment.role)
      return { investment: { ...op.investment, ...manual } };
  }
  return type === "buy" || type === "sell" || type === "value"
    ? { investment: manual }
    : {};
}
export function checkValuation(
  value: Valuation | undefined,
  id: string | undefined,
  qty: string | undefined,
  total: number,
) {
  if (value === undefined) return true;
  if (
    !value ||
    typeof value.source !== "string" ||
    !value.source.trim() ||
    value.source.length > 120 ||
    (value.approximate !== undefined && typeof value.approximate !== "boolean")
  )
    return false;
  if (value.quote === undefined) return true;
  const quote = value.quote;
  if (
    !quote ||
    !id ||
    !qty ||
    typeof quote.currency !== "string" ||
    !/^[A-Z]{3}$/.test(quote.currency) ||
    typeof quote.fx !== "string" ||
    (quote.currency === "RUB" && quote.fx !== "1") ||
    !Number.isSafeInteger(quote.accrued)
  )
    return false;
  return (
    convertQuote(units(id, qty), quote.price, quote.fx, quote.accrued) === total
  );
}
export function checkInvestment(o: Operation, items: Map<string, Position>) {
  const detail = o.investment;
  if (detail === undefined) return true;
  if (!detail) return false;
  const linked = detail.assetId ? items.get(detail.assetId) : undefined;
  if (detail.role !== undefined) {
    if (
      !linked ||
      linked.kind !== "asset" ||
      linked.type !== "Инвестиции" ||
      o.date < linked.date ||
      detail.quote !== undefined
    )
      return false;
    if (detail.role === "income") {
      if (o.kind !== "income" || detail.tradeId !== undefined) return false;
    } else if (
      !["commission", "tax"].includes(detail.role) ||
      o.kind !== "expense" ||
      detail.withheld !== undefined
    )
      return false;
    if (
      detail.tradeId !== undefined &&
      (typeof detail.tradeId !== "string" || !detail.tradeId.trim())
    )
      return false;
    if (
      detail.withheld !== undefined &&
      (!Number.isSafeInteger(detail.withheld) || detail.withheld < 0)
    )
      return false;
  } else if (
    !["buy", "sell", "value"].includes(o.kind) ||
    detail.assetId !== undefined ||
    detail.tradeId !== undefined ||
    detail.withheld !== undefined
  )
    return false;
  const pos = items.get(o.kind === "value" ? o.from : o.to);
  return checkValuation(
    detail,
    pos?.instrument,
    o.kind === "value" ? pos?.quantity : o.quantity,
    o.amount,
  );
}

function linkedCharges(j: Journal, o: Operation) {
  if (o.kind !== "buy" && o.kind !== "sell") return [];
  return j.ops.filter((c) => !c.void && c.investment?.tradeId === o.id);
}

export function cancellationMessage(j: Journal, o: Operation) {
  const charges = linkedCharges(j, o);
  if (charges.length)
    return (
      "Отменить сделку вместе с расходами на комиссии и налоги (" +
      charges.length +
      ") и пересчитать остатки?"
    );
  if (o.investment?.tradeId)
    return "Отменить только это списание? Связанная сделка останется в журнале.";
  return "Отменить проведение и пересчитать остатки?";
}
export function voidOperation(j: Journal, o: Operation): Journal {
  const cancelled = [o, ...linkedCharges(j, o)];
  const ids = new Set(cancelled.map((x) => x.id));
  return {
    ...j,
    history: [...j.history, ...cancelled],
    ops: j.ops.map((x) => (ids.has(x.id) ? { ...x, void: true } : x)),
  };
}

// Called on a working copy, before replacing the trade. A fixed commission
// must not silently become a percentage or move to an unrelated instrument.
export function reconcileInvestmentEdit(
  next: Journal,
  old: Operation,
  edited: Operation,
  ask: (message: string) => boolean,
) {
  const moved = old.from !== edited.from || old.date !== edited.date;
  const changed =
    old.kind !== edited.kind ||
    old.plan !== edited.plan ||
    old.to !== edited.to;
  if (old.investment?.role) {
    if (changed)
      throw Error(
        "Чтобы изменить тип связанной операции, отмените её и создайте новую запись в карточке инструмента",
      );
    if (moved && old.investment.tradeId)
      throw Error(
        "Счёт и дата связанного расхода изменяются в исходной сделке",
      );
    if (old.investment.withheld && old.amount !== edited.amount)
      return ask(
        "Изменить сумму чистого поступления? Удержанный налог сохранится без изменений.",
      );
    return true;
  }
  const charges = linkedCharges(next, old);
  if (!charges.length) return true;
  if (changed)
    throw Error(
      "Сделка связана с комиссией или налогом. Для смены инструмента или типа отмените всю сделку и создайте новую",
    );
  if (
    !moved &&
    old.amount === edited.amount &&
    old.quantity === edited.quantity
  )
    return true;
  if (
    !ask(
      "Изменить сделку? Связанные комиссии и налоги сохранят суммы и перейдут на дату и счёт сделки. Проверьте их после сохранения.",
    )
  )
    return false;
  if (moved) {
    next.history.push(...charges);
    const ids = new Set(charges.map((o) => o.id));
    next.ops = next.ops.map((o) =>
      ids.has(o.id) ? { ...o, from: edited.from, date: edited.date } : o,
    );
  }
  return true;
}
