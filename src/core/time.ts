const zone = "Europe/Moscow";
export const today = (instant = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(instant);
export const moscow = (value: string | number) =>
  new Date(value).toLocaleString("ru-RU", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }) + " МСК";
export const dateLabel = (date: string) => date.split("-").reverse().join(".");
export function monthAt(month: string, delta: number) {
  const d = new Date(month + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
}
