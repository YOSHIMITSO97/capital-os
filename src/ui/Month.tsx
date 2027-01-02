import { reconcile } from "../core/reconcile";
import { type Journal, type Operation, types } from "../core/journal";
import { dateLabel } from "../core/time";
import { rubles } from "../core/ledger";
export function Month({
  j,
  asOf,
  save,
}: {
  j: Journal;
  asOf: string;
  save?: (j: Journal, done: () => void) => void;
}) {
  let review;
  try {
    review = reconcile(j, asOf);
  } catch {
    return (
      <article role="alert">Проверьте суммы планов текущего месяца.</article>
    );
  }
  const { timeline, rows, matches, unknown } = review;
  const gap = timeline.entries.find((d) => d.low < 0);
  const label = (o: Operation) =>
    [types[o.kind], dateLabel(o.date), o.category, o.note, rubles(o.amount)]
      .filter(Boolean)
      .join(" · ");
  return (
    <article>
      <h2>До конца месяца</h2>
      <div className="row metric">
        <span>Прогноз остатка</span>
        <b>{rubles(timeline.closing)}</b>
      </div>
      <p>
        Минимум {rubles(timeline.minimum)}
        {gap && " · дефицит " + dateLabel(gap.date)}
      </p>
      <small>
        От доступных денег на {dateLabel(asOf)}. Сначала списания, затем
        поступления. Просроченные расходы и платежи учтены сегодня, задержанные
        доходы исключены.
      </small>
      {unknown.length > 0 && (
        <p>
          Нет даты или суммы платежа, из расчёта исключены долги —{" "}
          {unknown.join(", ")}
        </p>
      )}
      {timeline.entries.length > 0 && (
        <details>
          <summary>Календарь остатка</summary>
          {timeline.entries.map((d) => (
            <p key={d.date}>
              {dateLabel(d.date)} · {rubles(d.closing)} · минимум{" "}
              {rubles(d.low)}
            </p>
          ))}
        </details>
      )}
      {save ? (
        <>
          <h3>Сверка планов</h3>
          <p>
            Свяжите доходы и расходы со своего счёта с планами вручную. До
            сверки план учитывается полностью. Обычные платежи по долгу
            засчитываются по порядку дат. Явный план заменяет график этого
            месяца. Досрочные платежи сверяются отдельно.
          </p>
          {rows.length === 0 && <p>Нет планов на этот месяц</p>}
          {rows.map((r, i) => (
            <p key={i}>
              {dateLabel(r.date)} ·{" "}
              {r.kind === "loan" ? "Платёж" : types[r.kind]} · {r.name}
              <br />
              План {rubles(r.target)} · факт {rubles(r.fact)}
              <br />
              <b>
                {r.overdue
                  ? "Просрочено"
                  : r.remaining
                    ? "Осталось"
                    : "Выполнено"}
                {r.remaining ? " " + rubles(r.remaining) : ""}
              </b>
            </p>
          ))}
          {matches.map(({ o, choices, id }) => (
            <label key={o.id}>
              Факт · {j.items.find((x) => x.key === o.from)?.name} · {label(o)}
              <select
                style={{ maxWidth: "100%" }}
                value={id ?? ""}
                onChange={(e) => {
                  const next = structuredClone(j);
                  next.history.push(o);
                  const x = next.ops.find((x) => x.id === o.id)!;
                  if (e.target.value)
                    x.planId = choices.find(
                      (c) => c.id === e.target.value,
                    )!.reference;
                  else delete x.planId;
                  save(next, () => {});
                }}
              >
                <option value="">Без привязки</option>
                {choices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {label(p)}
                    {p.regular ? " · повторяется" : ""}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </>
      ) : (
        <p>
          Сверка доступна в бюджете. Остаток и непогашенный долг переходят в
          следующий месяц.
        </p>
      )}
    </article>
  );
}
