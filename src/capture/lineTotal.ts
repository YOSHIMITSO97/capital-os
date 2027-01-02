import type { Candidate } from "./parseCapture";
import { parseMoney } from "../core/ledger";

// Inputs are ungrouped major-unit decimals, including imported unit prices.
// Round once per position, never a unit price, and never add fees or accrued
// interest implicitly. Explicit statement totals may have different terms.
export function positionCents(fields: Candidate["fields"]) {
  const quantity = /^(\d{1,14})(?:[.,](\d{1,8}))?$/.exec(fields.quantity);
  const price = /^(\d{1,14})(?:[.,](\d{1,12}))?$/.exec(fields.price);
  if (!quantity || !price) return;
  const q = quantity[2] ?? "",
    p = price[2] ?? "";
  const count = BigInt(quantity[1] + q);
  if (!count) return;
  const value = count * BigInt(price[1] + p) * 100n;
  const divisor = 10n ** BigInt(q.length + p.length);
  const cents = Number((value + divisor / 2n) / divisor);
  if (!Number.isSafeInteger(cents)) return;
  const amount = cents / 100;
  try {
    return parseMoney(String(amount)) === cents ? cents : undefined;
  } catch {
    return undefined;
  }
}

export function amendLine<T extends Candidate>(row: T, patch: Partial<T>): T {
  const updated = { ...row, ...patch };
  const f = updated.fields;
  if (
    f.calculated === "quantity*price" &&
    (row.fields.quantity !== f.quantity || row.fields.price !== f.price)
  ) {
    const cents = positionCents(f);
    updated.amount = cents === undefined ? undefined : cents / 100;
  }
  return updated;
}
