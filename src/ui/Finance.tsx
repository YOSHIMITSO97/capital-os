import {useContext} from "react";
import { BudgetDashboard } from "./BudgetDashboard";
import { Calculators } from "./Calculators";
import { putMonthLimit } from "../core/budgetDashboard";
import { positionDetails, operationDetails, cancellationMessage, voidOperation, reconcileInvestmentEdit } from "../core/assetDetails";
import {RubleField, MoneyInput, readRubleInput} from "./MoneyInput";
import { percentOf } from "../core/finance";
import {Payroll} from "./Payroll";
import {expenseCategories,IntervalFields,frequency,eventSettings} from "./EventFields";
import {useFormDraft,useDraft} from "../storage/drafts";
import { ContractFields, ContractSummary, readContract } from "./Contract";
import {Hint} from "./Details";
import { Home } from "./Home";
import { Daily } from "./Daily";
import { Portfolio, PortfolioTile } from "./Portfolio";
import { QuestFocus } from "./QuestPace";
import "./SprintTheme.css";
import { QuestBoard } from "./QuestBoard";
import { ExpenseInsights } from "./ExpenseInsights";
import { DebtFree } from "./DebtFree";
import { CashCalendar } from "./CashCalendar";
import { DebtMonth } from "./DebtMonth";
import { Month } from "./Month";
import { ViewContext } from "./viewProjection";
import { compareAllocation } from "../core/allocation";
import { savingPath } from "../core/targets";
import { plan, debtImpact } from "../core/plan";
import { Plan } from "./Plan";
import { CapitalTrend } from "./CapitalTrend";
import { useMemo, useState, type FormEvent } from "react";
import {
  ChartPie,
  CalendarDays,
  Landmark,
  ShieldCheck,
  RefreshCw,
  Files,
  Wallet,
  ChevronRight,
  Plus,
  Minus,
  History,
  ArrowLeftRight,
} from "lucide-react";
import {
  sum,
  types,
  classes,
  project,
  goalProgress,
  forecast,
  type Operation,
  type Journal,
  type Position,
} from "../core/journal";
import { decimal, parseMoney, rubles, kinds, type Kind } from "../core/ledger";
import { today, dateLabel, monthAt } from "../core/time";

