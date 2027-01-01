import {useFormDraft} from "../storage/drafts";
import { useState, type FormEvent } from "react";
import { salaryPlan } from "../core/payroll";
import type { Journal } from "../core/journal";
import { parseMoney, rubles } from "../core/ledger";
import { shiftDay, workDays, type Shift } from "../core/schedule";
import { dateLabel, monthAt } from "../core/time";

export type CalendarProps = {
  j: Journal;
  asOf: string;
  extended?: boolean;
  busy?: boolean;
  save?: (j: Journal, done: () => void) => void;
};

export function Payroll({ j, asOf, busy, save }: CalendarProps) {
  const work=useFormDraft<null>("salary");
  const fields=work.initial?.fields;
  const [month, choose] = useState(String(fields?.month||monthAt(asOf.slice(0, 7), 1)));
  const [before, toggle] = useState(fields?.basis==="before"),
    [extra, third] = useState(fields?.extra===true),
    [once, single] = useState(fields?.frequency==="once");
  const [error, warn] = useState(""),
    [saved, status] = useState(false);
  const [draft, preview] = useState<{
    data: ReturnType<typeof salaryPlan>;
    source: Journal;
  }>();
  const accounts = j.items.filter((a) => a.kind === "account" && !a.archived);
  const proposed = draft?.source === j ? draft.data : undefined;
  const norm =
    month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
      ? workDays(month)
      : undefined;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? "").trim();
    const optional = (k: string) => (get(k) ? parseMoney(get(k)) : undefined);
    try {
      const data = salaryPlan(
        j,
        {
          employer: get("employer"),
          from: get("from"),
          month,
          amount: parseMoney(get("salary")),
          withheld: before ? parseMoney(get("withheld")) : undefined,
          accrued: once ? optional("accrued") : undefined,
          netOverride: optional("override"),
          worked: once && get("worked") ? Number(get("worked")) : undefined,
          norm: once && get("norm") ? Number(get("norm")) : undefined,
          settlement: Number(get("settlement")),
          settlementNextMonth: f.has("settlementNextMonth"),
          parts: [
            {
              day: Number(get("advanceDay")),
              amount: parseMoney(get("advance")),
            },
            ...(extra
              ? [
                  {
                    day: Number(get("thirdDay")),
                    amount: parseMoney(get("third")),
                  },
                ]
              : []),
          ],
          shift: get("shift") as Shift,
          repeat: !once,
        },
        () => crypto.randomUUID(),
        f.has("replace"),
      );
      warn("");
      preview({ data, source: j });
    } catch (e) {
      warn(e instanceof Error ? e.message : "Не удалось составить график");
    }
  }
  return (
    <details className="sigCard sigForm" open={work.initial?true:undefined}>
      <summary>Зарплата и аванс</summary>
      {!accounts.length ? (
        <p>Для графика поступлений добавьте счёт.</p>
      ) : (
        <form
          method="post"
          autoComplete="off"
          className="sigForm"
          onSubmit={submit}
          ref={work.attach}
          onChange={(e) => {
            work.record(e.currentTarget,null);
            preview(undefined);
            status(false);
            warn("");
          }}
        >
          <small>
            График ожидаемых выплат по одному работодателю. Фактические
            поступления внесите как доходы, затем свяжите с планом в бюджете.
            Для премии, отпускных или больничного добавьте отдельную операцию.
          </small>
          <label>
            Работодатель
            <input name="employer" maxLength={80} required />
          </label>
          <label>
            Счёт зачисления
            <select name="from">
              {accounts.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Первый расчётный месяц
            <input
              type="month"
              name="month"
              value={month}
              onChange={(e) => choose(e.target.value)}
              required
            />
          </label>
          <label>
            Периодичность
            <select
              name="frequency" value={once ? "once" : "repeat"}
              onChange={(e) => single(e.target.value === "once")}
            >
              <option value="repeat">Ежемесячно</option>
              <option value="once">Один месяц</option>
            </select>
          </label>
          <label>
            Основа расчёта
            <select
              name="basis" value={before ? "before" : "net"}
              onChange={(e) => toggle(e.target.value === "before")}
            >
              <option value="net">После удержаний</option>
              <option value="before">До удержаний</option>
            </select>
          </label>
          <label>
            Сумма за полный месяц, ₽
            <input name="salary" inputMode="decimal" required />
          </label>
          {before && (
            <label>
              Удержания за расчётный период, ₽
              <input name="withheld" inputMode="decimal" required />
            </label>
          )}
          {once && (
            <>
              <label>
                Начислено по расчётному листку, ₽
                <input name="accrued" inputMode="decimal" />
              </label>
              <small>
                Начисление справочное. Для пропорционального прогноза укажите
                число отработанных дней. Удержания вычитаются после пересчёта по
                дням.
              </small>
              <label>
                Отработано дней
                <input name="worked" type="number" min={1} max={31} />
              </label>
              <label>
                Норма рабочих дней
                <input
                  key={month}
                  name="norm"
                  type="number"
                  min={1}
                  max={31}
                  defaultValue={norm}
                />
              </label>
            </>
          )}
          <label>
            Число окончательного расчёта
            <input type="number" name="settlement" min={1} max={31} required />
          </label>
          <label>
            <input type="checkbox" name="settlementNextMonth" /> Окончательный
            расчёт в следующем месяце
          </label>
          <label>
            Число аванса
            <input type="number" name="advanceDay" min={1} max={31} required />
          </label>
          <label>
            Аванс к получению, ₽
            <input name="advance" inputMode="decimal" required />
          </label>
          <label>
            <input
              type="checkbox"
              name="extra" checked={extra}
              onChange={(e) => third(e.target.checked)}
            />{" "}
            Третья выплата
          </label>
          {extra && (
            <>
              <label>
                Число третьей выплаты
                <input
                  type="number"
                  name="thirdDay"
                  min={1}
                  max={31}
                  required
                />
              </label>
              <label>
                Третья выплата к получению, ₽
                <input name="third" inputMode="decimal" required />
              </label>
            </>
          )}
          <label>
            Если выплата в выходной
            <select name="shift">
              <option value="earlier">На предыдущий рабочий день</option>
              <option value="none">По указанным датам</option>
              <option value="later">На следующий рабочий день</option>
            </select>
          </label>
          <small>
            Пятидневка РФ. Учтены федеральные переносы 2026 и 2027 годов. За их
            пределами учитываются суббота, воскресенье и основные праздничные
            даты. Сверьте правила работодателя.
          </small>
          <label>
            Вручную заменить прогноз на руки, ₽
            <input name="override" inputMode="decimal" />
          </label>
          {!once && (
            <label>
              <input type="checkbox" name="replace" /> Заменить планы этого
              работодателя с выбранного месяца
            </label>
          )}
          <button type="submit" disabled={busy}>
            Проверить график
          </button>
          {error && <p role="alert">{error}</p>}
          {proposed && (
            <>
              <p>
                План до переносов · {rubles(proposed.net)}. Даты первых выплат с
                учётом переносов
              </p>
              {proposed.proposed.map((o) => (
                <div className="sigRow" key={o.id}>
                  {dateLabel(shiftDay(o.date, o.shift))} · {o.category}
                  <b>{rubles(o.amount)}</b>
                </div>
              ))}
              <small>
                Полный оклад не добавляется сверх выплат. План не меняет текущий
                остаток.
              </small>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() =>
                  save?.(proposed.next, () => {
                    preview(undefined);
                    work.clearDraft();
                    status(true);
                  })
                }
              >
                Сохранить график
              </button>
            </>
          )}
          {saved && (
            <p role="status">
              График сохранён. Поступления ожидаются в календаре.
            </p>
          )}
        </form>
      )}
    </details>
  );
}
