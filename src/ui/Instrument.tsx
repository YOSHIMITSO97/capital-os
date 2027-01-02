import { useFormDraft } from "../storage/drafts";
import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Search,
  ChevronRight,
  ChartNoAxesCombined,
  Coins,
  Gamepad2,
  Landmark,
} from "lucide-react";
import { RubleField, MoneyInput, readRubleInput } from "./MoneyInput";
import {
  catalog,
  categories,
  formatUnits,
  instruments,
  convertQuote,
  manualInstrument,
  proportional,
  units,
  type Instrument,
  type Group,
} from "../core/instruments";
import { project, defaults, type Journal } from "../core/journal";
import { rubles, parseMoney } from "../core/ledger";
import { today, dateLabel } from "../core/time";

export type Save = (next: Journal, done: () => void) => void;
export function Badge({ item }: { item?: Instrument }) {
  const Icon =
    item?.group === "crypto"
      ? Coins
      : item?.group === "cs2"
        ? Gamepad2
        : item?.group === "bond"
          ? Landmark
          : ChartNoAxesCombined;
  return (
    <span aria-hidden className={"assetIcon " + (item?.group ?? "")}>
      <Icon size={21} />
    </span>
  );
}

export function MarketDesk({
  journal,
  save,
  initial,
  close,
}: {
  journal: Journal;
  save: Save;
  initial: string;
  close: () => void;
}) {
  const [id, pick] = useState(initial);
  const [group, select] = useState("");
  const [query, search] = useState("");
  const draft = useFormDraft<{ id: string; mode: string; custom?: Instrument }>(
    "instrument",
  );
  const [custom, create] = useState<Instrument | undefined>(
    draft.initial?.meta.custom,
  );
  const local = journal.items.flatMap((p) =>
    p.customInstrument ? [p.customInstrument] : [],
  );
  const list = [...catalog, ...local];
  const item =
    list.find((i) => i.id === id) ?? (custom?.id === id ? custom : undefined);
  const found = list.filter(
    (i) =>
      (!group || i.group === group) &&
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((t) =>
          (
            i.symbol +
            " " +
            i.name +
            " " +
            i.external +
            " " +
            categories[i.group]
          )
            .toLowerCase()
            .includes(t),
        ),
  );
  return (
    <section className="invest desk">
      <button
        className="link"
        onClick={() => (item && !initial ? pick("") : close())}
      >
        <ArrowLeft size={17} /> {item && !initial ? "К каталогу" : "К портфелю"}
      </button>
      {item ? (
        <Card item={item} journal={journal} save={save} close={close} />
      ) : (
        <>
          <h2>Каталог активов</h2>
          <label className="assetSearch">
            <Search size={19} />
            <input
              aria-label="Найти актив"
              type="search"
              placeholder="Название, тикер или скин"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <div className="chips">
            {Object.entries({ "": "Все", ...categories }).map(([k, t]) => (
              <button
                key={k}
                aria-pressed={group === k}
                onClick={() => select(k)}
              >
                {t}
              </button>
            ))}
          </div>
          <CustomInstrument
            initial={group}
            key={group}
            open={(i) => {
              create(i);
              pick(i.id);
            }}
          />
          <article>
            <small>Локальный каталог · {found.length}</small>
            {!found.length && (
              <p>Нет совпадений. Измените запрос или выберите «Все».</p>
            )}
            {found.map((i) => (
              <button
                className="assetPick"
                key={i.id}
                onClick={() => pick(i.id)}
              >
                <Badge item={i} />
                <span>
                  <b>{i.name}</b>
                  <small>
                    {i.group === "cs2" ? "CS2" : i.symbol} ·{" "}
                    {journal.items.some((p) => p.instrument === i.id)
                      ? "В портфеле"
                      : categories[i.group]}
                  </small>
                </span>
                <ChevronRight size={17} />
              </button>
            ))}
          </article>
        </>
      )}
    </section>
  );
}
function CustomInstrument({
  initial,
  open,
}: {
  initial: string;
  open: (i: Instrument) => void;
}) {
  const [error, warn] = useState("");
  return (
    <article>
      <details>
        <summary>Свой инструмент</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            try {
              open(
                manualInstrument(
                  f.get("group") as Group,
                  String(f.get("symbol")),
                  String(f.get("name")),
                ),
              );
            } catch (err) {
              warn(err instanceof Error ? err.message : "Проверьте код");
            }
          }}
        >
          <label>
            Класс актива
            <select name="group" defaultValue={initial || "other"}>
              {Object.entries(categories).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Название инструмента
            <input name="name" required maxLength={60} />
          </label>
          <label>
            Тикер, ISIN или свой код
            <input name="symbol" required maxLength={32} />
          </label>
          <small>
            Для каждого выпуска облигаций и отдельного объекта укажите
            уникальный код.
          </small>
          {error && <p role="alert">{error}</p>}
          <button>Открыть инструмент</button>
        </form>
      </details>
    </article>
  );
}
function Card({
  item,
  journal,
  save,
  close,
}: {
  item: Instrument;
  journal: Journal;
  save: Save;
  close: () => void;
}) {
  const day = today(),
    state = useMemo(
      () => project(journal, day.slice(0, 7), day),
      [journal, day],
    );
  const pos = state.list.find((p) => p.instrument === item.id);
  const accounts = state.list.filter(
    (a) => a.kind === "account" && !a.archived,
  );
  const work = useFormDraft<{ id: string; mode: string; custom?: Instrument }>(
    "instrument",
  );
  const old = work.initial?.meta.id === item.id ? work.initial : undefined;
  const [mode, set] = useState(old?.meta.mode ?? (pos ? "value" : "opening"));
  const [qty, change] = useState(String(old?.fields.qty ?? "1"));
  const [price, quote] = useState(String(old?.fields.price ?? ""));
  const [error, warn] = useState("");
  const [currency, denominate] = useState(
    String(old?.fields.currency ?? "RUB"),
  );
  const [rate, exchange] = useState(String(old?.fields.fx ?? ""));
  const [coupon, accrue] = useState(String(old?.fields.accrued ?? ""));
  const custom = instruments.has(item.id) ? undefined : item;
  const trade = mode === "buy" || mode === "sell";
  const payout = mode === "income";
  const cash = trade || payout;
  const payoutName =
    item.group === "bond"
      ? "Купон"
      : item.group === "stock"
        ? "Дивиденды"
        : "Поступление";
  const [date, asOf] = useState(String(old?.fields.date ?? day));
  const recent = useMemo(
    () =>
      pos
        ? journal.ops
            .filter(
              (o) =>
                !o.void &&
                !o.plan &&
                o.date <= day &&
                ((o.kind === "value" && o.from === pos.key) ||
                  (["buy", "sell"].includes(o.kind) && o.to === pos.key)),
            )
            .sort((a, b) => b.date.localeCompare(a.date))
        : [],
    [pos, journal, day],
  );
  const last = recent[0]?.date || pos?.date;
  const earliest = pos ? (payout ? pos.date : last) : undefined;
  const all = units(item.id, pos?.quantity ?? "0");
  function calc() {
    if (payout) return { amount: parseMoney(price), book: 0, n: 0n };
    const n = mode === "value" ? all : units(item.id, qty);
    if (!n) throw Error("Укажите количество больше нуля");
    const quote = {
      price: parseMoney(price),
      currency,
      fx: currency === "RUB" ? "1" : rate,
      accrued: item.group === "bond" && coupon ? parseMoney(coupon) : 0,
    };
    const amount = convertQuote(n, quote.price, quote.fx, quote.accrued);
    if (!amount && mode !== "value")
      throw Error("Сумма должна быть не меньше копейки");
    const book = mode === "sell" ? proportional(pos!.balance, n, all) : 0;
    return { amount, book, n, quote };
  }
  let preview;
  try {
    preview = calc();
  } catch {
    /* show validation on submit */
  }
  const actions = pos
    ? [
        ["value", "Оценка"],
        ["buy", "Покупка"],
        ["sell", "Продажа"],
        ["income", payoutName],
      ]
    : [
        ["opening", "Уже есть"],
        ["buy", "Покупка"],
      ];
  return (
    <>
      <article>
        <div className="assetTitle">
          <Badge item={item} />
          <div>
            <small>
              {categories[item.group]} · {item.symbol}
            </small>
            <h2>{item.name}</h2>
          </div>
        </div>
        {pos && (
          <p>
            {pos.quantity} шт. · {rubles(pos.balance)} · {dateLabel(last!)}
          </p>
        )}
        <small>Ручная оценка в ₽ · {item.symbol}</small>
        {!!recent.length && (
          <details>
            <summary>История позиции</summary>
            {recent.slice(0, 30).map((o) => (
              <p key={o.id}>
                {dateLabel(o.date)} ·{" "}
                {o.kind === "value"
                  ? "Оценка"
                  : o.kind === "buy"
                    ? "Покупка"
                    : "Продажа"}{" "}
                · {o.quantity && o.quantity + " шт. · "}
                {rubles(o.amount)} · {o.investment?.source ?? "Вручную"}
                {o.investment?.quote && (
                  <small>
                    {rubles(o.investment.quote.price).replace(
                      "₽",
                      o.investment.quote.currency,
                    )}{" "}
                    × курс {o.investment.quote.fx}
                    {o.investment.quote.accrued > 0 &&
                      " · НКД " +
                        rubles(o.investment.quote.accrued).replace(
                          "₽",
                          o.investment.quote.currency,
                        )}
                  </small>
                )}
              </p>
            ))}
            {recent.length > 30 && (
              <small>Последние 30 движений. Полная история в операциях.</small>
            )}
          </details>
        )}
      </article>
      {pos?.archived ? (
        <p>Актив в архиве. Сначала верните его через «Мои активы».</p>
      ) : (
        <article>
          <div className="chips">
            {actions.map(([key, title]) => (
              <button
                key={key}
                aria-pressed={mode === key}
                onClick={() => {
                  set(key);
                  warn("");
                  quote("");
                  asOf(day);
                  accrue("");
                  denominate("RUB");
                  exchange("");
                }}
              >
                {title}
              </button>
            ))}
          </div>
          {cash && !accounts.length ? (
            <p>Для записи сделки добавьте счёт в разделе «Финансы».</p>
          ) : (
            <form
              key={mode}
              ref={old ? work.attach : undefined}
              onChange={(e) =>
                work.record(e.currentTarget, { id: item.id, mode, custom })
              }
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  const { amount, n, book, quote } = calc();
                  if (!date || date > day || (earliest && date < earliest))
                    throw Error("Проверьте дату и порядок сделок");
                  const data = new FormData(e.currentTarget);
                  const account = String(data.get("account") || "");
                  const fee = trade
                    ? readRubleInput(String(data.get("fee") || "0"))
                    : 0;
                  const tax =
                    mode === "sell" || payout
                      ? readRubleInput(String(data.get("tax") || "0"))
                      : 0;
                  const source =
                    String(data.get("source") ?? "").trim() || "Вручную";
                  const tradeId = crypto.randomUUID();
                  const name = custom
                    ? item.name + " · " + item.symbol
                    : item.name;
                  const next = structuredClone(journal);
                  const key = pos?.key ?? crypto.randomUUID();
                  if (!pos) {
                    if (
                      journal.items.some(
                        (x) =>
                          x.kind === "asset" &&
                          x.name.toLowerCase() === name.toLowerCase(),
                      )
                    )
                      throw Error(
                        "Такой актив уже есть. Проверьте раздел «Мои активы».",
                      );
                    next.items.push({
                      key,
                      kind: "asset",
                      type: "Инвестиции",
                      instrument: item.id,
                      ...(custom ? { customInstrument: custom } : {}),
                      valuation: trade ? { source } : { source, quote },
                      quantity: trade ? "0" : formatUnits(n),
                      name,
                      opening: trade ? 0 : amount,
                      date,
                      archived: false,
                      rate: 0,
                      due: "",
                      payment: 0,
                      term: 0,
                    });
                  }
                  if (payout)
                    next.ops.push({
                      ...defaults,
                      id: crypto.randomUUID(),
                      date,
                      amount,
                      category: payoutName,
                      note: item.symbol,
                      kind: "income",
                      from: account,
                      to: "",
                      investment: {
                        source,
                        role: "income",
                        assetId: key,
                        withheld: tax,
                      },
                    });
                  else if (mode !== "opening")
                    next.ops.push({
                      ...defaults,
                      id: tradeId,
                      date,
                      amount,
                      investment: { source, quote },
                      category: categories[item.group],
                      kind:
                        mode === "sell"
                          ? "sell"
                          : mode === "buy"
                            ? "buy"
                            : "value",
                      from: trade ? account : key,
                      to: trade ? key : "",
                      ...(trade ? { quantity: formatUnits(n) } : {}),
                      ...(mode === "sell" ? { bookValue: book } : {}),
                    });
                  if (fee)
                    next.ops.push({
                      ...defaults,
                      id: crypto.randomUUID(),
                      date,
                      amount: fee,
                      category: "Комиссии",
                      note: item.symbol,
                      kind: "expense",
                      from: account,
                      to: "",
                      investment: {
                        source,
                        assetId: key,
                        tradeId,
                        role: "commission",
                      },
                    });
                  if (tax && trade)
                    next.ops.push({
                      ...defaults,
                      id: crypto.randomUUID(),
                      date,
                      amount: tax,
                      category: "Налоги",
                      note: item.symbol,
                      kind: "expense",
                      from: account,
                      to: "",
                      investment: {
                        source,
                        assetId: key,
                        tradeId,
                        role: "tax",
                      },
                    });
                  project(next);
                  save(next, () => {
                    work.clearDraft();
                    close();
                  });
                } catch (e) {
                  warn(e instanceof Error ? e.message : "Проверьте данные");
                }
              }}
            >
              <label>
                {mode === "opening"
                  ? "Дата начальной оценки"
                  : mode === "value"
                    ? "Дата оценки"
                    : "Дата операции"}
                <input
                  name="date"
                  type="date"
                  required
                  min={earliest}
                  max={day}
                  value={date}
                  onChange={(e) => asOf(e.target.value)}
                />
              </label>
              {cash && (
                <label>
                  Счёт
                  <select name="account">
                    {accounts.map((a) => (
                      <option key={a.key} value={a.key}>
                        {a.name} · {rubles(a.balance)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!payout && mode !== "value" && (
                <label>
                  Количество
                  <input
                    name="qty"
                    required
                    inputMode="decimal"
                    value={qty}
                    onChange={(e) => {
                      change(e.target.value);
                      warn("");
                    }}
                  />
                </label>
              )}
              <label>
                {payout
                  ? "Зачислено после удержаний, ₽"
                  : "Цена за единицу, " + (currency === "RUB" ? "₽" : currency)}
                <RubleField
                  name="price"
                  required
                  value={price}
                  onValue={(v) => {
                    quote(v);
                    warn("");
                  }}
                />
              </label>
              {!payout && item.group === "bond" && (
                <>
                  <label>
                    НКД на облигацию, {currency}
                    <RubleField
                      name="accrued"
                      value={coupon}
                      onValue={accrue}
                    />
                  </label>
                  <small>
                    Если ввели полную цену с НКД, оставьте поле НКД пустым.
                    Иначе он прибавится к чистой цене один раз.
                  </small>
                </>
              )}
              {trade && (
                <label>
                  Комиссия, ₽<MoneyInput name="fee" />
                </label>
              )}
              {(mode === "sell" || payout) && (
                <label>
                  Удержанный налог, ₽<MoneyInput name="tax" />
                </label>
              )}
              {payout && (
                <small>
                  Налог справочно. На счёт поступит указанная чистая сумма без
                  повторного вычета.
                </small>
              )}
              {trade && (
                <small>
                  Цена до удержаний. Комиссия и налог отразятся отдельными
                  расходами на том же счёте. Отмена сделки затронет и связанные
                  расходы.
                </small>
              )}
              <details>
                <summary>Источник{!payout && " и валюта цены"}</summary>
                <label>
                  Источник
                  <input name="source" maxLength={120} placeholder="Вручную" />
                </label>
                {!payout && (
                  <>
                    <label>
                      Код валюты цены
                      <input
                        name="currency"
                        value={currency}
                        required
                        pattern="[A-Z]{3}"
                        maxLength={3}
                        onChange={(e) =>
                          denominate(e.target.value.toUpperCase())
                        }
                      />
                    </label>
                    {currency !== "RUB" && (
                      <label>
                        Рублей за 1 {currency}
                        <input
                          name="fx"
                          inputMode="decimal"
                          value={rate}
                          required
                          onChange={(e) => exchange(e.target.value)}
                        />
                      </label>
                    )}
                    <small>
                      Введите цену в выбранной валюте и курс на дату записи.
                      Баланс и комиссии учитываются в рублях. Автоматического
                      обновления нет.
                    </small>
                  </>
                )}
              </details>
              {preview && (
                <p>
                  {trade ? "Сумма сделки" : "Итого"} ·{" "}
                  <b>{rubles(preview.amount)}</b>
                </p>
              )}
              <small>
                {mode === "opening"
                  ? "Начальный остаток без списания со счёта"
                  : mode === "value"
                    ? "Обновится оценка всей позиции"
                    : "Только запись в журнале. Заявка не отправляется."}
              </small>
              {error && <p role="alert">{error}</p>}
              <button className="primary">
                {pos ? "Записать в журнал" : "Добавить в портфель"}
              </button>
            </form>
          )}
        </article>
      )}
    </>
  );
}