type Props = {
  example?:boolean;
  preview?:()=>void;
  journal: Journal;
  section: string;
  navigate: (s: string, movement?: "income" | "expense" | "buy" | "sell" | "value" | "transfer", goal?:string, editId?:string) => void;
  editId?: string;
  quickGoal?: string;
  quick?: "income" | "expense" | "buy" | "sell" | "value" | "transfer";
  hidden: boolean;
  save: (journal: Journal, done: () => void) => void;
};
type Movement = Operation["kind"];
const uuid = () => crypto.randomUUID();
const pages: Record<string, Kind> = {
  Счета: "account",
  Долги: "debt",
  Активы: "asset",
};
const entryFields: Record<Movement, string> = {
  income: "Поступление",
  expense: "Списание",
  payment: "Основной долг",
  borrow: "Получено",
  accrue: "Начислено",
  refund: "Сумма возврата",
  add: "Увеличение",
  subtract: "Уменьшение",
  transfer: "Сумма перевода",
  value: "Новая оценка",
  buy: "Потрачено на актив",
  sell: "Получено от продажи",
};
const pct = (n: number, d: number) => {
  const ratio = percentOf(n, d);
  return ratio === null ? "—" : ratio.toLocaleString("ru", { maximumFractionDigits: 1 }) + "%";
};
const period = (m: string) => m.slice(5) + "." + m.slice(0, 4);
function field(
  title: string,
  name: string,
  value = "",
  type = "text",
  required = false,
) {
  return (
    <label>
      {title}
      <input
        autoComplete="off"
        name={name}
        defaultValue={value}
        type={type}
        required={required}
        maxLength={name === "note" ? 500 : 80}
      />
    </label>
  );
}
function cash(title: string, name: string, value?: number) {
  if (name !== "rate") return <label>{title}<MoneyInput name={name} value={value}/></label>;
  return (
    <label>
      {title}
      <input
        name={name}
        inputMode="decimal"
        autoComplete="off"
        maxLength={17}
        placeholder="0,00"
        defaultValue={value == null ? "" : decimal(value)}
      />
    </label>
  );
}
function options(
  title: string,
  name: string,
  items: Position[],
  current?: string,
  optional = false,
) {
  return (
    <label>
      {title}
      <select name={name} defaultValue={current} required={!optional}>
        {optional && <option value="">Вручную</option>}
        {items
          .filter((p) => !p.archived || p.key === current)
          .map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
      </select>
    </label>
  );
}

const monthFormat = new Intl.DateTimeFormat("ru", {month:"long", year:"numeric", timeZone:"Europe/Moscow"});

export function Finance({
  journal: j,
  example,preview,
  quick, quickGoal, editId,
  section,
  navigate,
  hidden,
  save,
}: Props) {
  const work=useFormDraft<{edit:string;type:Movement;month:string;pending?:Props["quick"];fromMarkets:boolean}>("finance");
  const old=work.initial?.meta;
  const salaryWork=useDraft("salary");
  const [salaryMode,setSalaryMode]=useState(!!salaryWork.initial && section==="Операции");
  const [month, select] = useState(old?.month??today().slice(0, 7));
  const [pending, resume] = useState(old?.pending??(section === "Счета" ? quick : undefined));
  const selectedOperation=section==="Операции" && editId ? j.ops.find(o=>o.id===editId && !o.void):undefined;
  const [edit, change] = useState(old?.edit??selectedOperation?.id??(quick ? "new" : section === "Цели" && quickGoal && j.goals.some(g => g.id === quickGoal) ? quickGoal : ""));
  const [fromMarkets] = useState(old?.fromMarkets??(quick==="buy" || quick==="sell" || quick==="value"));
  const [type, choose] = useState<Movement>(old?.type??selectedOperation?.kind??quick ?? "expense");
  const [text, search] = useState("");
  const [account, filter] = useState("");
  const [error, warn] = useState("");
  const [extra, setExtra] = useState("");
  const [once, setOnce] = useState("");
  const [calculator, toggleCalculator] = useState(false);
  const [range, zoom] = useState(6);
  const [direction, setDirection] = useState("all");
  const [past, history] = useState(false);
  const [limit, more] = useState(40);
  const [page, selectPage] = useState(0);
  const pageSize = 50;
  const query = text.trim().toLowerCase();
  const asOf = today();
  const {viewProjection}=useContext(ViewContext);
  const report = useMemo(() => viewProjection(j, month), [j, month]);
  const currentItems = useMemo(()=> !hidden && !edit && (section==="Цели"||section==="Главная") && j.goals.length ? viewProjection(j,asOf.slice(0,7),asOf).items : report.items,[j,hidden,edit,section,asOf,report]);
  const filtered = useMemo(
    () =>
      section === "Операции"
        ? j.ops
            .filter(
              (o) =>
                (past || !o.void) &&
                (direction === "all" || direction === o.kind) &&
                (!account || [o.from, o.to].includes(account)) &&
                (!query || [
                  types[o.kind],
                  o.category,
                  o.note,
                  dateLabel(o.date),
                  report.items.get(o.from)?.name,
                  o.to && report.items.get(o.to)?.name,
                ]
                  .join(" ")
                  .toLowerCase()
                  .includes(query)),
            ).sort((a,b)=>a.date===b.date?0:a.date>b.date?-1:1)
        : [],
    [j, report, section, query, past, account, direction],
  );
  const pagesCount = Math.ceil(filtered.length / pageSize);
  const selectedPage = Math.max(0, Math.min(page, pagesCount-1));
  const historyByKey = useMemo(() => {
    const groups = new Map<string,Operation[]>();
    const add=(key:string,o:Operation)=>{
      const group=groups.get(key);
      if(group) group.push(o);
      else groups.set(key,[o]);
    };
    if(section==="Операции") for(const h of j.history) add(h.id,h);
    else if(pages[section]) for(const o of j.ops){
      if(o.void) continue;
      add(o.from,o);
      if(o.to) add(o.to,o);
    }
    return groups;
  },[section,j]);


  const outlook = useMemo(() => {
    if (!calculator || hidden || section !== "Долги") return null;
    try {
      return plan(j, 12, asOf, true);
    } catch {
      return null;
    }
  }, [calculator, hidden, section, j, asOf]);
  const showTrends = !hidden && !edit && section === "Аналитика";
  const data = useMemo(
    () =>
      !showTrends
        ? []
        : Array.from({ length: range }, (_, i) => {
            const m = monthAt(month, i - range + 1);
            const s = project(j, m, m + "-31");
            return { m, ...s };
          }),
    [showTrends, j, range, month],
  );
  const { items, list, debts } = report;
  const accounts = list.filter((x) => x.kind === "account");
  const assets = list.filter((x) => x.kind === "asset");
  const tradeAssets = fromMarkets && edit==="new" ? assets.filter(a=>a.type==="Инвестиции") : assets;
  const category = pages[section];
  const pos = j.items.find(i=>i.key===edit);
  const op = j.ops.find((x) => x.id === edit);
  const goal = j.goals.find((x) => x.id === edit);
  const editingGoal = section === "Цели" || (section === "Главная" && !!goal);
  const current = today();
  const money = (n: number) => (hidden ? "•••••" : rubles(n));
  const delta = (a: number, b: number) => {
    const result = BigInt(a) - BigInt(b);
    return Number.isSafeInteger(Number(result))
      ? Number(result)
      : "За пределами лимита";
  };
  const metric = (title: string, value: number | string) => (
    <div className="row metric" key={title}>
      <span>{title}</span>
      <b>
        {hidden ? "•••••" : typeof value === "number" ? money(value) : value}
      </b>
    </div>
  );
  function start(id: string, t: Movement = "expense") {
    setSalaryMode(false);
    change(id);
    choose(t);
    warn("");
    window.scrollTo(0, 0);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (k: string) => String(form.get(k) ?? "").trim();
    const val = (k: string) => (k === "rate" ? parseMoney : readRubleInput)(get(k) || "0");
    try {
      const next = structuredClone(j);
      const date = get("date");
      if (date > current && !form.has("plan"))
        throw Error("Для будущей даты отметьте план");
      if (category) {
        const key = pos?.key ?? uuid();
        const contract = category==="debt" ? readContract(form) : undefined;
        const entry: Position = {
          ...(contract?{contract}:{}),
          key,
          kind: category,
          name: get("name"),
          type: get("type"),
          opening: val("opening"),
          ...(category === "account" && get("available") !== ""
            ? { available: val("available") }
            : {}),
          date,
          ...(!pos&&category==="asset"?{valuation:{source:"Вручную"}}:positionDetails(pos,get("openingUnits"),date,val("opening"))),
          archived: !!pos?.archived,
          rate: val("rate"),
          ...(category==="debt" && (j.signature?.enabled || pos?.missingRate) && !get("rate")?{missingRate:true}:{}),
          ...(category==="debt" && get("type")==="Кредитная карта" && (get("cardLimit") || get("graceEnd") || get("graceAmount") || contract)?{
            cardTerms:{asOf:get("termsDate")||current,...(get("cardLimit")?{limit:val("cardLimit")}:{}),...(get("graceEnd")?{graceEnd:get("graceEnd")}:{}),...(get("graceAmount")?{graceAmount:val("graceAmount")}:{})}
          }:{}),
          payment: val("payment"),
          due: get("due"),
          term: Number(get("term")),
        };
        if (
          next.items.some(
            (p) =>
              p.kind === category &&
              p.key !== key &&
              p.name.toLowerCase() === entry.name.toLowerCase(),
          )
        )
          throw Error("Название уже используется");
        if (pos) next.items[next.items.findIndex((p) => p.key === key)] = entry;
        else next.items.push(entry);
      } else if (section === "Операции") {
        if(j.signature?.enabled && !form.has("plan") &&
          (form.has("regular")||get("until")||(get("shift")&&get("shift")!=="none")||(get("interval")&&get("interval")!=="1")))
          throw Error("Для повторения или переноса включите «План без движения денег»");
        if(j.signature?.enabled && form.has("plan") && form.has("regular") && type!=="expense" && type!=="income")
          throw Error("Повторение доступно для доходов и расходов. Для кредита задайте регулярный взнос в условиях обязательства.");
        if(type==="expense" && /^(кредиты?|рассрочк[аи]|личные долги)$/i.test(get("category")) && debts.some(d=>d.balance || d.accrued))
          throw Error("Уже есть обязательства. Выберите «Платёж по кредиту» и долг, чтобы не продублировать расход");
        if(form.has("plan") && !form.has("regular") && get("interval") && get("interval")!=="1")
          throw Error("Для интервала включите повторение плана");
        const event: Operation = {
          id: op?.id ?? uuid(),
          kind: type,
          from: get("from"),
          to: get("to"),
          date,
          amount: val("amount"),
          ...operationDetails(op,type,get("from"),get("to"),date,val("amount"),get("tradeUnits")),
          ...((type==="buy"||type==="sell")&&items.get(get("to"))?.instrument ? {quantity:get("tradeUnits")} : {}),
          ...(type === "sell" ? { bookValue: val("bookValue") } : {}),
          category: get("category") || "Прочее",
          note: get("note"),
          interest: val("interest"),
          fee: val("fee"),
          fine: val("fine"),
          ...(form.has("plan") && (type==="income"||type==="expense")?{
            ...(get("shift") && get("shift")!=="none"?{shift:get("shift") as Operation["shift"]}:{}),
            ...(form.has("regular") ? eventSettings(get("interval"),get("customDates"),date,op) : op?.event?{event:op.event}:{}),
            ...(form.has("regular") && get("until")?{until:get("until")} : {}),
            ...(op?.payroll&&type==="income"?{payroll:op.payroll}:{}),
          }:{}),
          ...(form.has("plan") && type==="payment" && op?.event?{event:op.event}:{}),
          regular: form.has("regular"),
          plan: form.has("plan"),
          early: form.has("early"),
          void: false,
        };
        if (op) {
          if(op.plan && (op.payroll || op.event?.exceptions || op.event?.revisions ||
            j.ops.some(f=>!f.void && !f.plan && (f.planId===op.id || f.planId?.startsWith(op.id+"~")))) &&
            (!event.plan || event.kind!==op.kind || event.amount!==op.amount || event.from!==op.from ||
             event.to!==op.to || event.date!==op.date || event.regular!==op.regular ||
             event.until!==op.until || (event.interval??1)!==(op.interval??1) ||
             (event.shift??"none")!==(op.shift??"none") || event.event?.everyDays!==op.event?.everyDays ||
             JSON.stringify(event.event?.dates)!==JSON.stringify(op.event?.dates)))
            throw Error("У графика есть связанные события. Для изменения откройте календарь или «Зарплата и аванс»");
          if (
            op.planId &&
            !event.plan &&
            op.kind === event.kind &&
            op.from === event.from &&
            op.to === event.to &&
            (op.date.slice(0, 7) === event.date.slice(0, 7) || /~\d{4}-\d{2}-\d{2}$/.test(op.planId))
          )
            event.planId = op.planId;
          if(!reconcileInvestmentEdit(next,op,event,message=>confirm(message)))return;
          next.history.push(op);
          next.ops[next.ops.findIndex((x) => x.id === edit)] = event;
        } else next.ops.push(event);
      } else if (editingGoal) {
        const g = {
          id: goal?.id ?? uuid(),
          name: get("name"),
          target: val("target"),
          due: get("due"),
          linked: get("linked"),
          saved: val("saved"),
        };
        if (goal) next.goals = next.goals.map((x) => x.id === edit ? g : x);
        else next.goals.push(g);
      } else if (section === "Бюджет") {
        const category = get("category");
        next.limits = putMonthLimit(next.limits,month,category,val("limit"));
      } else throw Error("Откройте форму заново");
      save(next, () => {work.clearDraft(); if(pending)navigate("Операции",pending);else start("")});
    } catch (e) {
      warn(e instanceof Error ? e.message : "Не удалось сохранить");
    }
  }
  const filterMonth = (
    <div className="period row">
      <small>Период · МСК</small>
      <div className="row">
        <button
          type="button"
          aria-label="Предыдущий месяц"
          onClick={() => select(monthAt(month, -1))}
        >
          ‹
        </button>
        <button
          type="button"
          aria-label="Вернуться к текущему месяцу"
          onClick={() => select(today().slice(0, 7))}
        >
          {monthFormat.format(new Date(month + "-01T00:00:00Z"))}
        </button>
        <button
          type="button"
          aria-label="Следующий месяц"
          disabled={(section === "Аналитика" || section === "Рынки") && month >= current.slice(0, 7)}
          onClick={() => select(monthAt(month, 1))}
        >
          ›
        </button>
      </div>
    </div>
  );
  if (section === "Бизнес")
    return (
      <article>
        <h2>{section}</h2>
        <p>Раздел в разработке</p>
      </article>
    );
  if (section === "Ещё" || section === "Финансы") {
    const groups =
      section === "Финансы"
        ? ([
            {
              title: "Мои финансы",
              rows: [
                ["Операции", History],
                ["Счета", Wallet],
                ["Долги", CalendarDays],
                ["Активы", Landmark],
                ["Бюджет", ChartPie],
              ],
            },
          ] as const)
        : ([
            {
              title: "Планирование",
              rows: [
                ["Бизнес", Landmark],
                ["Аналитика", ChartPie],
                ["Прогноз", CalendarDays],
              ],
            },
            {
              title: "Настройки",
              rows: [
                ["Синхронизация", RefreshCw],
                ["Копии", Files],
                ["Безопасность", ShieldCheck],
              ],
            },
          ] as const);
    return (
      <div className="personal-menu">
        {groups.filter(group=>!example||group.title!=="Настройки").map((group) => (
          <article key={group.title}>
            <h2>{group.title}</h2>
            {group.rows.map(([name, Icon]) => (
              <button
                key={name}
                className="row link"
                onClick={() => navigate(name)}
              >
                <Icon size={20} />
                {name}
                <ChevronRight size={18} />
              </button>
            ))}
          </article>
        ))}
        {preview && section==="Ещё" && <button className="link" onClick={preview}>Открыть пример</button>}
      </div>
    );
  }
  if (hidden)
    return (
      <article className="hero">
        <small>{section} · Конфиденциальность</small>
        <strong>•••••</strong>
        <p>
          Значения, история и формы скрыты. Нажмите на глаз, чтобы открыть
          данные.
        </p>
      </article>
    );
  if (section === "Рынки") return <Portfolio save={save} journal={j} month={month} picker={filterMonth} navigate={navigate} />;
  if (section === "Прогноз") return <Plan journal={j} />;
  const suggestions = edit && (
    <datalist id="categories">
      {[
        ...new Set([
          "Зарплата",
          "Премии",
          "Подработка",
          "Бизнес",
          "Проценты",
          "Продукты",
          ...expenseCategories,
          "Прочее",
          ...j.ops.map((x) => x.category),
          ...j.limits.map((x) => x.category),
        ]),
      ]
        .filter(Boolean)
        .slice(0, 200)
        .map((c) => (
          <option key={c}>{c}</option>
        ))}
    </datalist>
  );
  if(salaryMode) return <article className="narrow">
    <button type="button" onClick={()=>{salaryWork.clearDraft();setSalaryMode(false);}}>К вводу дохода</button>
    <Payroll j={j} asOf={asOf} expanded save={save}/>
  </article>;
  if(edit && edit!=="new" && old?.edit===edit && !pos && !op && !goal && section!=="Бюджет")
    return <article role="alert">Записи больше нет в журнале. Изменения не применены.<button onClick={()=>navigate("Главная")}>К обзору</button></article>;
  if (edit)
    return (
      <article className="narrow">
        <div className="row">
          <h2>
            {category
              ? kinds[category]
              : editingGoal
                ? "Цель"
                : section === "Бюджет"
                  ? "Лимит"
                  : "Операция"}
          </h2>
          <button
            onClick={() => {
              work.clearDraft();
              resume(undefined);
              start("");
            }}
          >
            Отмена
          </button>
        </div>
        {pending && (
          <p>
            Сначала добавьте счёт. После сохранения откроется форма{" " }
            {pending === "income" ? "дохода" : pending==="transfer"?"перевода":"расхода"}.
          </p>
        )}
        <form
          method="post"
          onSubmit={submit}
          autoComplete="off"
          key={section + edit}
          ref={work.attach}
          onChange={e=>{
            const form=e.currentTarget;
            const movement=form.elements.namedItem("movementType");
            work.record(form,{edit,type:movement instanceof HTMLSelectElement ? movement.value as Movement : type,month,pending,fromMarkets});
          }}
        >
          {category ? (
            <>
              {field(
                category === "debt" ? "Кредитор" : "Название",
                "name",
                pos?.name,
                "text",
                true,
              )}
              <label>
                Тип
                <select defaultValue={pos?.type} name="type">
                  {classes[category].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              {field(
                "Дата открытия",
                "date",
                pos?.date ?? current,
                "date",
                true,
              )}
              {cash(
                category === "debt"
                  ? "Начальный долг, ₽"
                  : "Начальный остаток, ₽",
                "opening",
                pos?.opening,
              )}
              {pos?.instrument && <label>Начальное количество<input name="openingUnits" inputMode="decimal" defaultValue={pos.quantity} required/></label>}
              {category === "account" && (
                <>
                  {cash(
                    "Лимит немедленного снятия, ₽",
                    "available",
                    pos?.available,
                  )}
                  <Hint label="Доступность денег">
                    0 — средства заблокированы. Пусто — доступен весь остаток,
                    для вклада по умолчанию 0. Для доступного вклада укажите
                    сумму.
                  </Hint>
                </>
              )}
              {category === "debt" && (
                <>
                  {cash("Годовая ставка, %", "rate", pos?.missingRate?undefined:pos?.rate)}
                  {(j.signature?.enabled || pos?.cardTerms) && <details open={pos?.type==="Кредитная карта"}><summary>Условия кредитной карты</summary>
                     <small>Для типа «Кредитная карта». Укажите данные выписки. Лимит не входит в капитал.</small>
                     {cash("Общий лимит, ₽","cardLimit",pos?.cardTerms?.limit)}
                     {field("Льготный период до","graceEnd",pos?.cardTerms?.graceEnd,"date")}
                     {cash("Для сохранения льготы, ₽","graceAmount",pos?.cardTerms?.graceAmount)}
                     {field("Дата выписки","termsDate",pos?.cardTerms?.asOf??current,"date")}
                     <ContractFields pos={pos} card/>
                  </details>}
                  {cash("Обязательный платёж, ₽", "payment", pos?.payment)}
                  {field("Следующий платёж", "due", pos?.due, "date")}
                  {field(
                    "Срок в месяцах",
                    "term",
                    String(pos?.term ?? 0),
                    "number",
                  )}
                  {(j.signature?.enabled || pos?.contract) && <ContractFields pos={pos}/>}
                  <Hint label="Новый кредит">
                    При зачислении нового кредита укажите начальный долг 0 и
                    добавьте «Получение кредита».
                  </Hint>
                </>
              )}
            </>
          ) : section === "Операции" ? (
            <>
              <label>
                Вид операции
                <select
                  name="movementType" value={type}
                  onChange={(e) => choose(e.target.value as Movement)}
                >
                  {Object.entries(types).map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              {edit==="new" && (type==="income"||type==="expense") && <>
                {[false,true].map(repeat=><button type="button" key={String(repeat)}
                  onClick={e=>{
                    const form=e.currentTarget.form!;
                    const flag=(name:string)=>form.elements.namedItem(name) as HTMLInputElement;
                    flag("plan").checked=repeat;
                    flag("regular").checked=repeat;
                    if(!repeat){
                      const interval=form.elements.namedItem("interval") as HTMLSelectElement|null;
                      if(interval){interval.value="1";interval.dispatchEvent(new Event("change",{bubbles:true}));}
                      for(const name of ["until","shift"]) if(flag(name)) flag(name).value=name==="until"?"":"none";
                    }
                    work.record(form,{edit,type,month,pending,fromMarkets});
                    warn("");
                  }}>{repeat?"Регулярный":"Разовый"} {type==="income"?"доход":"расход"}</button>)}
                {type==="income" && <button type="button" onClick={()=>setSalaryMode(true)}>Заработная плата</button>}
              </>}
              {field("Дата", "date", op?.date ?? current, "date", true)}
              {cash(entryFields[type] + ", ₽", "amount", op?.amount)}
              <div key={type}>
                {type === "value"
                  ? options("Актив", "from", tradeAssets, op?.from)
                  : type === "accrue"
                    ? options("Обязательство", "from", debts, op?.from)
                    : options("Счёт", "from", accounts, op?.from)}
                {(type === "buy" || type === "sell") &&
                  options("Актив", "to", tradeAssets, op?.to)}
                {(type==="buy"||type==="sell") && tradeAssets.some(a=>a.instrument) && <label>Количество для актива из каталога<input name="tradeUnits" inputMode="decimal" defaultValue={op?.quantity}/></label>}
                {type === "sell" &&
                  cash(
                    "Оценка выбывающей части до продажи, ₽",
                    "bookValue",
                    op?.bookValue,
                  )}
                {type === "transfer" &&
                  options("На счёт", "to", accounts, op?.to)}
                {(type === "payment" || type === "borrow") &&
                  options("Обязательство", "to", debts, op?.to)}
                {type === "payment" && (
                  <>
                    {cash("Проценты", "interest", op?.interest)}
                    {cash("Комиссия", "fee", op?.fee)}
                    {cash("Штраф", "fine", op?.fine)}
                    <label>
                      <input
                        type="checkbox"
                        name="early"
                        defaultChecked={op?.early}
                      />{" "}
                      Досрочно
                    </label>
                  </>
                )}
              </div>
              <label>
                Категория
                <input
                  list="categories"
                  name="category"
                  maxLength={80}
                  defaultValue={op?.category}
                />
              </label>
              {suggestions}
              {type==="expense" && <small>Выберите из списка или введите собственную категорию. Для взноса по долгу выберите «Платёж по кредиту».</small>}
              <details open={!!op?.note||undefined}><summary>Комментарий</summary>{field("Комментарий", "note", op?.note)}</details>
              <label>
                <input type="checkbox" name="plan" defaultChecked={op?.plan} />{" "}
                План без движения денег
              </label>
              <label>
                <input
                  type="checkbox"
                  name="regular"
                  defaultChecked={op?.regular}
                />{" "}
                {j.signature?.enabled?"Повторять план":"Повторять план ежемесячно"}
              </label>
              {(j.signature?.enabled||op?.event||op?.interval||op?.shift||op?.until) && (type==="income"||type==="expense")&&<>
                <IntervalFields o={op} initial={String(work.initial?.fields.interval||"")}/>
                <label>Последний месяц повторения<input name="until" type="month" defaultValue={op?.until}/></label>
                <label>Перенос плана с выходного<select name="shift" defaultValue={op?.shift??"none"}>
                  <option value="none">По указанным датам</option>
                  <option value="earlier">На предыдущий рабочий день</option>
                  <option value="later">На следующий рабочий день</option>
                </select></label>
                <small>Для плана доходов или расходов. Пятидневка РФ, федеральные переносы 2026–2027.</small>
              </>}
            </>
          ) : editingGoal ? (
            <>
              {field("Название", "name", goal?.name, "text", true)}
              {cash("Цель, ₽", "target", goal?.target)}
              {field("Срок", "due", goal?.due, "date", true)}
              {options(
                "Источник прогресса",
                "linked",
                [...accounts, ...assets],
                goal?.linked,
                true,
              )}
              {cash("Накоплено вручную", "saved", goal?.saved)}
            </>
          ) : (
            <>
              {filterMonth}
              <label>
                Категория (пусто — весь месяц)
                <input list="categories" name="category" maxLength={80} />
              </label>
              {suggestions}
              {cash("Лимит, ₽", "limit")}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="primary">Сохранить</button>
        </form>
      </article>
    );
  const goalItems = currentItems;
  // Other routes have no use for the goal editor list. Home has its own tiles.
  const goalRows = section === "Цели" ? j.goals : [];
  const progress = goalRows.map((g) => ({
    ...goalProgress(g, goalItems, asOf),
    due: g.due,
    name: g.name,
  }));
  const goals = goalRows.map((g,i) => {
    const {saved, pace, status, months, first}=progress[i];
    return (
      <article key={g.id}>
        <details className="fold" open><summary>{g.name}</summary>
        <div className="row">
          <button onClick={() => start(g.id)}>Изменить</button>
        </div>
        <p>
          {money(saved)} из {money(g.target)} · {pct(saved, g.target)}
        </p>
        {section==="Главная" && first && <b>{money(pace)} в месяц</b>}
        {section!=="Главная" && metric("Осталось накопить", Math.max(0, g.target - saved))}
        <progress max={g.target} value={Math.min(g.target, saved)} />
        {section!=="Главная" && <>
        <small>
          {status} · до {dateLabel(g.due)}
          {first && (
            <>
              {" "}
              · {months} пополнений с {dateLabel(first)}, включая текущий месяц
              · {money(pace)}/мес.
            </>
          )}
        </small>
        {saved < g.target && (
          <GoalCheck goal={g} items={goalItems} asOf={asOf} />
        )}
        {first && (
          <GoalSchedule first={first} months={months} pace={pace} remaining={g.target-saved} />
        )}
        </>}
        </details>
      </article>
    );
  });
  const add = (name: string) => (
    <button className="primary" onClick={() => start("new")}>
      <Plus size={18} />
      {name}
    </button>
  );
  function historyRows(key: string) {
    const rows = historyByKey.get(key)??[];
    return (
      <>
        {rows.slice(-limit).reverse().map(row)}
        {rows.length > limit && (
          <button onClick={() => more(limit + 40)}>Ранее</button>
        )}
      </>
    );
  }
  function row(o: Operation) {
    const costs = o.interest + o.fee + o.fine;
    return (
      <div key={o.id} className="record" data-flow={o.void ? "void" : o.kind}>
        <div className="row">
          <span>
            {types[o.kind]} {o.early ? "· досрочно" : ""}
          </span>
          <b>{!o.void && (o.kind === "income" ? "+" : o.kind === "expense" ? "−" : "")}{money(o.amount + costs)}</b>
        </div>
        <small>
          {dateLabel(o.date)} · {items.get(o.from)?.name}{" "}
          {o.to && "→ " + items.get(o.to)?.name} · {o.category}{" "}
          {o.regular && ("· "+frequency(o))} {o.plan && "· План"}{" "}
          {o.until&&"до "+period(o.until)+" включительно "}
          {o.shift&&o.shift!=="none"&&(o.shift==="earlier"?"· перенос раньше ":"· перенос позже ")}
          {o.void && "· Отменено"}
        </small>
        {o.kind === "sell" && <p>Списано с оценки {money(o.bookValue!)}</p>}
        {o.kind === "payment" && (
          <p>
            Тело {money(o.amount)} · проценты {money(o.interest)} · комиссия{" "}
            {money(o.fee)} · штраф {money(o.fine)}
          </p>
        )}
        {o.note && <p>{o.note}</p>}
        {o.payroll&&o.category==="Зарплата"&&<small>План месяца при создании графика · {money(o.payroll.monthly)}
          {o.payroll.before!=null&&" · до удержаний "+money(o.payroll.before)}
          {o.payroll.withheld!=null&&" · удержано "+money(o.payroll.withheld)}
          {o.payroll.accrued!=null&&" · начислено "+money(o.payroll.accrued)}
          {o.payroll.worked!=null&&" · дней "+o.payroll.worked+" из "+o.payroll.norm}
        </small>}
      </div>
    );
  }
  function projection() {
    if (!debts.some((d) => d.balance || d.accrued))
      return (
        <article>Добавьте долг с непогашенным остатком для сравнения.</article>
      );
    function compare() {
      try {
        const monthly = parseMoney(extra || "0"),
          single = parseMoney(once || "0");
        if (!outlook) return <p role="alert">Проверьте суммы в плане.</p>;
        const { debts, first } = outlook;
        if (!debts.some(d=>d.balance || d.accrued)) return <p>Если выполнить план текущего месяца, долг будет закрыт.</p>;
        const base = forecast(debts, 0, "rate", first, 0, "original");
        const rows = [
          { name: "Исходный график", f: base, method: null },
          ...(["rate", "small"] as const).flatMap((method) =>
            (["term", "payment"] as const).map((mode) => ({
              method,
              name:
                (method === "rate" ? "Лавина" : "Снежный ком") +
                " · " +
                (mode === "term" ? "сократить срок" : "снизить платёж"),
              f: forecast(debts, monthly, method, first, single, mode),
            })),
          ),
        ];
        const best = Math.min(
          ...rows.filter((r) => r.f.finished).map((r) => r.f.cost),
        );
        const max = Math.max(1, ...rows.map(({ f }) => f.cost));
        return (
          <>
            <h3>Сравнение стратегий</h3>
            <Hint label="Период расчёта">
              С {period(first)} · после оставшихся платежей текущего месяца.
            </Hint>
            {(outlook.undated || !!outlook.current?.unknown.length) && <p role="alert">График приблизительный. Для долгов без даты предполагаем платёж первого числа следующего месяца.</p>}
            {outlook.estimatedCards && <p role="alert">После срока выписки взносы по карте указаны для симуляции. Проверьте новый минимум в банке.</p>}
            {outlook.futurePayment && <p role="alert">Сравнение стратегий основано на расчётном графике. Индивидуальные взносы учтены в отдельном прогнозе.</p>}
            {outlook.missing && (
              <p role="alert">
                Есть долг без обязательного платежа. Проверьте график.
              </p>
            )}
            {outlook.empty && (
              <p>
                Плановых доходов и расходов на год нет. Расчёт доступных денег
                учитывает только платежи по долгам.
              </p>
            )}
            {Number.isFinite(best) && (
              <p>
                Минимум процентов среди завершённых графиков · {money(best)}
              </p>
            )}
            {rows.map(({ name, f, method }) => {
              const impact = debtImpact(outlook, f.schedule);
              const allocations = f.schedule.filter(
                (s) => s.extraPayments.length,
              );
              return (
                <details key={name}>
                  <summary>
                    {name}
                    {f.finished && f.cost === best
                      ? " · минимум процентов"
                      : ""}
                    <br />
                    {f.finished
                      ? money(f.cost) + " · до " + dateLabel(f.lastDate)
                      : "Не погашено за 600 месяцев"}
                    <progress
                      aria-label={name}
                      style={{ width: "100%" }}
                      value={f.cost}
                      max={max}
                    />
                  </summary>
                  {base.finished &&
                    f.finished &&
                    metric("Экономия на процентах", base.cost - f.cost)}
                  {method && (
                    <details>
                      <summary>Приоритеты по текущим остаткам</summary>
                      <Hint label="Как выбран приоритет">
                        Ориентир на сегодня. После обязательных платежей порядок
                        пересчитывается среди кредитов, по которым уже начались
                        выплаты.
                      </Hint>
                      {debts
                        .filter((d) => d.balance || d.accrued)
                        .sort((a, b) =>
                          method === "rate"
                            ? b.rate - a.rate
                            : a.balance - b.balance,
                        )
                        .map((d, i) =>
                          metric(
                            i + 1 + ". " + d.name,
                            money(d.balance) + " · " + decimal(d.rate) + "%",
                          ),
                        )}
                    </details>
                  )}
                  {f !== base &&
                    (allocations.length ? (
                      <>
                        <h3>Куда направить доплату</h3>
                        <small>
                          После обязательных платежей. Включено
                          перераспределение свободного остатка.
                        </small>
                        {allocations[0].extraPayments.map((p, i) =>
                          metric(
                            i +
                              1 +
                              ". " +
                              p.name +
                              " · " +
                              period(allocations[0].month),
                            p.amount,
                          ),
                        )}
                      </>
                    ) : (
                      <p>Доплаты не потребовались или не заданы.</p>
                    ))}
                  <h3>Прогноз на {period(impact.end.month)}</h3>
                  {metric("Чистый капитал", impact.end.wealth)}
                  {f !== base &&
                    metric("Разница с базовым прогнозом", impact.end.gain)}
                  {metric("Доступные деньги", impact.end.liquid)}
                  {impact.dayGap && (<p role="alert">Первый дефицит · {dateLabel(impact.dayGap.date)} · не хватает {money(-impact.dayGap.low)}. Списания учитываем до поступлений за тот же день.</p>)}
                  {f !== base && (
                    <details>
                      <summary>
                        Изменение свободного потока за 12 месяцев
                      </summary>
                      <small>
                        Плюс означает меньший платёж относительно исходного
                        графика, минус — дополнительные затраты.
                      </small>
                      {impact.months.map((m) =>
                        metric(period(m.month), m.freed),
                      )}
                    </details>
                  )}
                  {f.finished && f.months > 0 && (
                    <>
                      {metric("Первый платёж", dateLabel(f.firstDate))}
                      {metric("Последний платёж", dateLabel(f.lastDate))}
                      {metric("Месяцев", String(f.months))}
                      {metric("Всего выплат", f.total)}
                      {base.finished &&
                        metric(
                          "Сокращение срока, мес.",
                          String(base.months - f.months),
                        )}
                      <p>Порядок погашения</p>
                      {f.closed.map((x, i) => (
                        <p key={i}>
                          {dateLabel(x.slice(0, 10))} · {x.slice(11)}
                        </p>
                      ))}
                    </>
                  )}
                  {metric(
                    f.finished ? "Будущие проценты" : "Проценты за 600 месяцев",
                    f.cost,
                  )}

                  <details>
                    <summary>Платежи и остатки долга</summary>
                    {f.schedule.map((s) => (
                      <div key={s.month}>
                        {metric(
                          period(s.month),
                          money(s.paid) + " / " + money(s.debt),
                        )}
                        {s.extraPayments.map((p) => (
                          <small key={p.key}>
                            Доплата · {p.name} · {money(p.amount)}
                            <br />
                          </small>
                        ))}
                      </div>
                    ))}
                  </details>
                </details>
              );
            })}
          </>
        );
      } catch {
        return (
          <p role="alert">Проверьте суммы и допустимый размер прогноза.</p>
        );
      }
    }
    return (
      <article>
        <label>
          Разово в первый платёж, ₽
          <RubleField value={once} onValue={setOnce} />
        </label>
        <label>
          Дополнительно в месяц, ₽
          <RubleField value={extra} onValue={setExtra} />
        </label>
        {compare()}
        <p>
          Лавина — сначала высокая ставка. Снежный ком — меньший остаток. Для
          отдельного сценария оставьте второе поле пустым.
        </p>
        <Hint label="Условия расчёта долга">
          Оценка, без будущих комиссий. Проценты за месяц — годовая ставка / 12
          с первого платежа. Без даты начинаем с первого числа следующего
          месяца. Исходный график без перераспределения. Для сокращения срока
          сохраняем общий бюджет, для снижения платежа уменьшаем взнос
          пропорционально остатку после доплаты. Условия банка могут отличаться.
        </Hint>
      </article>
    );
  }
  function summary(label: string, value: string, detail: string) {
    return (
      <article className="finance-summary">
        <span>{label}</span>
        <b>{value}</b>
        <span>{detail}</span>
      </article>
    );
  }
  if (section === "Аналитика") {
    const selected = data[data.length - 1],
      prev = data[data.length - 2];
    const known = (m: string) => j.items.some((p) => p.date.slice(0, 7) <= m);
    const change = (x: number, y: number) => {
      const d = delta(x, y);
      return typeof d === "number" ? (d > 0 ? "+" : "") + money(d) : d;
    };

    return (
      <>
        {filterMonth}
        {!known(month) ? (
          <article>Нет данных за этот месяц</article>
        ) : (
          <>
            {summary(
              "Свободный денежный поток",
              money(selected.free),
              known(prev.m)
                ? change(selected.free, prev.free) + " к " + period(prev.m)
                : "Нет данных за предыдущий месяц",
            )}
            <article>
              <details className="fold" open><summary>Сравнение месяцев</summary>
              <div className="comparison">
                <small>Показатель</small>
                <small>{period(prev.m)}</small>
                <small>{period(month)}</small>
                {(
                  [
                    ["Доходы", "income"],
                    ["Расходы", "expenses"],
                    ["Погашено по основному долгу", "principal"],
                    ["Свободный поток", "free"],
                    ["Чистый поток", "flow"],
                  ] as const
                ).map(([label, key]) => (
                  <div className="compare-row" key={key}>
                    <span>{label}</span>
                    <span>{known(prev.m) ? money(prev[key]) : "—"}</span>
                    <b>{money(selected[key])}</b>
                  </div>
                ))}
              </div>
              <Hint label="Что такое свободный поток">
                Свободный поток равен доходам за вычетом расходов и погашенной
                части основного долга. Текущий месяц может быть неполным.
              </Hint>
            </details></article>
            <ExpenseInsights j={j} month={month} />
          </>
        )}
        <article>
          <details className="fold" open><summary>Динамика</summary>
          <div className="chips">
            {[3, 6, 12].map((n) => (
              <button
                key={n}
                aria-pressed={range === n}
                onClick={() => zoom(n)}
              >
                {n}М
              </button>
            ))}
          </div>
          {data
            .slice()
            .reverse()
            .map((s) =>
              !known(s.m) ? (
                <p key={s.m}>{period(s.m)} · Нет данных</p>
              ) : (
                <details key={s.m}>
                  <summary>
                    {period(s.m)} · {money(s.wealth)}
                  </summary>
                  {metric("Доходы", s.income)}
                  {metric("Расходы", s.expenses)}
                  {metric("Основной долг погашен", s.principal)}
                  {metric("Свободный поток", s.free)}
                  {metric("Долг", s.debt)}
                </details>
              ),
            )}
        </details></article>
        <article>
          <details className="fold" open><summary>Структура капитала · {period(month)}</summary>
          {!selected.list.length && <p>Нет записей на эту дату</p>}
          {selected.list.map((p) =>
            metric(kinds[p.kind] + " · " + p.name, p.balance + p.accrued),
          )}
        </details></article>
      </>
    );
  }
  const active = progress
    .filter((g) => g.first)
    .sort((a, b) => a.due.localeCompare(b.due));
  const overdue = progress.filter((g) => g.status === "Срок прошёл").length;
  if (category)
    return (
      <>
        {category === "account"
          ? summary(
              "Всего на счетах",
              money(sum(accounts.map((p) => p.balance))),
              "Доступно сразу · " + money(report.liquid),
            )
          : category === "debt"
            ? summary(
                "Всего долгов",
                money(report.debt),
                "По договорам в месяц · " + money(report.monthly),
              )
            : summary(
                "Прочие активы",
                money(sum(assets.map((p) => p.balance))),
                "По текущей оценке",
              )}
        {list.some((p) => p.kind === category && p.archived) && (
          <small>Остатки архивных записей включены в итог.</small>
        )}
        {add("Добавить " + kinds[category].toLowerCase())}
        {category === "debt" && (
          <article>
            <button
              className="primary"
              aria-expanded={calculator}
              onClick={() => toggleCalculator(!calculator)}
            >
              Калькулятор досрочного погашения
            </button>
            {calculator && projection()}
            <Hint label="Состав обязательств">
              Обязательства — основной долг и начисленные непогашенные проценты.
            </Hint>
          </article>
        )}
        {category === "debt" && (
          <>
            <Calculators j={j} />
            {debts.some(d => d.balance || d.accrued) && <DebtFree j={j} asOf={asOf} />}
            <DebtMonth j={j} asOf={asOf} navigate={navigate} />
            {debts.some(d => (d.balance || d.accrued) && d.due > asOf.slice(0,7) + "-31") && (
              <article>
                <details className="fold" open><summary>После текущего месяца</summary>
                {debts.filter(d => (d.balance || d.accrued) && d.due > asOf.slice(0,7) + "-31")
                  .sort((a,b) => a.due.localeCompare(b.due))
                  .map(d => metric(dateLabel(d.due) + " · " + d.name, d.payment || "Уточните сумму"))}
              </details></article>
            )}
          </>
        )}
        {!list.some((x) => x.kind === category) && (
          <article>Пока нет записей. Добавьте первую.</article>
        )}
        <div className="cards">
          {list
            .filter((x) => x.kind === category)
            .map((p) => (
              <article key={p.key}>
                <details open className="fold"><summary>{p.name}</summary>
                <small>
                  {p.type} · RUB {p.archived ? "· Архив" : ""}
                </small>
                <b>{money(p.balance)}</b>
                {metric("Начальный остаток", p.opening)}
                {category === "debt" && (
                  <>
                    {metric("Начислено", p.accrued)}
                    {metric("Ставка", p.missingRate?"Не указана":decimal(p.rate) + "%")}
                    {p.cardTerms && <>
                      <small>Выписка на {dateLabel(p.cardTerms.asOf)}. После платежа обновите условия по данным банка.</small>
                      {p.cardTerms.limit!=null&&metric("Кредитный лимит",p.cardTerms.limit)}
                      {p.cardTerms.graceEnd&&metric("Льготный период до",dateLabel(p.cardTerms.graceEnd))}
                      {p.cardTerms.graceAmount!=null&&metric("Для сохранения льготы",p.cardTerms.graceAmount)}
                    </>}
                    {metric(p.type==="Кредитная карта"?"Минимальный платёж":"Платёж", p.payment || "Не указан")}
                    {p.due&&metric("Ближайшая дата",dateLabel(p.due))}
                    {(j.signature?.enabled||p.contract)&&<ContractSummary d={p} asOf={asOf}/>}
                    <small>
                      {p.balance || p.accrued ? "Активен" : "Погашен"} ·{" "}
                      {p.term?p.term+" мес.":"Срок не указан"}
                    </small>
                  </>
                )}
                <details>
                  <summary>История</summary>
                  {historyRows(p.key)}
                </details>
                <div className="row">
                  <button onClick={() => start(p.key)}>Изменить</button>
                  <button
                    onClick={() =>
                      save(
                        {
                          ...j,
                          items: j.items.map((x) =>
                            x.key === p.key
                              ? { ...x, archived: !x.archived }
                              : x,
                          ),
                        },
                        () => {},
                      )
                    }
                  >
                    {p.archived ? "Вернуть" : "В архив"}
                  </button>
                </div></details>
              </article>
            ))}
        </div>
      </>
    );
  if (section === "Цели")
    return (
      <>
        {summary(
          "Достигнуто целей",
          progress.filter((g) => g.status === "Достигнута").length +
            " из " +
            progress.length,
          "В работе · " + active.length + "   /   Срок прошёл · " + overdue,
        )}
        {active.length > 0 && (
          <article>
            {metric("Ближайший срок", dateLabel(active[0].due))}
            {metric("Взнос по этой цели в месяц", active[0].pace)}
            <small>{active[0].name}</small>
          </article>
        )}
        {!goals.length && (
          <p>Задайте сумму и срок, чтобы рассчитать ежемесячный взнос.</p>
        )}
        {add("Добавить цель")}
        <QuestBoard journal={j} save={save} />
        <Allocation journal={j} asOf={asOf} />
        {goals}
      </>
    );
  if (section === "Операции")
    return (
      <>
        <h2>Операции</h2>
        {add("Добавить операцию")}
        {!accounts.length && (
          <button className="link" onClick={() => navigate("Счета")}>
            Сначала создайте счёт →
          </button>
        )}
        <article>
          <div className="chips" role="group" aria-label="Тип операции">
            {Object.entries({all: "Все", income: "Доходы", expense: "Расходы"}).map(([key, title]) => (
              <button key={key} aria-pressed={direction === key} onClick={() => { setDirection(key); selectPage(0); }}>
                {title}
              </button>
            ))}
          </div>
          <label>
            Поиск
            <input
              type="search"
              autoComplete="off"
              value={text}
              onChange={(e) => {search(e.target.value);selectPage(0)}}
            />
          </label>
          <label>
            Счёт
            <select value={account} onChange={(e) => {filter(e.target.value);selectPage(0)}}>
              <option value="">Все</option>
              {accounts.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={past}
              onChange={(e) => {history(e.target.checked);selectPage(0)}}
            />{" "}
            Показать отменённые записи
          </label>
        </article>
        {pagesCount>1&&<article className="row" aria-label="Страницы операций">
          <button type="button" aria-label="Предыдущая страница" disabled={!selectedPage} onClick={()=>selectPage(selectedPage-1)}>‹</button>
          <label>Страница из {pagesCount}
            <input type="number" min={1} max={pagesCount} key={selectedPage} defaultValue={selectedPage+1}
              onBlur={e=>{const value=Number(e.target.value);if(Number.isInteger(value)&&value>=1&&value<=pagesCount)selectPage(value-1);else e.target.value=String(selectedPage+1)}}
              onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur()}} />
          </label>
          <button type="button" aria-label="Следующая страница" disabled={selectedPage===pagesCount-1} onClick={()=>selectPage(selectedPage+1)}>›</button>
        </article>}
        {filtered.slice(selectedPage*pageSize,(selectedPage+1)*pageSize).map((o) => (
          <article key={o.id}>
            {row(o)}
            {!o.void && (
              <div className="row">
                <button onClick={() => start(o.id, o.kind)}>Изменить</button>
                <button
                  onClick={() => {
                    if (confirm(cancellationMessage(j,o)))
                      save(voidOperation(j,o),() => {});
                  }}
                >
                  Отменить операцию
                </button>
              </div>
            )}
            {historyByKey.has(o.id) && (
              <details>
                <summary>История изменений</summary>
                {historyByKey.get(o.id)!
                  .map((h, i) => (
                    <div key={i}>{row(h)}</div>
                  ))}
              </details>
            )}
          </article>
        ))}
        {!filtered.length && <p>Нет операций</p>}
        {selectedPage+1 < pagesCount && (
          <button className="primary" onClick={() => {selectPage(selectedPage+1);window.scrollTo(0,0)}}>
            Следующие 50 операций
          </button>
        )}
      </>
    );
  if (section === "Бюджет") {
    const old = project(j, monthAt(month, -1));
    return (
      <>
        {filterMonth}
        {add("Задать лимит")}
        <BudgetDashboard j={j} month={month} onMonth={select} asOf={asOf} save={save}/>
        {month === asOf.slice(0, 7) && <Month j={j} asOf={asOf} save={save} />}
        <article>
          <h3>Движение за месяц · {period(month)}</h3>
          <small>План по дате движения средств без платежей по долгам. Факт включает уплаченные проценты, комиссии и штрафы.</small>
          {metric("План доходов", report.plannedIncome)}
          {metric("Доходы по факту", report.income)}
          {metric(
            "Доходы сверх плана (+) или ниже (−)",
            delta(report.income, report.plannedIncome),
          )}
          {metric(
            "Расходы сверх плана (+) или ниже (−)",
            delta(report.expenses, report.plannedExpense),
          )}
          {metric("План расходов", report.plannedExpense)}
          {metric("Расходы", report.expenses)}
          {metric(
            "Изменение к прошлому месяцу",
            delta(report.expenses, old.expenses),
          )}
        </article>
        {j.limits
          .filter((l) => l.month === month && !l.carry && !l.annual)
          .map((l) => (
            <article key={l.category}>
              <details className="fold" open><summary>{l.category || "Весь месяц"}</summary>
              {metric("Лимит", l.amount)}
              {metric(
                "Осталось",
                delta(
                  l.amount,
                  l.category
                    ? (report.breakdown.get(l.category) ?? 0)
                    : report.expenses,
                ),
              )}
            </details></article>
          ))}
        <article>
          <details className="fold" open><summary>Расходы по категориям</summary>
          {[...report.breakdown].map(([key, n]) => metric(key, n))}
        </details></article>
      </>
    );
  }
  return <Home goals={j.goals.map(g=>({...g,...goalProgress(g,currentItems,asOf)}))}
    edit={id=>start(id)} open={()=>navigate("Цели")} blocks={{
    capital:<CapitalTrend key={current} j={j} end={current} value={report.wealth} />,
    actions:<div className="shortcuts">
        {(["income", "expense"] as const).map((kind, i) => (
          <button
            key={kind}
            onClick={() =>
              navigate(accounts.length ? "Операции" : "Счета", kind)
            }
          >
            {i ? <Minus /> : <Plus />}
            {i ? "Расход" : "Доход"}
          </button>
        ))}
        <button onClick={() => navigate(accounts.length>1?"Операции":"Счета",accounts.length?"transfer":undefined)}>
          <ArrowLeftRight />
          Перевод
        </button>
        <button onClick={() => navigate("Операции")}>
          <History />
          История
        </button>
      </div>,
    setup:!accounts.length && <article>
        <button className="primary" onClick={()=>navigate("Счета")}>Создать первый счёт</button>
        {preview && <button className="link" onClick={preview}>Открыть пример</button>}
      </article>,
    portfolio:assets.some(a=>a.type==="Инвестиции") && <PortfolioTile journal={j} day={asOf} open={()=>navigate("Рынки")}/>,
    daily:!!accounts.length && <Daily j={j} day={asOf}/>,
    payments:!!accounts.length && <Daily j={j} day={asOf} paymentsOnly/>,
    debt:debts.some(d => d.balance || d.accrued) && <DebtMonth j={j} asOf={asOf} home navigate={navigate} />,
    calendar:<CashCalendar j={j} asOf={asOf} openOperation={id=>navigate("Операции",undefined,undefined,id)} />,
    quests:<QuestFocus history={j.questRevisions} day={asOf} open={()=>navigate("Цели")} />,
    month:<details className="extraHome"><summary>Итоги месяца и структура капитала</summary>
      {filterMonth}
      <section className="monthOverview" aria-label="Итоги месяца">
          <div className="pair flow">
            <article>
              <small>
                <Plus />
                Доходы
              </small>
              <b>{money(report.income)}</b>
            </article>
            <article>
              <small>
                <Minus />
                Расходы
              </small>
              <b>{money(report.expenses)}</b>
            </article>
          </div>

        <div className="row metric">
          <span>Свободный денежный поток</span>
          <b>{money(report.free)}</b>
        </div>
        <details><summary>Как рассчитано</summary>Доходы за вычетом расходов и погашенного основного долга.</details>
      </section>
      <div className="cards">
        <div>
          <article className="hero">
            <details>
              <summary>Совокупные активы · {money(report.assets)}</summary>
              <small>
                Денежные средства плюс текущая оценка прочих активов. Чистый
                капитал — совокупные активы минус обязательства.
              </small>
              {metric("Денежные средства", sum(accounts.map((x) => x.balance)))}
              {accounts.map((p) => metric(p.name, p.balance))}
              {metric("Прочие активы", sum(assets.map((x) => x.balance)))}
              {assets.map((p) => metric(p.name, p.balance))}
              <button onClick={() => navigate("Активы")}>Открыть активы</button>
            </details>
            <button className="link" onClick={() => navigate("Долги")}>
              Обязательства · {money(report.debt)} ›
            </button>
            <details>
              <summary>Ликвидный капитал · {money(report.liquid)}</summary>
              <small>Средства, доступные для немедленного снятия</small>
              {accounts.map((p) =>
                metric(
                  p.name,
                  Math.min(
                    p.balance,
                    p.available ?? (p.type === "Вклад" ? 0 : p.balance),
                  ),
                ),
              )}
            </details>
          </article>
        </div>
        <div>
          <article>
            <details className="fold" open><summary>Денежный поток · {period(month)}</summary>

            {metric("Норма сбережений", pct(report.income - report.expenses, report.income))}
            <details>
              <summary>Как сложился денежный поток</summary>
              <small>Свободный поток равен доходам за вычетом расходов и погашенного основного долга. Чистый учитывает также кредиты и сделки с активами.</small>
            {metric("Чистый денежный поток", report.flow)}
            {metric("Погашение основного долга", report.principal)}
            {metric("Покупки и продажи активов, нетто", report.investments)}
            {metric("Полученные кредиты", report.borrowed)}

            {metric(
              "Текущие платежи / доход периода",
              pct(report.monthly, report.income),
            )}
            </details>
          </details></article>
        </div>
      </div>
      </details>,
    analysis:<button className="link" onClick={() => navigate("Аналитика")}>
        Подробная аналитика →
      </button>,
    forecast:<button className="link" onClick={() => navigate("Прогноз")}>
        Прогноз капитала →
      </button>
  }}/>;
}

// A closed schedule can contain 120 rows. Build only the schedule a person
// actually requested, and unmount it immediately when the panel closes.
function GoalSchedule({ first, months, pace, remaining }: {
  first: string; months: number; pace: number; remaining: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>График накоплений</summary>
      {open && Array.from({length: Math.min(months,120)}, (_,i) => (
        <div className="row metric" key={i}>
          <span>{period(monthAt(first.slice(0,7),i))}</span>
          <b>{rubles(Math.min(pace,Math.max(0,remaining-i*pace)))}</b>
        </div>
      ))}
      {open && months>120 && <small>Показаны первые 120 месяцев</small>}
    </details>
  );
}

export function GoalCheck({
  goal,
  items,
  asOf,
}: {
  goal: Journal["goals"][number];
  items: ReturnType<typeof project>["items"];
  asOf: string;
}) {
  const [raw, set] = useState("");
  const [open,show]=useState(false);
  let result;
  try {
    if (raw.trim()) result = savingPath(goal, items, parseMoney(raw), asOf);
  } catch {}
  return (
    <details onToggle={e=>show(e.currentTarget.open)}>
      <summary>Проверить свой взнос</summary>
      {open && <>
      <label>
        Мой взнос в месяц, ₽
        <RubleField value={raw} onValue={set} />
      </label>
      <small>
        Первый взнос сегодня, далее ежемесячно. В последний месяц внесите деньги
        до срока цели. Без доходности и снятий. Записи не меняются.
      </small>
      {result ? (
        <div aria-live="polite">
          <p>
            {result.eta
              ? "Цель будет достигнута при таком взносе · " + period(result.eta)
              : raw.trim() && parseMoney(raw) === 0
                ? "Без взносов цель не достигается"
                : "Срок за пределами календаря"}
          </p>
          {result.shortfall === null ? (
            <p>Срок прошёл. Прогноз рассчитан от сегодняшнего остатка.</p>
          ) : result.shortfall === 0 ? (
            <p>Успеваете к сроку</p>
          ) : (
            <>
              <p>Не хватит к сроку · {rubles(result.shortfall)}</p>
              <p>
                Увеличьте взнос на {rubles(result.pace - parseMoney(raw))} в
                месяц, чтобы успеть.
              </p>
            </>
          )}
        </div>
      ) : (
        raw.trim() && (
          <p role="alert">Введите сумму от нуля с точностью до копейки.</p>
        )
      )}
      </>}
    </details>
  );
}

function Allocation({ journal, asOf }: { journal: Journal; asOf: string }) {
  const [raw, set] = useState("");
  const [months, horizon] = useState(3);
  const [loss, stress] = useState(false);
  const [choice, choose] = useState(0);
  const [order, reorder] = useState<string[]>([]);
  const ids = useMemo(() => {
    const all = journal.goals
      .slice()
      .sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id))
      .map((g) => g.id);
    return [
      ...order.filter((x) => all.includes(x)),
      ...all.filter((x) => !order.includes(x)),
    ];
  }, [journal, order]);
  const {viewRunway}=useContext(ViewContext);
  const safety = useMemo(() => {
    try {
      return viewRunway(journal,months,asOf);
    } catch (e) {
      if (e instanceof Error && e.message === "manual payments") return "Ручные платежи будущих месяцев могут дублировать график. Распределение временно недоступно.";
      return e instanceof Error && e.message === "missing payment"
        ? "Проверьте даты и обязательные платежи по всем долгам."
        : "Проверьте суммы в прогнозе.";
    }
  }, [journal, months, asOf]);
  const variants = useMemo(() => {
    if (!raw.trim()) return null;
    try {
      return compareAllocation(journal, parseMoney(raw), asOf, ids, loss);
    } catch {
      return null;
    }
  }, [raw, journal, asOf, ids, loss]);
  const a = variants?.[choice];
  const names = ["По сроку", "По меньшему остатку", "Мой порядок"];
  if (typeof safety !== "string" && safety.unknown.length) return <article role="alert">Чтобы рассчитать резерв и распределить деньги, уточните даты и суммы платежей — {safety.unknown.join(", ")}.</article>;
  if (typeof safety === "string")
    return <article role="alert">{safety}</article>;
  return (
    <article>
      {safety.estimatedCards && <p role="alert">Резерв и распределение приблизительны. Взносы по карте после срока выписки рассчитаны по прежней сумме.</p>}
      <details>
        <summary>Резерв при потере дохода</summary>
        <Hint label="Как рассчитан резерв">
          Считаем оставшиеся расходы и платежи по долгам с {dateLabel(asOf)} до конца месяца.
          Затем добавляем полные месяцы без дохода. Уже оплаченные части связанных планов вычтены.
        </Hint>
        <div className="chips">
          {[1, 3, 6, 12].map((n) => (
            <button
              key={n}
              aria-pressed={months === n}
              onClick={() => horizon(n)}
            >
              {n} мес.
            </button>
          ))}
        </div>
        {safety.noExpenses && (
          <p role="alert">
            Расходы не запланированы на выбранные полные месяцы. Резерв может быть занижен.
          </p>
        )}
        {!safety.noExpenses && safety.uncoveredMonths.length > 0 && (
          <p role="alert">Нет расходов в плане за {safety.uncoveredMonths.map(m => period(m)).join(", ")}. Проверьте сумму резерва.</p>
        )}
        <p>Нужно по внесённым данным · {rubles(safety.required)}</p>
        <p>До конца текущего месяца · {rubles(safety.remainder)}</p>
        <p>Следующие {months} мес. · {rubles(safety.required - safety.remainder)}</p>
        <details>
          <summary>Расчёт по месяцам</summary>
          {safety.breakdown.slice(0, months + 1).map((r, i) => (
            <p key={r.m}><b>{period(r.m)}{!i && " · остаток месяца"}</b><br />
              Расходы {rubles(r.expenses)} · Долги {rubles(r.loans)}
            </p>
          ))}
        </details>
        <p>Доступно до распределения на цели · {rubles(safety.available)}</p>
        <p>Не хватает · {rubles(safety.missing)}</p>
        {safety.selectedCoverage !== null && (
          <p>Полных месяцев без дохода по плану · {safety.selectedCoverage} из {months}</p>
        )}
        {safety.firstShortfall && <p>Первый дефицит · {dateLabel(safety.firstShortfall.date)} · не хватает {rubles(-safety.firstShortfall.low)}</p>}
        {ids.length > 0 && (
          <button
            className="link"
            onClick={() => set(decimal(safety.required))}
          >
            Подставить резерв в распределение
          </button>
        )}
      </details>
      {ids.length > 0 && (
        <details>
          <summary>Распределение между целями</summary>
          <p>
            Уже накопленные суммы закрепляются по срокам. Порядок меняет только
            новые взносы. Сценарий действует до выхода из раздела.
          </p>
          <label>
            <input
              type="checkbox"
              checked={loss}
              onChange={(e) => stress(e.target.checked)}
            />{" "}
            Без доходов все 12 месяцев
          </label>
          <Hint label="Как учитывается резерв">
            Резерв остаётся неприкосновенным даже при потере дохода.
          </Hint>
          <label>
            Неприкосновенный резерв, ₽
            <RubleField placeholder="Введите сумму или 0" value={raw} onValue={set} />
          </label>
          {raw.trim() && !variants ? (
            <p role="alert">Проверьте резерв и суммы в прогнозе.</p>
          ) : (
            a && (
              <>
                <h3>Сегодня и 12 полных месяцев</h3>
                <div className="chips">
                  {names.map((n, i) => (
                    <button
                      key={n}
                      aria-pressed={choice === i}
                      onClick={() => choose(i)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                {choice === 2 &&
                  ids.map((id, i) => (
                    <div className="row" key={id}>
                      <span>
                        {i + 1}. {journal.goals.find((g) => g.id === id)?.name}
                      </span>
                      {i > 0 && (
                        <button
                          onClick={() => {
                            const next = ids.slice();
                            [next[i], next[i - 1]] = [next[i - 1], next[i]];
                            reorder(next);
                          }}
                        >
                          Выше
                        </button>
                      )}
                    </div>
                  ))}
                <details>
                  <summary>Сравнить остатки по целям</summary>
                  <Hint label="Как сравниваются цели">
                    Сколько останется накопить к сроку или к концу 12 месяцев,
                    если срок позже.
                  </Hint>
                  {a.goals
                    .filter((g) => !g.expired)
                    .map((g) => (
                      <div key={g.id} className="record">
                        <b>{g.name}</b>
                        {variants?.map((v, i) => (
                          <p key={i}>
                            {names[i]} ·{" "}
                            {rubles(
                              v.goals.find((x) => x.id === g.id)!.remaining,
                            )}
                          </p>
                        ))}
                      </div>
                    ))}
                </details>
                {a.partial && !a.estimatedCards && (
                  <p role="alert">
                    Нет плановых доходов или расходов. Расчёт неполный.
                  </p>
                )}
                {a.reserveGap > 0 && (
                  <p role="alert">
                    Максимальная нехватка до резерва · {rubles(a.reserveGap)}
                  </p>
                )}
                {a.goals.map((g) => (
                  <div className="record" key={g.id}>
                    <b>{g.name}</b> · {dateLabel(g.due)}
                    <p>Учтено из накоплений · {rubles(g.existing)}</p>
                    {g.locked > 0 && (
                      <small>
                        Из них вне доступных денег · {rubles(g.locked)}
                      </small>
                    )}
                    {g.expired ? (
                      <p>Срок прошёл. Новые взносы не назначены.</p>
                    ) : (
                      <>
                        <p>Дополнительно · {rubles(g.additional)}</p>
                        <b>
                          {g.beyond
                            ? "Остаток цели после 12 месяцев"
                            : "Не хватает к сроку"}{" "}
                          · {rubles(g.remaining)}
                        </b>
                      </>
                    )}
                  </div>
                ))}
                <p>Свободно сверх резерва в конце · {rubles(a.unassigned)}</p>
                <details>
                  <summary>Когда распределять деньги</summary>
                  {a.periods.map((r) => (
                    <p key={r.date}>
                      {dateLabel(r.date)} · на цели {rubles(r.allocated)} ·
                      останется с резервом {rubles(r.free)}
                    </p>
                  ))}
                </details>
                <Hint label="Условия распределения">
                  Ручные накопления входят в доступные деньги. Сначала учитываем
                  накопленное, затем новые взносы. Сохраняем резерв с учётом
                  будущих обязательных платежей. Остаток текущего месяца
                  учитываем. Потоки следующих месяцев доступны только в
                  последний день месяца. Для резерва учитываем списания до
                  поступлений за тот же день. Это расчёт без переводов.
                </Hint>
              </>
            )
          )}
        </details>
      )}
    </article>
  );
}
