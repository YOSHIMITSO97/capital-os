const rubles = new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoney(value: number) {
  const rounded = rubles.format(value);
  return (
    (rounded === rubles.format(-0)
      ? "0"
      : rounded.replace(/\s/g, ".").replace(/,00$/, "")) + " ₽"
  );
}
