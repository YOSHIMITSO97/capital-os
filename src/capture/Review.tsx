import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  BadgeCheck,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  CircleMinus,
  Copy,
  CreditCard,
  HandCoins,
  Landmark,
  Layers,
  List,
  Target,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { names, type Row } from "./model";
import { parseMoney, rubles } from "../core/ledger";

const format = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
export const captureMoney = (n: number | undefined, currency?: string) =>
  n === undefined || !Number.isFinite(n)
    ? "—"
    : currency === "RUB" && Number.isSafeInteger(Math.round(n*100))
    ? rubles(Math.round(n*100))
    : format.format(n).replace(/[\s\u00a0]/g, ".") +
      " " +
      (currency === "RUB" ? "₽" : currency || "?");
const quantity = (r: Row) => captureMoney(r.amount, r.currency);
const closed = (r: Row) => r.fields.status === "Погашено";
const groups = {
  review: ["Требует уточнения", AlertCircle],
  account: ["Счета", Wallet],
  loan: ["Кредиты", Landmark],
  card: ["Кредитные карты", CreditCard],
  private: ["Личные обязательства", HandCoins],
  split: ["Рассрочки", CalendarDays],
  income: ["Доходы", TrendingUp],
  expense: ["Расходы", TrendingDown],
  investment: ["Инвестиции", ChartNoAxesCombined],
  asset: ["Другие активы", Layers],
  goal: ["Финансовые цели", Target],
  closed: ["Погашенные обязательства", BadgeCheck],
  other: ["Прочее", List],
  duplicate: ["Совпадения", Copy],
  skip: ["Исключено", CircleMinus],
} as const;
type Group = keyof typeof groups;
function category(r: Row): Group {
  if (r.duplicate) return "duplicate";
  if (r.skip) return "skip";
  if (closed(r)) return "closed";
  if (r.fields.debtType === "Рассрочка") return "split";
  if (r.kind === "loan" && r.fields.debtType === "Прочий долг")
    return "private";
  switch (r.kind) {
    case "salary":
      return "income";
    case "plan":
      return "expense";
    case "asset":
      return /недвиж|авто|транспорт|другое/i.test(r.fields.assetClass)
        ? "asset"
        : "investment";
    case "buy":
    case "sell":
      return "investment";
    case "transfer":
    case "payment":
      return "other";
    default:
      return r.kind;
  }
}
function describe(r: Row) {
  const f = r.fields;
  if (closed(r)) return "Погашено · без проводки";
  if (f.assetClass === "cs2")
    return (r.estimated ? "Оценка · " : "") + "Коллекционные активы CS2";
  if (r.schedule?.length)
    return r.schedule.length + " платежей · предварительно";
  if (r.kind === "loan" || r.kind === "card") {
    const details = [
      f.rate && f.rate.replace(".", ",") + "%",
      f.payment &&
        captureMoney(Number(f.payment.replace(",", ".")), r.currency) + "/мес.",
      f.dueDay && f.dueDay + "-го числа",
      f.limit &&
        "лимит " + captureMoney(Number(f.limit.replace(",", ".")), r.currency),
      f.graceDays && "льгота " + f.graceDays + " дн.",
    ].filter(Boolean);
    if (details.length) return details.join(" · ");
  }
  return [
    names[r.kind],
    r.estimated ? "примерно" : r.target ? "сверка" : null,
    r.date?.split("-").reverse().join("."),
  ]
    .filter(Boolean)
    .join(" · ");
}
function controlAmount(rows: Row[], key: "balance" | "payment") {
  const currency = rows[0].currency;
  let total = 0;
  for (const row of rows) {
    if (row.currency !== currency || !currency) return "—";
    const value = key === "balance" ? row.amount : row.fields.payment;
    if (value === undefined || value === "") return "—";
    try {
      total += parseMoney(String(value));
    } catch {
      return "—";
    }
    if (!Number.isSafeInteger(total)) return "—";
  }
  return captureMoney(total / 100, currency);
}
export function TableTotals({ rows }: { rows: Row[] }) {
  const debt = rows.filter(
    (r) =>
      !r.skip &&
      !closed(r) &&
      r.fields.table === "debt" &&
      (r.kind === "loan" || r.kind === "card"),
  );
  if (!debt.length) return null;
  return (
    <div className="cap55totals">
      <small>Таблица долгов · {debt.length} с учётом уточнений</small>
      <div>
        <span>Остаток</span>
        <strong>{controlAmount(debt, "balance")}</strong>
      </div>
      <div>
        <span>Платежи в месяц</span>
        <strong>{controlAmount(debt, "payment")}</strong>
      </div>
    </div>
  );
}
export function Schedule({ row }: { row: Row }) {
  if (!row.schedule?.length) return null;
  return (
    <div className="cap55totals">
      <strong>Предварительный график</strong>
      {row.fields.fundedMonth && (
        <small>
          Месяц {row.fields.fundedMonth.split("-").reverse().join(".")}{" "}
          обеспечен. Оплата не подтверждена.
        </small>
      )}
      {row.schedule.map((op, i) => (
        <div key={i}>
          <span>{op.date.split("-").reverse().join(".")}</span>
          <b>{captureMoney(op.amount, row.currency)}</b>
        </div>
      ))}
      <div>
        <span>Известные платежи</span>
        <strong>{quantity(row)}</strong>
      </div>
    </div>
  );
}
function RowGroup({
  group,
  rows,
  open,
  edit,
}: {
  group: Group;
  rows: Row[];
  open: boolean;
  edit: (id: string) => void;
}) {
  const [title, Icon] = groups[group];
  const [shown, toggle] = useState(open);
  const [offset, setOffset] = useState(0);
  const index = Math.min(offset, Math.floor((rows.length - 1) / 20));
  return (
    <div className={"cap55group " + group} data-group={group}>
      <button
        className="cap55heading"
        aria-expanded={shown}
        onClick={() => toggle(!shown)}
      >
        <span>
          <Icon size={18} />
        </span>
        <b>{title}</b>
        <small>{rows.length}</small>
        <ChevronDown size={17} />
      </button>
      {shown && (
        <div>
          {rows.slice(index * 20, index * 20 + 20).map((r) => (
            <button
              className="cap55row"
              data-review={group === "review"}
              key={r.id}
              onClick={() => edit(r.id)}
            >
              <span>{r.title}</span>
              <b>
                {r.estimated && "≈ "}
                {quantity(r)}
              </b>
              <small>{describe(r)}</small>
              <ChevronRight size={16} />
            </button>
          ))}
          {rows.length > 20 && (
            <div className="sigRow">
              <button disabled={!index} onClick={() => setOffset(index - 1)}>
                Назад
              </button>
              <small aria-live="polite">
                {index + 1} / {Math.ceil(rows.length / 20)}
              </small>
              <button
                disabled={(index + 1) * 20 >= rows.length}
                onClick={() => setOffset(index + 1)}
              >
                Далее
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
export function ReviewGroups({
  rows,
  review,
  edit,
}: {
  rows: Row[];
  review: Row[];
  edit: (id: string) => void;
}) {
  const flagged = new Set(review.map((r) => r.id));
  const sections = (Object.keys(groups) as Group[])
    .map((group) => ({
      group,
      items: rows.filter(
        (r) => (flagged.has(r.id) ? "review" : category(r)) === group,
      ),
    }))
    .filter((s) => s.items.length);
  return (
    <div className="sigCard cap55groups">
      {sections.map(({ group, items }, index) => (
        <RowGroup
          key={group}
          group={group}
          rows={items}
          open={index === 0 || rows.length <= 7 || group === "loan"}
          edit={edit}
        />
      ))}
    </div>
  );
}
export function EditSheet({
  children,
  close,
  title,
}: {
  children: ReactNode;
  close: () => void;
  title: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    // Native dialogs live above the privacy curtain. Close only the dialog
    // element, keeping form state mounted until the page can safely resume.
    const el = ref.current!;
    function sync() {
      const covered = document.querySelector(
        "#root[inert], #privacy:not([hidden])",
      );
      if (covered) el.close();
      else if (!el.open && el.isConnected) el.showModal();
    }
    const observer = new MutationObserver(sync);
    document
      .querySelectorAll("#privacy,#root")
      .forEach((node) =>
        observer.observe(node, { attributeFilter: ["inert", "hidden"] }),
      );
    sync();
    return () => {
      observer.disconnect();
      el.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="cap55sheet"
      aria-label="Редактирование записи"
      onCancel={close}
    >
      <div className="sigRow cap55head">
        <strong>{title}</strong>
        <button aria-label="Закрыть запись" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <div className="sigForm cap55body">{children}</div>
      <div className="cap55foot">
        <button className="primary" onClick={close}>
          Готово
        </button>
      </div>
    </dialog>
  );
}
