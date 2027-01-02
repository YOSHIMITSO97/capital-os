import {RubleField} from "../ui/MoneyInput";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import type { Journal } from "../core/journal";
import { decimal, rubles } from "../core/ledger";
import { dateLabel } from "../core/time";
import {
  addOnly,
  availableBy,
  decisionInputs,
  debitPlan,
  discoveryPages,
  nextUse,
  parts,
  sum22,
  tariff,
} from "./math22";

type Profile = ReturnType<typeof decisionInputs>;
const amount = (text: string) => parts(text) ?? NaN;
const months = (text: string) => (/^\d{1,4}$/.test(text) ? Number(text) : NaN);
const money = rubles;
const percentage = (n: number) =>
  n.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
const touch = { minHeight: 44, minWidth: 44 };
const form = "sigForm";
function Field({
  label,
  value,
  update,
  type = "decimal",
  min,
}: {
  label: string;
  value: string;
  update: (v: string) => void;
  type?: "decimal" | "numeric" | "date";
  min?: string;
}) {
  if (label.includes("₽")) return <label>{label}<RubleField aria-label={label} value={value} onValue={update} style={{width:"100%",minWidth:0,boxSizing:"border-box"}}/></label>;
  return (
    <label>
      {label}
      <input
        type={type === "date" ? "date" : "text"}
        aria-label={label}
        min={min}
        style={{ width: "100%", minWidth: 0, boxSizing: "border-box" }}
        autoComplete="off"
        inputMode={type === "date" ? undefined : type}
        value={value}
        onChange={(e) => update(e.target.value)}
      />
    </label>
  );
}
function Choice({
  label,
  value,
  options,
  update,
}: {
  label: string;
  value: number;
  options: string[];
  update: (v: number) => void;
}) {
  return (
    <label>
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => update(Number(e.target.value))}
      >
        {options.map((name, i) => (
          <option key={i} value={i}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
function Line({ label, value }: { label: string; value: number | string }) {
  return (
    <div
      className="sigRow"
      style={{ overflowWrap: "anywhere", flexWrap: "wrap" }}
    >
      <span>{label}</span>
      <strong>{typeof value === "string" ? value : money(value)}</strong>
    </div>
  );
}
function Result({ children, hint }: { children: ReactNode; hint: string }) {
  return (
    <div role="status" aria-live="polite" className="sigCard">
      {children || <p className="quiet">{hint}</p>}
    </div>
  );
}
function source(name: string, amount?: number, parameter = "", extra = "") {
  return {
    name,
    value: amount === undefined ? "" : decimal(amount),
    parameter,
    extra,
  };
}
type Source = ReturnType<typeof source>;
function Rows({
  kind,
  rows,
  update,
  date,
}: {
  kind: "date" | "floor" | "target";
  rows: Source[];
  update: (rows: Source[]) => void;
  date?: string;
}) {
  const caption =
    kind === "target" ? "Позиция" : kind === "date" ? "Источник" : "Счёт";
  function edit(index: number, change: Partial<Source>) {
    update(rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  }
  function move(index: number, step: number) {
    const next = rows.slice();
    next.splice(index + step, 0, ...next.splice(index, 1));
    update(next);
  }
  return (
    <>
      {rows.map((r, i) => (
        <div className={form + " sigCard"} key={i}>
          <div
            className="sigRow"
            style={{ overflowWrap: "anywhere", flexWrap: "wrap" }}
          >
            <strong>{r.name || caption + " " + (i + 1)}</strong>
            <span>
              {kind === "floor" && rows.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label={"Выше · " + (i + 1)}
                    style={touch}
                    disabled={!i}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp size={18} />
                  </button>
                  <button
                    type="button"
                    style={touch}
                    aria-label={"Ниже · " + (i + 1)}
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={18} />
                  </button>
                </>
              )}
              <button
                type="button"
                style={touch}
                aria-label={"Исключить из расчёта · " + (i + 1)}
                onClick={() => update(rows.filter((_, k) => k !== i))}
              >
                <X size={18} />
              </button>
            </span>
          </div>
          {!r.name && (
            <label>
              Название
              <input
                placeholder={caption + " " + (i + 1)}
                value={r.extra}
                onChange={(e) => edit(i, { extra: e.target.value })}
              />
            </label>
          )}
          <Field
            label={
              kind === "target"
                ? "Оценка, ₽"
                : kind === "floor"
                  ? "Доступный остаток, ₽"
                  : "Сумма, ₽"
            }
            value={r.value}
            update={(value) => edit(i, { value })}
          />
          <Field
            label={
              kind === "date"
                ? "Дата доступности"
                : kind === "target"
                  ? "Целевая доля, %"
                  : "Оставить, ₽"
            }
            type={kind === "date" ? "date" : "decimal"}
            min={date}
            value={r.parameter}
            update={(parameter) => edit(i, { parameter })}
          />
        </div>
      ))}
      <button
        type="button"
        style={touch}
        onClick={() =>
          update([...rows, source("", undefined, kind === "floor" ? "0" : "")])
        }
      >
        <Plus size={16} />{" "}
        {kind === "target"
          ? "Добавить позицию"
          : kind === "date"
            ? "Добавить источник"
            : "Добавить счёт"}
      </button>
    </>
  );
}
const nameOf = (r: Source, i: number) => r.name || r.extra || "№ " + (i + 1);
function Access({ p }: { p: Profile }) {
  const [rows, set] = useState(() =>
    p.accounts.flatMap((a) => [
      ...(a.accessible ? [source(a.name, a.accessible, p.date)] : []),
      ...(a.locked ? [source(a.name + " · ограничено", a.locked)] : []),
    ]),
  );
  const [need, pay] = useState(""),
    [date, pick] = useState(p.date);
  const result =
    date >= p.date && rows.every((r) => r.parameter >= p.date)
      ? availableBy(
          rows.map((r) => ({ date: r.parameter, amount: amount(r.value) })),
          date,
          amount(need),
        )
      : undefined;
  return (
    <>
      <p className="quiet">
        Суммы складываются по датам доступности. Укажите дату снятия ограничений
        или исключите источник. Будущие расходы и проценты не учтены.
      </p>
      <Field label="Сумма покупки, ₽" value={need} update={pay} />
      <Field
        label="Дата оплаты"
        value={date}
        update={pick}
        type="date"
        min={p.date}
      />
      <Result hint="Укажите положительную сумму покупки и хотя бы один источник. Для всех сумм нужны даты не раньше сегодняшней.">
        {result && (
          <>
            <Line label="Доступно к оплате" value={result.available} />
            <Line
              label={result.gap < 0 ? "Не хватает" : "Остаток"}
              value={Math.abs(result.gap)}
            />
            <Line
              label="Первая дата покрытия"
              value={
                result.found ? dateLabel(result.found) : "Недостаточно средств"
              }
            />
            {result.calendar.map((c) => (
              <Line
                key={c.date}
                label={"Итого к " + dateLabel(c.date)}
                value={c.running}
              />
            ))}
          </>
        )}
      </Result>
      <Rows kind="date" rows={rows} update={set} date={p.date} />
    </>
  );
}
function Redirect({ p }: { p: Profile }) {
  const [debt, chooseDebt] = useState(0),
    [goal, chooseGoal] = useState(0),
    [first, order] = useState(0);
  const payment = (i: number) =>
    p.debts[i]?.payment ? decimal(p.debts[i].payment) : "";
  const gap = (i: number) => (p.goals[i] ? decimal(p.goals[i].gap) : "");
  const [monthly, pay] = useState(payment(0)),
    [goalGap, save] = useState(gap(0)),
    [duration, term] = useState("12"),
    [reserve, secure] = useState("");
  const result = nextUse(
    amount(monthly),
    months(duration),
    amount(reserve),
    amount(goalGap),
    !!first,
  );
  return (
    <>
      <p className="quiet">
        Сценарий начинается после закрытия долга. Бывший платёж каждый месяц
        распределяется по приоритету, без процентов. Укажите два независимых
        направления. Если одно не требуется, укажите 0.
      </p>
      {!!p.debts.length && (
        <Choice
          label="Платёж из профиля"
          value={debt}
          options={p.debts.map((d) => d.name)}
          update={(i) => {
            chooseDebt(i);
            pay(payment(i));
          }}
        />
      )}
      <Field label="После погашения в месяц, ₽" value={monthly} update={pay} />
      <Field
        label="Период, мес."
        value={duration}
        update={term}
        type="numeric"
      />
      {!!p.goals.length && (
        <Choice
          label="Цель из профиля"
          value={goal}
          options={p.goals.map((g) => g.name)}
          update={(i) => {
            chooseGoal(i);
            save(gap(i));
          }}
        />
      )}
      <Field label="Осталось до цели, ₽" value={goalGap} update={save} />
      <Field label="Не хватает в резерве, ₽" value={reserve} update={secure} />
      <Choice
        label="Приоритет"
        value={first}
        options={["Сначала резерв", "Сначала цель"]}
        update={order}
      />
      <Result hint="Укажите ежемесячный платёж, целое число месяцев и обе недостающие суммы.">
        {result && (
          <>
            <Line label="Высвободится" value={result.total} />
            <Line label="В резерв" value={result.reserve} />
            <Line label="На цель" value={result.goal} />
            <Line label="Остаток" value={result.remainder} />
          </>
        )}
      </Result>
    </>
  );
}
function Debit({ p }: { p: Profile }) {
  const [rows, set] = useState(() =>
    p.accounts.map((a) => source(a.name, a.accessible, "0")),
  );
  const [need, pay] = useState("");
  const result = debitPlan(
    rows.map((r) => ({ balance: amount(r.value), floor: amount(r.parameter) })),
    amount(need),
  );
  return (
    <>
      <p className="quiet">
        Оплата идёт сверху вниз в пределах доступных сумм. Стрелками измените
        приоритет. Защищённый остаток задаётся отдельно. Ограниченные средства
        исключены.
      </p>
      <Field label="Сумма платежа, ₽" value={need} update={pay} />
      <Result hint="Нужны сумма платежа и хотя бы один счёт. Защищённый остаток не может превышать доступную сумму.">
        {result && (
          <>
            <Line label="К списанию" value={result.covered} />
            <Line label="Не хватает" value={result.left} />
            {result.draws.map((d, i) => (
              <div key={i}>
                <Line label={nameOf(rows[i], i)} value={d.debit} />
                <small>Останется доступно {money(d.after)}</small>
              </div>
            ))}
          </>
        )}
      </Result>
      <Rows kind="floor" rows={rows} update={set} />
    </>
  );
}
function SwitchPlan() {
  const labels = [
    "Оборот в месяц, ₽",
    "Текущая плата в месяц, ₽",
    "Текущая комиссия, %",
    "Новая плата в месяц, ₽",
    "Новая комиссия, %",
    "Расходы на переход, ₽",
    "Период, мес.",
  ];
  const [values, set] = useState(["", "", "", "", "", "", "12"]);
  const [volume, base, rate, newBase, newRate, setup] = values.map(amount);
  const result = tariff(
    volume,
    base,
    rate,
    newBase,
    newRate,
    setup,
    months(values[6]),
  );
  return (
    <>
      <p className="quiet">
        Для каждого месяца используется одинаковый оборот. Комиссия округляется
        один раз за месяц. Минимальные комиссии за операции и ступени тарифов не
        учтены.
      </p>
      {labels.map((label, i) => (
        <Field
          key={label}
          label={label}
          value={values[i]}
          type={i === 6 ? "numeric" : "decimal"}
          update={(value) => set(values.map((v, k) => (k === i ? value : v)))}
        />
      ))}
      <Result hint="Заполните все поля, включая нулевые расходы. Ставки от 0 до 100%, период в полных месяцах.">
        {result && (
          <>
            <Line label="Текущие расходы в месяц" value={result.current} />
            <Line label="Новые расходы в месяц" value={result.next} />
            <Line label="Экономия в месяц" value={result.saving} />
            <Line
              label="Окупаемость"
              value={
                result.breakEven === null
                  ? result.saving === 0 && setup === 0
                    ? "Затраты одинаковы"
                    : "Не окупается"
                  : result.breakEven === 0
                    ? "Без затрат на переход"
                    : result.breakEven + " мес."
              }
            />
            <Line
              label={
                result.net < 0 ? "Переплата за период" : "Экономия за период"
              }
              value={Math.abs(result.net)}
            />
          </>
        )}
      </Result>
    </>
  );
}
function TopUp({ p }: { p: Profile }) {
  const [rows, set] = useState(() =>
    p.investments.map((a) => source(a.name, a.amount)),
  );
  const [fresh, put] = useState("");
  const targets = rows.map((r) => amount(r.parameter));
  const result = addOnly(
    rows.map((r) => amount(r.value)),
    targets,
    amount(fresh),
  );
  return (
    <>
      <p className="quiet">
        Взнос распределяется пропорционально дефициту до целевых сумм после
        пополнения. Итоговые веса могут отличаться от целей. Лоты, комиссии и
        налоги не учитываются.
      </p>
      <Field label="Пополнение, ₽" value={fresh} update={put} />
      <Result hint="Укажите положительную сумму, оценки и доли. Сумма целевых долей должна быть ровно 100%.">
        {result && (
          <>
            <Line label="После пополнения" value={result.after} />
            {result.buys.map((n, i) => (
              <div key={i}>
                <Line label={nameOf(rows[i], i)} value={n} />
                <small>
                  Итого {money(result.result[i])} ·{" "}
                  {percentage((result.result[i] / result.after) * 100)}%
                </small>
              </div>
            ))}
            <Line
              label="Отклонение от цели"
              value={
                (result.from === null ? "—" : percentage(result.from)) +
                " → " +
                percentage(result.to) +
                " п. п."
              }
            />
            <small>
              Половина суммы абсолютных разниц между фактическими и целевыми
              долями.
            </small>
          </>
        )}
      </Result>
      <Rows kind="target" rows={rows} update={set} />
      {!!rows.length && targets.every(Number.isFinite) && (
        <Line
          label="Сумма долей"
          value={percentage(sum22(targets) / 100) + "%"}
        />
      )}
    </>
  );
}
const scenarios = [Access, Redirect, Debit, SwitchPlan, TopUp];
export function Decisions({
  journal,
  hidden,
}: {
  journal: Journal;
  hidden: boolean;
}) {
  const [index, choose] = useState(0),
    [reset, restart] = useState(0);
  const [p, load] = useState(() => decisionInputs(journal));
  const [visited, visit] = useState([0]);
  // Detach the simulation subtree while masked. A stable portal preserves
  // unsaved local edits without exposing named options in the document.
  const host = useRef<HTMLDivElement>(null);
  const [forms] = useState(() => document.createElement("div"));
  useLayoutEffect(() => {
    if (!hidden) host.current?.append(forms);
    return () => forms.remove();
  }, [hidden, forms]);
  return (
    <div className={form} data-testid="decisions">
      <Choice
        label="Сценарий"
        value={index}
        options={discoveryPages}
        update={(i) => {
          choose(i);
          visit((v) => (v.includes(i) ? v : [...v, i]));
        }}
      />
      <p className="quiet">
        Прогноз · Данные на {dateLabel(p.date)}. Изменения действуют только в
        расчёте. В суммах и ставках допускаются два знака после запятой.
      </p>
      {hidden && (
        <p role="status">Включите показ сумм, чтобы работать с расчётами.</p>
      )}
      <div ref={host} hidden={hidden} />
      {createPortal(
        visited.map((i) => {
          const Scenario = scenarios[i];
          return (
            <div
              key={reset + "-" + i}
              className={form}
              style={index !== i ? { display: "none" } : undefined}
            >
              <Scenario p={p} />
            </div>
          );
        }),
        forms,
      )}
      {!hidden && (
        <button
          style={touch}
          className="primary"
          type="button"
          onClick={() => {
            load(decisionInputs(journal));
            restart((r) => r + 1);
            visit([index]);
          }}
        >
          Сбросить все расчёты к данным профиля
        </button>
      )}
    </div>
  );
}
