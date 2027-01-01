import {MoneyInput, readRubleInput} from "./MoneyInput";
import { useState } from "react";
import {
  debtSchedule,
  refinancing,
  type DebtAgreement,
} from "../core/agreement";
import type { Balance, Position } from "../core/journal";
import { decimal, parseMoney, rubles } from "../core/ledger";
import { dateLabel } from "../core/time";

const fields = [
  ["original", "Первоначальная сумма, ₽", "money"],
  ["issued", "Дата выдачи", "date"],
  [
    "initialInterest",
    "Начисленные проценты на дату открытия учёта, ₽",
    "money",
  ],
  ["fullCost", "Полная стоимость кредита, %", "rate"],
  ["insurance", "Страхование, ₽", "money"],
  ["fees", "Прочие комиссии по договору, ₽", "money"],
  ["changed", "Реструктуризация с", "date"],
  ["holidayUntil", "Кредитные каникулы по", "date"],
  ["refinanced", "Рефинансирование и замена обязательств", "text"],
  ["policy", "Индивидуальные условия", "text"],
  ["usedLimit", "Использованный лимит, ₽", "money", "card"],
  ["ownFunds", "Собственные средства по выписке, ₽", "money", "card"],
  ["spendable", "Доступный остаток по выписке, ₽", "money", "card"],
  ["statementStart", "Расчётный период с", "date", "card"],
  ["statementEnd", "Расчётный период по", "date", "card"],
  ["paymentStart", "Платёжный период с", "date", "card"],
  ["graceStart", "Льготный период с", "date", "card"],
  ["graceDays", "Длительность льготы, дней", "days", "card"],
  ["purchaseRate", "Ставка по покупкам, %", "rate", "card"],
  ["cashRate", "Ставка при снятии, %", "rate", "card"],
  ["cashTerms", "Условия снятия наличных", "text", "card"],
  ["exclusions", "Операции вне льготы", "text", "card"],
] as const;
const schemes: Record<string, string> = {
  fixed: "Фиксированный платёж",
  principal: "Равные доли основного долга",
  other: "Индивидуальный график",
};
export function readContract(form: FormData): DebtAgreement | undefined {
  const values: Record<string, string | number> = {};
  if (form.get("scheme") && form.get("type") !== "Кредитная карта")
    values.scheme = String(form.get("scheme"));
  for (const [key, , type, scope] of fields) {
    if (scope === "card" && form.get("type") !== "Кредитная карта") continue;
    const raw = String(form.get(key) ?? "").trim();
    if (raw)
      values[key] =
        type === "money" || type === "rate"
          ? (type === "money" ? readRubleInput : parseMoney)(raw)
          : type === "days"
            ? Number(raw)
            : raw;
  }
  return Object.keys(values).length ? values : undefined;
}

