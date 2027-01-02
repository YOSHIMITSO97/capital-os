import { useMemo, useState } from "react";
import {
  accumulation,
  compareDebts,
  fullPeriods,
  manualSchedule,
  strategies,
  targetDeposit,
  type ScenarioDebt,
  type ScheduleEntry,
} from "../core/calculators";
import {
  goalProgress,
  project,
  type Balance,
  type Journal,
} from "../core/journal";
import { parseMoney, decimal, rubles } from "../core/ledger";
import { today, dateLabel, monthAt } from "../core/time";
import { clampedDate } from "../core/schedule";
import { RubleField } from "./MoneyInput";
import "./budgetDashboard.css";

const modes = [
  "Накопление на финансовую цель",
  "Срок достижения цели",
  "Досрочное погашение кредита",
  "Приоритет погашения долгов",
  "Сложный процент",
];
type Profile = ReturnType<typeof project>;
function metric(label: string, value: number | string) {
  return (
    <div className="row metric">
      <span>{label}</span>
      <b>{typeof value === "number" ? rubles(value) : value}</b>
    </div>
  );
}
function cash(label: string, value: string, set: (amount: string) => void) {
  return (
    <label>
      {label}, ₽<RubleField value={value} onValue={set} />
    </label>
  );
}
function rate(label: string, value: string, set: (amount: string) => void) {
  return (
    <label>
      {label}, % годовых
      <input
        inputMode="decimal"
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
function readRate(text: string) {
  if (!/^\d{1,4}([.,]\d{1,2})?$/.test(text))
    throw Error(
      "Введите ставку с точностью до сотых. Для нулевой ставки укажите 0.",
    );
  return parseMoney(text);
}

// Curves use the same timeline and scale, including the opening amount.
// Monthly readout remains keyboard accessible even on narrow screens.
function Curves({
  a,
  b,
  title,
  first,
  second,
}: {
  a: number[];
  b: number[];
  title: string;
  first: string;
  second: string;
}) {
  const end = Math.max(a.length, b.length) - 1;
  const [mark, choose] = useState<number>();
  const index = Math.min(mark ?? end, end);
  if (!end) return null;
  const max = Math.max(1, ...a, ...b);
  const points = (values: number[]) =>
    values
      .map((n, i) => [4 + (292 * i) / end, 94 - (88 * n) / max].join(","))
      .join(" ");
  const point = 4 + (292 * index) / end;
  return (
    <div className="modelPlot">
      <small>{title}</small>
      <svg
        role="img"
        aria-label={title + " · " + first + " и " + second}
        viewBox="0 0 300 102"
      >
        {[6, 50, 94].map((y) => (
          <path key={y} d={"M4 " + y + " h292"} stroke="var(--line)" />
        ))}
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.8"
          points={points(a)}
        />
        <polyline
          fill="none"
          stroke="#199d85"
          strokeWidth="2.5"
          strokeDasharray="4 3"
          points={points(b)}
        />
        <path d={"M" + point + " 5 V96"} stroke="currentColor" opacity=".6" />
      </svg>
      <label>
        Месяц · {index}
        <input
          type="range"
          min={0}
          max={end}
          value={index}
          onChange={(e) => choose(Number(e.target.value))}
        />
      </label>
      {metric("━ " + first, a[index] ?? "—")}
      {metric("┄ " + second, b[index] ?? "—")}
    </div>
  );
}

function Savings({
  j,
  p,
  mode,
  now,
}: {
  j: Journal;
  p: Profile;
  mode: number;
  now: string;
}) {
  const [initial, start] = useState("0"),
    [target, want] = useState("500000");
  const [deposit, invest] = useState("20000"),
    [months, term] = useState("24");
  const [rateA, changeRate] = useState("10"),
    [rateB, compareRate] = useState("0");
  const [replace, changeMonth] = useState(""),
    [alternate, changeContribution] = useState("0");
  const [origin, select] = useState("");
  const [notice, explain] = useState("");
  const result = useMemo(() => {
    try {
      const opening = parseMoney(initial);
      function model(rate: number, comparison = false) {
        const replacement =
          comparison && replace
            ? { month: Number(replace), amount: parseMoney(alternate) }
            : undefined;
        if (mode === 0)
          return targetDeposit(
            opening,
            parseMoney(target),
            rate,
            Number(months),
            replacement,
          );
        if (mode === 1 && parseMoney(target) <= 0)
          throw Error("Укажите сумму цели");
        return accumulation(
          opening,
          parseMoney(deposit),
          rate,
          mode === 1 ? 600 : Number(months),
          mode === 1 ? parseMoney(target) : undefined,
          replacement,
        );
      }
      return { a: model(readRate(rateA)), b: model(readRate(rateB), true) };
    } catch (e) {
      return (e as Error).message;
    }
  }, [
    mode,
    initial,
    target,
    months,
    rateA,
    rateB,
    deposit,
    replace,
    alternate,
  ]);
  function headline(r: ReturnType<typeof accumulation>) {
    if (mode === 0) return rubles(r.monthly);
    if (mode === 1)
      return r.reached
        ? r.months
          ? r.months + " мес."
          : "Уже достигнута"
        : "Не достигнута за 600 мес.";
    return rubles(r.total);
  }
  return (
    <>
      <label>
        Взять за основу
        <select
          value={origin}
          onChange={(e) => {
            const key = e.target.value;
            select(key);
            explain("");
            if (key === "cash") start(decimal(Math.max(0, p.liquid)));
            const goal = j.goals.find((g) => "goal:" + g.id === key);
            if (!goal) return;
            const data = goalProgress(goal, p.items, now);
            start(decimal(Math.max(0, data.saved)));
            want(decimal(goal.target));
            const count = fullPeriods(now, goal.due);
            term(count ? String(count) : "");
            invest(decimal(Math.max(0, data.pace)));
            if (!count)
              explain(
                "До даты цели осталось меньше полного месяца или дата уже прошла. При необходимости укажите новый горизонт расчёта.",
              );
            else
              explain(
                "Загружены данные цели на сегодня. Проверьте число доступных полных месяцев до " +
                  dateLabel(goal.due) +
                  ".",
              );
          }}
        >
          <option value="">Свои параметры</option>
          <option value="cash">Доступные средства · {rubles(p.liquid)}</option>
          {j.goals.map((g) => (
            <option key={g.id} value={"goal:" + g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      {notice && <small>{notice}</small>}
      {cash("Начальная сумма", initial, start)}
      {mode !== 4 && cash("Сумма цели", target, want)}
      {mode !== 0 && cash("Взнос в конце месяца", deposit, invest)}
      {mode !== 1 && (
        <label>
          Срок в месяцах
          <input
            type="number"
            min={1}
            max={600}
            value={months}
            onChange={(e) => term(e.target.value)}
          />
        </label>
      )}
      {rate("Доходность", rateA, changeRate)}
      {rate("Для сравнения", rateB, compareRate)}
      <details className="fold">
        <summary>Пропуск или изменение одного взноса</summary>
        <small>
          Только для сравнения. Чтобы увидеть эффект пропуска, задайте
          одинаковые ставки и замените один взнос нулём. Пустой номер отменяет
          замену.
        </small>
        <label>
          Номер взноса
          <input
            type="number"
            min={1}
            max={mode === 1 ? 600 : Number(months)}
            value={replace}
            onChange={(e) => changeMonth(e.target.value)}
          />
        </label>
        {replace &&
          cash("Внести вместо обычной суммы", alternate, changeContribution)}
      </details>
      {typeof result === "string" ? (
        <p role="status">{result}</p>
      ) : (
        <>
          <h3>
            {mode === 0
              ? "Требуемый взнос в месяц"
              : mode === 1
                ? "До достижения цели"
                : "Капитал к концу срока"}
          </h3>
          {metric("При " + rateA + "%", headline(result.a))}
          {metric(
            "При " +
              rateB +
              "%" +
              (replace
                ? " · взнос №" + replace + " — " + rubles(parseMoney(alternate))
                : ""),
            headline(result.b),
          )}
          {result.a.reached && (
            <>
              {metric("Внесено с начальной суммой", result.a.principal)}
              {metric("Доход от процентов", result.a.interest)}
              {metric("Накопления", result.a.total)}
              {mode !== 4 &&
                result.a.lastContribution !== result.a.monthly &&
                metric("Последний взнос", result.a.lastContribution)}
            </>
          )}
          <Curves
            title="Сумма по месяцам"
            a={result.a.values}
            b={result.b.values}
            first={rateA + "%"}
            second={rateB + "%" + (replace ? " · замена" : "")}
          />
        </>
      )}
      <small>
        Годовая ставка делится на 12. Проценты за полный месяц округляются до
        копейки и прибавляются перед взносом. Без налогов, инфляции и комиссий.{" "}
        {mode !== 4 && "Последний взнос ограничен остатком до цели."}{" "}
        {mode === 0
          ? "Подбирается минимальный достаточный взнос в копейках."
          : mode === 1
            ? "Ищем первый месяц достижения цели, максимум 600 месяцев."
            : "Доход остаётся на счёте."}
      </small>
    </>
  );
}

type RowDraft = {
  date: string;
  principal: string;
  interest: string;
  fee: string;
  fine: string;
};
function rowDraft(r: ScheduleEntry): RowDraft {
  return {
    date: r.date,
    principal: decimal(r.principal),
    interest: decimal(r.interest),
    fee: decimal(r.fee),
    fine: decimal(r.fine),
  };
}
function customDraft(date: string) {
  return { date, principal: "", interest: "0", fee: "0", fine: "0" };
}
type DebtDraft = {
  key: string;
  name: string;
  type: string;
  balance: string;
  payment: string;
  due: string;
  rate: string;
  term: string;
  accrued: string;
  scheme: string;
  rows: RowDraft[];
};
function draft(
  now: string,
  n: number,
  d?: Balance,
  rows: ScheduleEntry[] = [],
): DebtDraft {
  const due =
    d?.due ?? clampedDate(monthAt(now.slice(0, 7), 1), Number(now.slice(-2)));
  return {
    key: d?.key ?? "sample-" + n,
    name: d?.name ?? "Долг " + n,
    type: d?.type ?? "Кредит",
    balance: d ? decimal(d.balance) : n === 1 ? "300000" : "80000",
    payment: d ? decimal(d.payment) : n === 1 ? "18000" : "9000",
    due,
    rate: d?.missingRate ? "" : d ? decimal(d.rate) : n === 1 ? "20" : "12",
    term: d ? String(d.term) : "24",
    accrued: d ? decimal(d.accrued) : "0",
    scheme: rows.length ? "other" : (d?.contract?.scheme ?? "fixed"),
    rows: rows.map(rowDraft),
  };
}
function fromDraft(v: DebtDraft, now: string): ScenarioDebt {
  const manual = v.scheme === "other";
  const debt: Balance = {
    kind: "debt",
    key: v.key,
    name: v.name,
    opening: 0,
    date: now,
    type: v.type,
    archived: false,
    balance: parseMoney(v.balance),
    accrued: parseMoney(v.accrued),
    due: v.due,
    rate: readRate(v.rate),
    term: Number(v.term),
    payment: manual || v.scheme === "principal" ? 0 : parseMoney(v.payment),
    contract: { scheme: v.scheme },
  };
  const entries = manual
    ? v.rows.map((r) => ({
        date: r.date,
        principal: parseMoney(r.principal),
        interest: parseMoney(r.interest),
        fee: parseMoney(r.fee),
        fine: parseMoney(r.fine),
      }))
    : undefined;
  return { debt, entries };
}

function EditDebt({
  value: d,
  patch,
  remove,
  expanded,
}: {
  value: DebtDraft;
  patch: (v: Partial<DebtDraft>) => void;
  remove?: () => void;
  expanded: boolean;
}) {
  const [open, show] = useState(expanded);
  return (
    <details
      className="fold"
      open={open}
      onToggle={(e) => show(e.currentTarget.open)}
    >
      <summary>{d.name} · параметры</summary>
      {open && (
        <>
          <label>
            Обозначение
            <input
              value={d.name}
              maxLength={100}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          {cash("Основной долг", d.balance, (v) => patch({ balance: v }))}
          {cash("Уже начисленные проценты", d.accrued, (v) =>
            patch({ accrued: v }),
          )}
          {rate("Ставка", d.rate, (v) => patch({ rate: v }))}
          <label>
            Способ погашения
            <select
              value={d.scheme}
              onChange={(e) => patch({ scheme: e.target.value })}
            >
              <option value="fixed">Фиксированный платёж</option>
              <option value="principal">Равные доли основного долга</option>
              <option value="other">Индивидуальный график</option>
            </select>
          </label>
          {d.scheme !== "other" ? (
            <>
              {d.scheme === "principal" ? (
                <label>
                  Осталось платежей
                  <input
                    type="number"
                    min={1}
                    max={600}
                    value={d.term}
                    onChange={(e) => patch({ term: e.target.value })}
                  />
                </label>
              ) : (
                cash("Взнос по графику", d.payment, (v) =>
                  patch({ payment: v }),
                )
              )}
              <label>
                Следующий взнос
                <input
                  type="date"
                  value={d.due}
                  onChange={(e) => patch({ due: e.target.value })}
                />
              </label>
            </>
          ) : (
            <>
              <small>
                Заполните оставшиеся платежи по порядку, включая начисленные
                проценты.
              </small>
              {d.rows.map((r, i) => {
                const set = (p: Partial<RowDraft>) =>
                  patch({
                    rows: d.rows.map((x, k) => (k === i ? { ...x, ...p } : x)),
                  });
                return (
                  <div className="record" key={i}>
                    <label>
                      Дата взноса {i + 1}
                      <input
                        type="date"
                        value={r.date}
                        onChange={(e) => set({ date: e.target.value })}
                      />
                    </label>
                    {cash("Основной долг", r.principal, (v) =>
                      set({ principal: v }),
                    )}
                    {cash("Проценты", r.interest, (v) => set({ interest: v }))}
                    {cash("Комиссия", r.fee, (v) => set({ fee: v }))}
                    {cash("Штраф", r.fine, (v) => set({ fine: v }))}
                    <button
                      type="button"
                      onClick={() =>
                        patch({ rows: d.rows.filter((_, k) => k !== i) })
                      }
                    >
                      Исключить взнос
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() =>
                  patch({
                    rows: [...d.rows, customDraft(d.rows.length ? "" : d.due)],
                  })
                }
              >
                Добавить взнос
              </button>
            </>
          )}
          {remove && (
            <button type="button" onClick={remove}>
              Исключить из расчёта
            </button>
          )}
        </>
      )}
    </details>
  );
}

function Funding({
  j,
  p,
  portfolio,
  now,
}: {
  j: Journal;
  p: Profile;
  portfolio: boolean;
  now: string;
}) {
  const sources = p.debts.filter((d) => d.balance > 0);
  const [values, set] = useState<DebtDraft[]>(() =>
    portfolio ? [draft(now, 1), draft(now, 2)] : [draft(now, 1)],
  );
  const [amount, prepay] = useState("30000"),
    [fee, setFee] = useState("0"),
    [fine, setFine] = useState("0"),
    [other, setOther] = useState("0"),
    [alt, setAlt] = useState("10");
  const [origin, select] = useState("");
  const [notice, explain] = useState("");
  function load(key: string) {
    try {
      const data =
        key === "all"
          ? sources
          : sources.filter((d) => "debt:" + d.key === key);
      if (!data.length) {
        set(portfolio ? [draft(now, 1), draft(now, 2)] : [draft(now, 1)]);
        select("");
        explain("");
        return;
      }
      const next = data.map((d, i) =>
        draft(now, i + 1, d, manualSchedule(j, d.key, now)),
      );
      set(next);
      select(key);
      explain(
        "Проверьте оставшиеся платежи и даты на сегодня. Сумма досрочного взноса задаётся отдельно.",
      );
    } catch (e) {
      explain((e as Error).message);
    }
  }
  const calc = useMemo(() => {
    try {
      return compareDebts(
        values.map((d) => fromDraft(d, now)),
        parseMoney(amount),
        now,
        {
          fee: parseMoney(fee),
          fine: parseMoney(fine),
          other: parseMoney(other),
          yieldRate: readRate(alt),
        },
      );
    } catch (e) {
      return (e as Error).message;
    }
  }, [values, now, amount, fee, fine, other, alt]);
  return (
    <>
      <label>
        Исходные данные
        <select value={origin} onChange={(e) => load(e.target.value)}>
          <option value="">Пример · свои параметры</option>
          {portfolio && sources.length > 0 && (
            <option value="all">Все открытые долги</option>
          )}
          {sources.map((d) => (
            <option key={d.key} value={"debt:" + d.key}>
              {d.name} · {rubles(d.balance)}
            </option>
          ))}
        </select>
      </label>
      {notice && <p role="status">{notice}</p>}
      {values.some((d) => d.type === "Кредитная карта") && (
        <p>
          Для карты будущий минимум — оценка по сумме выписки. Лимит и льготный
          период в расчёт не включены.
        </p>
      )}
      {values.map((d, i) => (
        <EditDebt
          key={d.key}
          value={d}
          expanded={!portfolio}
          remove={
            portfolio && values.length > 1
              ? () => set(values.filter((v) => v !== d))
              : undefined
          }
          patch={(patch) =>
            set(values.map((v) => (v === d ? { ...d, ...patch } : v)))
          }
        />
      ))}
      {portfolio && (
        <button
          type="button"
          onClick={() =>
            set([
              ...values,
              { ...draft(now, values.length + 1), key: crypto.randomUUID() },
            ])
          }
        >
          Добавить долг в расчёт
        </button>
      )}
      {cash("Досрочно сегодня", amount, prepay)}
      <details className="fold">
        <summary>Затраты при досрочном погашении</summary>
        {cash("Разовая комиссия", fee, setFee)}
        {cash("Штраф", fine, setFine)}
        {cash("Дополнительные расходы", other, setOther)}
      </details>
      {rate("Доходность размещения", alt, setAlt)}
      {typeof calc === "string" ? (
        <p role="status">{calc}</p>
      ) : (
        <Comparison calc={calc} values={values} />
      )}
      <details className="fold">
        <summary>Как сравниваем</summary>
        <p>
          Оценка на {dateLabel(now)}. Разовый взнос идёт в основной долг до
          начала первого периода. Сравнение ведётся до последнего платежа
          исходного графика. Освободившиеся деньги остаются на счёте без дохода.
        </p>
        <p>
          Месячная ставка — годовая, делённая на 12. Начисленные проценты
          прибавляются к первому платежу. При уменьшении платежа срок
          сохраняется, пересчитываем аннуитет или долю долга. Для нескольких
          долгов в этом варианте сначала гасим дорогие.
        </p>
        <p>
          Комбинированная стратегия направляет половину суммы на малые остатки и
          остальное на высокие ставки. Минимальный платёж и изменение потока
          показаны по месяцам без разового взноса.
        </p>
        <p>
          В индивидуальном графике соблюдаем даты, комиссии и штрафы оставшихся
          взносов. Будущие проценты оцениваем пропорционально остатку. При
          снижении платежа уменьшаем доли долга пропорционально. Перепроверьте
          индивидуальные условия у кредитора.
        </p>
        <p>
          При размещении начисляем сложный процент за полные месяцы до исходной
          даты закрытия. Все сравнения номинальные, без налогов. Изменение
          капитала равно экономии выплат с учётом затрат либо доходу от
          размещения. Досрочный взнос сам по себе капитал не меняет.
        </p>
      </details>
    </>
  );
}

function Comparison({
  calc,
  values,
}: {
  calc: ReturnType<typeof compareDebts>;
  values: DebtDraft[];
}) {
  const [choice, select] = useState("");
  const { original: base, variants } = calc;
  const selected = variants.find((v) => v.method === choice) ?? variants[0];
  const baseFirst = base.months.find((m) => m.payment > 0)!;
  return (
    <>
      <h3>{strategies.original}</h3>
      {metric("Выплаты до " + dateLabel(base.lastDate), base.total)}
      {metric("Основной долг", base.opening)}
      {metric("Проценты", base.interest)}
      {metric("Платежи · " + baseFirst.month, baseFirst.payment)}
      {metric("Комиссии и штрафы", base.fees + base.fines)}
      <h3>Изменение капитала к {dateLabel(base.lastDate)}</h3>
      <div className="modelVariants">
        {variants.map((v) => (
          <button
            type="button"
            key={v.method}
            onClick={() => select(v.method)}
            aria-pressed={selected.method === v.method}
          >
            <span>{strategies[v.method]}</span>
            <b>{rubles(v.wealth)}</b>
          </button>
        ))}
      </div>
      <h3>{strategies[selected.method]}</h3>
      {Array.from(selected.allocations, ([key, n]) => (
        <div key={key}>
          {metric(values.find((d) => d.key === key)!.name, n)}
        </div>
      ))}
      {metric("Полное погашение", dateLabel(selected.lastDate))}
      {metric("Всего на погашение", selected.total)}
      {metric("Проценты за срок", selected.interest)}
      {metric("Экономия процентов", selected.interestSaved)}
      {metric("Комиссии и штрафы", selected.fees + selected.fines)}
      {metric(
        "Изменение платежей · " + baseFirst.month,
        selected.paymentChange,
      )}
      {metric("Изменение потока сегодня", selected.todayDelta)}
      {selected.method === "placement" &&
        metric("Доход от размещения", selected.earnings)}
      <Curves
        title="Остаток основного долга · от текущего месяца"
        a={base.curve}
        b={selected.curve}
        first="По графику"
        second="Сценарий"
      />
      <details className="fold">
        <summary>Изменение денежного потока</summary>
        <small>
          Разница в выплатах по месяцам. Плюс означает высвобождение средств.
          Без взноса и единовременных расходов сегодня.
        </small>
        {selected.flow.map((r) => (
          <div key={r.month}>{metric(r.month, r.change)}</div>
        ))}
      </details>
    </>
  );
}

function Models({ j }: { j: Journal }) {
  const [mode, choose] = useState(0);
  const now = today();
  const p = useMemo(() => project(j, now.slice(0, 7), now), [j, now]);
  return (
    <>
      <small>
        Сценарии не меняют журнал. Расчёты приблизительные, точные условия
        уточняйте в банке.
      </small>
      <label>
        Расчёт
        <select value={mode} onChange={(e) => choose(Number(e.target.value))}>
          {modes.map((n, i) => (
            <option value={i} key={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {mode === 2 || mode === 3 ? (
        <Funding key={mode} j={j} p={p} portfolio={mode === 3} now={now} />
      ) : (
        <Savings key={mode} j={j} p={p} mode={mode} now={now} />
      )}
    </>
  );
}

export function Calculators({ j }: { j: Journal }) {
  const [open, show] = useState(false);
  return (
    <article className="modelPanel">
      <details className="fold" onToggle={(e) => show(e.currentTarget.open)}>
        <summary>Финансовые калькуляторы</summary>
        {open && <Models j={j} />}
      </details>
    </article>
  );
}
