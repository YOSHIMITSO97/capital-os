import { useDraft, type FormDraft } from "../storage/drafts";
import { Delta, Hint } from "./Details";
import { Badge, MarketDesk, type Save } from "./Instrument";
import { instruments } from "../core/instruments";
import { today } from "../core/time";
import { Plus } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { portfolio } from "../core/portfolio";
import type { Journal } from "../core/journal";
import { rubles } from "../core/ledger";
import { dateLabel } from "../core/time";
import "./portfolio.css";

const signed = (n: number) => (
  <Delta value={n}>{(n > 0 ? "+" : "") + rubles(n)}</Delta>
);
const pct = (n: number) =>
  n.toLocaleString("ru-RU", { style: "percent", maximumFractionDigits: 2 });
const roi = (n: number, b: number) => (b ? pct(n / b) : "Нет базы");
export function Portfolio({
  journal,
  month,
  picker,
  navigate,
  save,
}: {
  save: Save;
  journal: Journal;
  month: string;
  picker: ReactNode;
  navigate: (page: string, action?: "buy" | "sell" | "value") => void;
}) {
  const work = useDraft<FormDraft<{ id: string }>>("instrument");
  const [desk, show] = useState<string | null>(work.initial?.meta.id ?? null);

  const p = useMemo(() => {
    try {
      return portfolio(journal, month);
    } catch {
      return null;
    }
  }, [journal, month]);
  if (desk !== null)
    return (
      <MarketDesk
        journal={journal}
        save={save}
        initial={desk}
        close={() => show(null)}
      />
    );
  if (!p)
    return (
      <article>
        {picker}
        <p role="alert">
          Не удалось рассчитать портфель. Проверьте период и суммы операций.
        </p>
      </article>
    );
  const positions = new Map(journal.items.map((a) => [a.key, a]));
  const account = journal.items.some(
    (i) => i.kind === "account" && !i.archived,
  );
  const active = p.rows.some((r) => !r.archived);
  return (
    <section className="invest" aria-label="Инвестиционный портфель">
      <div className="marketHead">
        <h2>Портфель</h2>
        <button onClick={() => show("")}>
          <Plus size={18} /> Каталог
        </button>
      </div>
      {picker}
      {p.saleConflictCount > 0 && (
        <p role="alert">
          Списание при продаже расходится с долей инструмента. Проверьте
          предыдущие оценки и сделки до использования итогов.
        </p>
      )}
      <article className="hero">
        <details className="fold" open>
          <summary>Стоимость портфеля</summary>
          <strong>{rubles(p.value)}</strong>
          <p>Результат за месяц · {signed(p.change)}</p>
          <small>
            С начала учёта · {signed(p.result)}
            {p.basis > 0 && " · " + roi(p.result, p.basis)}
          </small>
          {p.value > 0 && (
            <div className="mix">
              {p.rows.map((r, i) => (
                <span
                  key={r.key}
                  style={{
                    width: r.share * 100 + "%",
                    background: ["#79e5ce", "#97baff", "#ffcf82", "#daafff"][
                      i % 4
                    ],
                  }}
                />
              ))}
            </div>
          )}
        </details>
      </article>
      <article className="marketTools">
        <details className="fold" open>
          <summary>Операции</summary>
          <small>Цены вводятся вручную</small>
          {!p.rows.length && (
            <p>
              Выберите инструмент в каталоге или создайте свой в «Моих активах».
            </p>
          )}
          <div className="chips">
            <button onClick={() => navigate("Активы")}>Мои активы</button>
            {active && !account && (
              <button onClick={() => navigate("Счета")}>Добавить счёт</button>
            )}
            {active && account && (
              <>
                <button onClick={() => navigate("Операции", "buy")}>
                  Записать покупку
                </button>
                <button onClick={() => navigate("Операции", "sell")}>
                  Записать продажу
                </button>
              </>
            )}
            {active && (
              <button onClick={() => navigate("Операции", "value")}>
                Переоценить
              </button>
            )}
          </div>
          <Hint label="Как вести портфель">
            <small>
              Ручной учёт в рублях. Покупки и продажи только записываются в
              журнал. Для переоценки укажите полную новую стоимость позиции.
            </small>
          </Hint>
        </details>
      </article>
      {!!p.rows.length && (
        <>
          <article>
            <details className="fold" open>
              <summary>Структура портфеля</summary>
              {p.rows.map((r, index) => {
                const position = positions.get(r.key);
                const item =
                  position?.customInstrument ??
                  instruments.get(position?.instrument ?? "");
                return (
                  <details key={r.key} className="holding">
                    <summary>
                      <span className="positionLine">
                        <Badge item={item} />
                        <span>
                          <b>
                            {r.name}
                            {r.archived && " · архив"}
                          </b>
                          <small>
                            {item?.symbol ?? "Вручную"} · {pct(r.share)}
                          </small>
                        </span>
                      </span>
                      <div className="hold-bar">
                        <span
                          style={{
                            width: 100 * r.share + "%",
                            background: [
                              "#0fb295",
                              "#5888ef",
                              "#dd962b",
                              "#ae77df",
                            ][index % 4],
                          }}
                        />
                      </div>
                      {rubles(r.value)} · за месяц {signed(r.change)}
                    </summary>
                    {item && (
                      <button className="link" onClick={() => show(item.id)}>
                        Открыть карточку · сегодня
                      </button>
                    )}
                    <HistoryLine journal={journal} id={r.key} month={month} />
                    <p>Последняя запись · {dateLabel(r.last)}</p>
                    <small>
                      {r.mark.approximate
                        ? "Приблизительная оценка"
                        : "Последняя оценка или покупка"}{" "}
                      · {dateLabel(r.mark.date)} · {r.mark.source}
                    </small>
                    <p>
                      Получено после удержаний · {rubles(r.income)}
                      <br />
                      Удержано до зачисления (справочно) · {rubles(r.withheld)}
                      <br />
                      Комиссии · {rubles(r.fees)}
                      <br />
                      Налоги отдельным списанием · {rubles(r.taxes)}
                    </p>
                    {r.methods ? (
                      <details>
                        <summary>Лоты и себестоимость</summary>
                        {(
                          [
                            ["FIFO", r.methods.fifo],
                            ["Средневзвешенная", r.methods.average],
                          ] as const
                        ).map(([name, method]) => (
                          <p key={name}>
                            <b>{name}</b>
                            <br />
                            Себестоимость остатка · {rubles(method.basis)}
                            <br />
                            Реализовано по сделкам · {signed(method.realised)}
                            <br />
                            Нереализовано · {signed(method.unrealised)}
                          </p>
                        ))}
                        <small>
                          FIFO списывает старшие лоты первыми. Средняя стоимость
                          пересчитывается после каждой покупки. В себестоимость
                          входят комиссии покупки. Начальную оценку используем
                          как стоимость на старте. К результатам сделок
                          прибавляем чистые выплаты отдельно.
                        </small>
                        <LotHistory lots={r.methods.lots} />
                      </details>
                    ) : (
                      <small>
                        Позиция без количества. Для учёта лотов добавьте
                        инструмент через каталог.
                      </small>
                    )}
                    <p>
                      На старте · {rubles(r.opening)}
                      <br />
                      Покупки · {rubles(r.purchases)}
                      <br />
                      Продажи · {rubles(r.sales)}
                    </p>
                    <b>
                      С начала учёта · {signed(r.result)} ·{" "}
                      {roi(r.result, r.basis)}
                    </b>
                  </details>
                );
              })}
            </details>
          </article>
          <article>
            <details>
              <summary>Расчёт результата за месяц</summary>
              <p>
                На начало · {rubles(p.start)}
                <br />
                Начальные остатки новых позиций · {rubles(p.added)}
                <br />
                Покупки · {rubles(p.bought)}
                <br />
                Продажи · {rubles(p.sold)}
                <br />
                Чистые выплаты за вычетом комиссий и отдельных налогов ·{" "}
                {signed(p.monthNet)}
              </p>
              <b>Итого за месяц · {signed(p.change)}</b>
              <details>
                <summary>Как считаем результат</summary>
                <p>
                  Из конечной оценки вычитаем начальную, новые остатки и
                  покупки. Прибавляем выручку от продаж. Учитываем только
                  проведённые операции по выбранный месяц включительно, в
                  текущем месяце — по сегодня.
                </p>
                <p>
                  С начала учёта вложено {rubles(p.basis)}, получено от продаж{" "}
                  {rubles(p.sales)}. Простой ROI равен результату с начала
                  учёта, делённому на начальные оценки и все покупки. Это
                  совокупный показатель без пересчёта на год.
                </p>
                <small>
                  Котировки автоматически не обновляются. Учитываем только
                  связанные выплаты, комиссии и налоги. Старые операции без
                  связи с инструментом остаются только в журнале. Это
                  управленческий результат, а не расчёт налоговой базы.
                </small>
              </details>
            </details>
          </article>
        </>
      )}
    </section>
  );
}