export function ContractFields({
  pos,
  card = false,
}: {
  pos?: Position;
  card?: boolean;
}) {
  const inputs = fields
    .filter(([, , , scope]) => (scope === "card") === card)
    .map(([key, title, type]) => {
      const value = pos?.contract?.[key];
      if (type === "money") return <label key={key}>{title}<MoneyInput name={key} value={typeof value === "number" ? value : undefined}/></label>;
      return (
        <label key={key}>
          {title}
          <input
            name={key}
            type={
              type === "date" ? "date" : type === "days" ? "number" : "text"
            }
            inputMode={
              type === "rate" ? "decimal" : undefined
            }
            min={type === "days" ? 1 : undefined}
            autoComplete="off"
            maxLength={type === "text" ? 500 : 17}
            defaultValue={
              typeof value === "number" && type !== "days"
                ? decimal(value)
                : (value ?? "")
            }
          />
        </label>
      );
    });
  return card ? (
    <>
      {inputs}
      <small>
        Окончание льготы вводится только по данным банка. Для минимального
        взноса и срока используйте поля обязательного и следующего платежа.
        Остатки по выписке справочные. Собственные средства учитывайте один раз
        на отдельном счёте.
      </small>
    </>
  ) : (
    <details>
      <summary>Условия договора и начисления</summary>
      <p>
        Начальный долг — основной долг на дату открытия учёта. Проценты на эту
        дату учитываются в обязательствах один раз. Последующие начисления
        вводите в операциях.
      </p>
      <label>
        Тип погашения
        <select name="scheme" defaultValue={pos?.contract?.scheme ?? ""}>
          <option value="">Не указан</option>
          {Object.entries(schemes).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      {inputs}
      <small>
        ПСК и расходы по договору справочные. Фактические списания вносите
        отдельно. После изменения условий укажите актуальные ставку, платёж,
        оставшийся срок и дату следующего взноса. Каникулы задаются до первого
        нового платежа. При рефинансировании вручную отразите получение нового
        кредита и закрытие прежнего.
      </small>
    </details>
  );
}
export function ContractSummary({ d, asOf }: { d: Balance; asOf: string }) {
  return (
    <>
      {d.contract && (
        <details>
          <summary>Сведения по договору</summary>
          {d.contract.scheme && (
            <p>{schemes[d.contract.scheme] ?? d.contract.scheme}</p>
          )}
          {fields.map(([key, title, type]) => {
            const v = d.contract?.[key];
            if (v === undefined) return null;
            return (
              <p key={key}>
                {title.split(", ")[0]} ·{" "}
                {typeof v === "string"
                  ? type === "date"
                    ? dateLabel(v)
                    : v
                  : type === "money"
                    ? rubles(v)
                    : type === "rate"
                      ? decimal(v) + "%"
                      : v}
              </p>
            );
          })}
          {(d.contract.ownFunds !== undefined ||
            d.contract.spendable !== undefined) && (
            <small>
              Остатки из выписки справочные. Они не добавляются к средствам на
              счетах.
            </small>
          )}
        </details>
      )}
      {d.type === "Кредитная карта" &&
        !!(d.balance || d.accrued) &&
        !d.cardTerms?.graceEnd && (
          <small>Срок льготы не подтверждён. Сверьте выписку банка.</small>
        )}
      {d.type !== "Кредитная карта" && d.balance > 0 && (
        <Schedule d={d} asOf={asOf} />
      )}
    </>
  );
}

function Schedule({ d, asOf }: { d: Balance; asOf: string }) {
  const [open, show] = useState(false),
    [extra, setExtra] = useState(""),
    [reduce, setReduce] = useState(false);
  const [payment, setPayment] = useState(""),
    [months, setMonths] = useState(""),
    [fees, setFees] = useState("");
  let result;
  if (open)
    try {
      const original = debtSchedule(d, asOf);
      const plan = debtSchedule(d, asOf, parseMoney(extra || "0"), reduce);
      let alternative;
      try {
        if (payment && months && fees)
          alternative = refinancing(
            original.total,
            Number(months),
            parseMoney(payment),
            parseMoney(fees),
          );
      } catch {
        alternative = undefined;
      }
      result = (
        <>
          <p>
            Взносов · {plan.rows.length}. Всего с досрочным платежом ·{" "}
            {rubles(plan.total)}. Проценты · {rubles(plan.interest)}.
          </p>
          {extra && (
            <p>
              Изменение общей суммы выплат ·{" "}
              {rubles(plan.total - original.total)}
            </p>
          )}
          <details>
            <summary>Помесячный расчёт</summary>
            {plan.rows.map((r) => (
              <p key={r.date}>
                {dateLabel(r.date)} · {rubles(r.payment)}
                <br />
                Основной долг {rubles(r.principal)} · проценты{" "}
                {rubles(r.charge)} · остаток {rubles(r.balance)}
              </p>
            ))}
          </details>
          <details>
            <summary>Сравнить рефинансирование</summary>
            <small>
              Для предложения на полное закрытие текущего долга. Сравнение
              исходного графика без досрочного взноса и нового предложения с
              равными платежами. Временная стоимость денег не учтена.
            </small>
            <label>
              Платёж по предложению, ₽
              <input
                inputMode="decimal"
                value={payment}
                onChange={(e) => setPayment(e.target.value)}
              />
            </label>
            <label>
              Число взносов
              <input
                type="number"
                min={1}
                max={600}
                value={months}
                onChange={(e) => setMonths(e.target.value)}
              />
            </label>
            <label>
              Дополнительные затраты, ₽
              <input
                inputMode="decimal"
                value={fees}
                onChange={(e) => setFees(e.target.value)}
              />
            </label>
            {alternative ? (
              <p>
                По предложению · {rubles(alternative.cost)}.{" "}
                {alternative.savings >= 0 ? "Экономия" : "Переплата"} ·{" "}
                {rubles(Math.abs(alternative.savings))}.
              </p>
            ) : (
              <small>Укажите все три значения, включая нулевые расходы.</small>
            )}
          </details>
        </>
      );
    } catch (e) {
      result = (
        <p role="status">
          {e instanceof Error ? e.message : "Проверьте параметры"}
        </p>
      );
    }
  return (
    <details onToggle={(e) => show(e.currentTarget.open)}>
      <summary>Прогноз погашения и рефинансирование</summary>
      <small>
        Сценарий без изменения профиля.{" "}
        {d.contract?.scheme === "principal"
          ? "Равные доли долга"
          : "Фиксированный взнос"}
        . Ставка за месяц равна годовой, делённой на 12. Начисленные проценты
        добавляются к первому взносу. Расходы, неполные периоды и каникулы не
        моделируются.
      </small>
      <label>
        Досрочно в основной долг до первого периода, ₽
        <input
          inputMode="decimal"
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
        />
      </label>
      <label>
        После погашения
        <select
          value={reduce ? "payment" : "term"}
          onChange={(e) => setReduce(e.target.value === "payment")}
        >
          <option value="term">Сократить срок</option>
          <option value="payment">Пересчитать платёж на оставшийся срок</option>
        </select>
      </label>
      {result}
    </details>
  );
}
