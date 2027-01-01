const zone = "Europe/Moscow";
const isoDay = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
const localTimestamp = new Intl.DateTimeFormat("ru-RU", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
export const today = (instant = new Date()) => isoDay.format(instant);
export const moscow = (value: string | number) =>
  localTimestamp.format(new Date(value)) + " МСК";
export const dateLabel = (date: string) => date.split("-").reverse().join(".");
export function monthAt(month: string, delta: number) {
  const d = new Date(month + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
}