function LotHistory({
  lots,
}: {
  lots: NonNullable<
    ReturnType<typeof portfolio>["rows"][number]["methods"]
  >["lots"];
}) {
  const [offset, setOffset] = useState(0);
  const pages = Math.max(1, Math.ceil(lots.length / 20));
  const page = Math.min(offset, pages - 1);
  // Newest lots first. Rendering all closed and open lots in a collapsed
  // details section would add thousands of invisible nodes on long histories.
  const end = lots.length - page * 20;
  return (
    <>
      <p>История лотов · остатки FIFO</p>
      {pages > 1 && (
        <div className="chips">
          <button disabled={!page} onClick={() => setOffset(page - 1)}>
            Новее
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button
            disabled={page + 1 === pages}
            onClick={() => setOffset(page + 1)}
          >
            Старше
          </button>
        </div>
      )}
      {lots
        .slice(Math.max(0, end - 20), end)
        .reverse()
        .map((lot, i) => (
          <p key={end - i}>
            {dateLabel(lot.date)} · {lot.quantity} шт. за {rubles(lot.cost)}
            <br />
            <small>
              Осталось {lot.remaining} шт. на {rubles(lot.basis)}
            </small>
          </p>
        ))}
    </>
  );
}

function HistoryLine({
  journal,
  id,
  month,
}: {
  journal: Journal;
  id: string;
  month: string;
}) {
  const pos = journal.items.find((i) => i.key === id)!;
  const cutoff = month === today().slice(0, 7) ? today() : month + "-31";
  const values = [pos.opening];
  for (const o of journal.ops
    .filter(
      (o) =>
        !o.void &&
        !o.plan &&
        o.date <= cutoff &&
        (o.kind === "value"
          ? o.from === id
          : (o.kind === "buy" || o.kind === "sell") && o.to === id),
    )
    .sort((a, b) => a.date.localeCompare(b.date))) {
    values.push(
      o.kind === "value"
        ? o.amount
        : values[values.length - 1] +
            (o.kind === "buy" ? o.amount : -o.bookValue!),
    );
  }
  if (values.length < 2) return null;
  const points = values.slice(-30),
    min = Math.min(...points),
    max = Math.max(...points);
  return (
    <div>
      <Hint label="Что показывает график">
        Стоимость позиции после операций, включая покупки и продажи.
      </Hint>
      <svg
        role="img"
        aria-label="Изменение стоимости позиции"
        viewBox="0 0 300 68"
      >
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          points={points
            .map((v, i) =>
              [
                3 + (i * 294) / (points.length - 1),
                max === min ? 34 : 64 - (60 * (v - min)) / (max - min),
              ].join(","),
            )
            .join(" ")}
        />
      </svg>
    </div>
  );
}

export function PortfolioTile({
  journal,
  day,
  open,
}: {
  journal: Journal;
  day: string;
  open: () => void;
}) {
  const p = useMemo(() => {
    try {
      return portfolio(journal, day.slice(0, 7), day);
    } catch {
      return null;
    }
  }, [journal, day]);
  if (!p)
    return (
      <button className="link" onClick={open}>
        Проверить портфель →
      </button>
    );
  return (
    <button className="marketTile" onClick={open} aria-label="Открыть портфель">
      <b>{rubles(p.value)}</b>
      <span className="tileDelta">{signed(p.change)} за месяц</span>
      {p.value > 0 && (
        <span className="mix">
          {p.rows
            .filter((r) => r.value)
            .map((r, i) => (
              <span
                key={r.key}
                style={{
                  width: r.share * 100 + "%",
                  background: ["#0fb295", "#5888ef", "#dd962b", "#ae77df"][
                    i % 4
                  ],
                }}
              />
            ))}
        </span>
      )}
    </button>
  );
}
