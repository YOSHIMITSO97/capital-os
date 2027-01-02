import { useState } from "react";
import type { Operation } from "../core/journal";
import type { EventRule } from "../core/schedule";

export const expenseCategories = [
  "Жильё",
  "Коммунальные услуги",
  "Интернет",
  "Мобильная связь",
  "Подписки",
  "Транспорт",
  "Страхование",
  "Кредиты",
  "Рассрочки",
  "Личные долги",
  "Спорт",
  "Образование",
  "Налоги",
  "Другие расходы",
];
const frequencies = {
  d1: "Ежедневно",
  d7: "Еженедельно",
  d14: "Каждые две недели",
  "1": "Ежемесячно",
  "3": "Ежеквартально",
  "6": "Раз в полгода",
  "12": "Ежегодно",
  dates: "Собственное расписание",
};
function setting(o?: Operation) {
  return o?.event?.dates
    ? "dates"
    : o?.event?.everyDays
      ? "d" + o.event.everyDays
      : String(o?.interval ?? 1);
}
export function frequency(o: Operation) {
  return (
    frequencies[setting(o) as keyof typeof frequencies]?.toLowerCase() ??
    "по расписанию"
  );
}
export function IntervalFields({
  o,
  initial,
}: {
  o?: Operation;
  initial?: string;
}) {
  const [recurrence, choose] = useState(initial || setting(o));
  return (
    <>
      <label>
        Интервал повторения
        <select
          name="interval"
          value={recurrence}
          onChange={(e) => choose(e.target.value)}
        >
          {Object.entries(frequencies).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </label>
      {recurrence === "dates" && (
        <label>
          Дополнительные даты через запятую
          <input
            name="customDates"
            placeholder="15.01.2027, 22.02.2027"
            defaultValue={o?.event?.dates?.join(", ")}
            required
          />
          <small>
            Дата операции задаёт первое событие. Впишите остальные даты с годом.
          </small>
        </label>
      )}
    </>
  );
}
export function eventSettings(
  interval: string,
  additional: string,
  date: string,
  o?: Operation,
) {
  if (!interval && o?.event)
    return { event: o.event, ...(o.interval ? { interval: o.interval } : {}) };
  const rule: EventRule = { ...o?.event };
  delete rule.everyDays;
  delete rule.dates;
  if (interval === "dates") {
    const dates = additional
      .split(/[,;\s]+/)
      .filter(Boolean)
      .map((d) => (d.includes(".") ? d.split(".").reverse().join("-") : d))
      .sort();
    if (
      !dates.length ||
      dates.some((d) => d <= date) ||
      new Set(dates).size !== dates.length
    )
      throw Error("Укажите разные даты после первой операции");
    rule.dates = dates;
  } else if (interval.startsWith("d"))
    rule.everyDays = Number(interval.slice(1));
  return {
    ...(!rule.everyDays && !rule.dates
      ? { interval: Number(interval || 1) as Operation["interval"] }
      : {}),
    ...(Object.keys(rule).length ? { event: rule } : {}),
  };
}
