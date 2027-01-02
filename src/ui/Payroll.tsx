import { useFormDraft } from "../storage/drafts";
import { useState, type FormEvent } from "react";
import { salaryPlan } from "../core/payroll";
import type { Journal } from "../core/journal";
import { rubles } from "../core/ledger";
import { MoneyInput, readRubleInput } from "./MoneyInput";
import { shiftDay, workDays, type Shift } from "../core/schedule";
import { dateLabel, monthAt } from "../core/time";

export type CalendarProps = {
  j: Journal;
  asOf: string;
  extended?: boolean;
  openOperation?: (id: string) => void;
  busy?: boolean;
  save?: (j: Journal, done: () => void) => void;
};

export function Payroll({
  j,
  asOf,
  busy,
  save,
  expanded,
}: CalendarProps & { expanded?: boolean }) {
  const work = useFormDraft<null>("salary");
  const fields = work.initial?.fields;
  const [month, choose] = useState(
    String(fields?.month || monthAt(asOf.slice(0, 7), 1)),
  );
  const [before, toggle] = useState(fields?.basis === "before"),
    [extra, third] = useState(fields?.extra === true),
    [once, single] = useState(fields?.frequency === "once");
  const [balance, recalculate] = useState<number>();
  function updateFinal(form: HTMLFormElement) {
    const data = new FormData(form);
    const value = (key: string) => readRubleInput(String(data.get(key) || "0"));
    try {
      if (!data.get("salary") || !data.get("advance") || data.get("worked"))
        return recalculate(undefined);
      const net = data.get("override")
        ? value("override")
        : value("salary") - value("withheld");
      const final = net - value("advance") - value("third");
      recalculate(final > 0 ? final : undefined);
    } catch {
      recalculate(undefined);
    }
  }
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
    const optional = (k: string) =>
      get(k) ? readRubleInput(get(k)) : undefined;
    try {
      const data = salaryPlan(
        j,
        {
          employer: get("employer"),
          starts: get("starts") || undefined,
          from: get("from"),
          month,
          amount: readRubleInput(get("salary")),
          withheld: before ? readRubleInput(get("withheld")) : undefined,
          accrued: once ? optional("accrued") : undefined,
          netOverride: optional("override"),
          worked: once && get("worked") ? Number(get("worked")) : undefined,
          norm: once && get("norm") ? Number(get("norm")) : undefined,
          settlement: Number(get("settlement")),
          settlementNextMonth: f.has("settlementNextMonth"),
          parts: [
            {
              day: Number(get("advanceDay")),
              amount: readRubleInput(get("advance")),
            },
            ...(extra
              ? [
                  {
                    day: Number(get("thirdDay")),
                    amount: readRubleInput(get("third")),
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
    <details
      className="sigCard sigForm"
      open={work.initial || expanded ? true : undefined}
    >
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
            work.record(e.currentTarget, null);
            updateFinal(e.currentTarget);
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
            Дата начала действия, если месяц неполный
            <input type="date" name="starts" min={month + "-01"} />
          </label>
          <label>
            Периодичность
            <select
              name="frequency"
              value={once ? "once" : "repeat"}
              onChange={(e) => single(e.target.value === "once")}
            >
              <option value="repeat">Ежемесячно</option>
              <option value="once">Один месяц</option>
            </select>
          </label>
          <label>
            Основа расчёта
            <select
              name="basis"
              value={before ? "before" : "net"}
              onChange={(e) => toggle(e.target.value === "before")}
            >
              <option value="net">После удержаний</option>
              <option value="before">До удержаний</option>
            </select>
          </label>
          <label>
            Сумма за полный месяц, ₽
            <MoneyInput name="salary" required />
          </label>
          {before && (
            <label>
              Удержания за расчётный период, ₽
              <MoneyInput name="withheld" required />
            </label>
          )}
          {once && (
            <>
              <label>
                Начислено по расчётному листку, ₽
                <MoneyInput name="accrued" />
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
            <MoneyInput name="advance" required />
          </label>
          <label>
            <input
              type="checkbox"
              name="extra"
              checked={extra}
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
                <MoneyInput name="third" required />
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
            <MoneyInput name="override" />
          </label>
          {balance !== undefined && (
            <output>К окончательному расчёту · {rubles(balance)}</output>
          )}
          <label>
            <input type="checkbox" name="replace" /> Заменить планы этого
            работодателя{" "}
            {once ? "только за выбранный месяц" : "с выбранного месяца"}
          </label>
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
