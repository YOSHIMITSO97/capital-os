import { parseMoney } from "../core/ledger";
import type { Row } from "./model";

type Payment = NonNullable<Row["schedule"]>[number];

export function reviseSchedule(row: Row, schedule: Payment[]): Partial<Row> {
  const date = schedule[0]?.date;
  let amount: number | undefined;
  try {
    const total = schedule.reduce(
      (sum, p) => sum + parseMoney(String(p.amount)),
      0,
    );
    if (Number.isSafeInteger(total)) amount = total / 100;
  } catch {
    /* The same staged validation will block posting. */
  }
  return {
    date,
    schedule,
    amount,
    manual: true,
    fields: { ...row.fields, dueDate: date },
  };
}

export function changeScheduleYear(row: Row, year: number) {
  const entries = row.schedule!;
  const delta = year - Number(entries[0].date.slice(0, 4));
  const move = (d: string) => String(+d.slice(0, 4) + delta) + d.slice(4);
  const updated = reviseSchedule(
    row,
    entries.map((item) => ({ ...item, date: move(item.date) })),
  );
  if (row.fields.fundedMonth)
    updated.fields!.fundedMonth = move(row.fields.fundedMonth);
  return updated;
}
