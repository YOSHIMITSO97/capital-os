import { useEffect, useState, type FormEvent } from "react";
import {
  kinds,
  movements,
  today,
  parseMoney,
  decimal,
  rubles,
  summarize,
  type Item,
  type Entry,
  type Kind,
  type Movement,
  type Book,
} from "../core/ledger";
import { commit, loadBook, type Snapshot } from "../storage/ledger";
import { encrypt, decrypt } from "../storage/backup";

const panels = ["Баланс", "Операции", "История", "Копия"];
export function Personal({
  home,
  hidden,
  open,
}: {
  home: boolean;
  hidden: boolean;
  open: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, warn] = useState("");
  useEffect(() => {
    loadBook()
      .then(setSnapshot)
      .catch(() =>
        warn("Не удалось открыть журнал. Не очищайте данные сайта."),
      );
  }, []);
  if (!snapshot) return <p role="status">{error || "Открываем журнал…"}</p>;
  return (
    <Ledger
      key={home ? "home" : "finance"}
      {...{ snapshot, setSnapshot, home, hidden, open }}
    />
  );
}
function Ledger({
  snapshot,
  setSnapshot,
  home,
  hidden,
  open,
}: {
  snapshot: Snapshot;
  setSnapshot: (s: Snapshot) => void;
  home: boolean;
  hidden: boolean;
  open: () => void;
}) {
  const [panel, setPanel] = useState(0);
  const [edit, setEdit] = useState<Item>();
  const [kind, setKind] = useState<Kind>("account");
  const [type, setType] = useState<Movement>("income");
  const [month, selectMonth] = useState(today().slice(0, 7));
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const [notice, notify] = useState("");
  const { book, revision } = snapshot;
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => notify(""), 2500);
    return () => clearTimeout(id);
  }, [notice, revision]);
  const totals = summarize(book, month);
  const list = [...totals.items.values()];
  const accounts = list.filter((i) => i.kind === "account");
  const [selected, setSelected] = useState("");
  const source =
    accounts.find((a) => a.key === selected)?.key ?? accounts[0]?.key;
  const debts = list.filter((i) => i.kind === "debt");
  const money = (n: number) => (hidden ? "•••••" : rubles(n));
  const name = (key: string) => totals.items.get(key)!.name;
  function change(index: number) {
    setEdit(undefined);
    setPanel(index);
    warn("");
    notify("");
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    lock(true);
    warn("");
    notify("");
    try {
      await action();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Не удалось сохранить данные");
    } finally {
      lock(false);
    }
  }
  async function save(next: Book, restore = false) {
    setSnapshot(await commit(revision, next, restore));
    setEdit(undefined);
    notify(restore ? "Копия восстановлена" : "Сохранено");
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const value = (field: string) => String(data.get(field) ?? "");
    void run(async () => {
      const id = crypto.randomUUID();
      const entry: Entry =
        panel === 0
          ? {
              id,
              key: edit?.key ?? id,
              kind,
              name: value("name").trim(),
              opening: parseMoney(value("opening")),
              date: today(),
            }
          : {
              id,
              kind: type,
              from: value("from"),
              to: value("to"),
              date: value("date"),
              amount: parseMoney(value("amount")),
              interest: type === "payment" ? parseMoney(value("interest")) : 0,
            };
      if (entry.date > today()) throw Error("Будущие операции недоступны");
      await save({ ...book, entries: [...book.entries, entry] });
      if (panel === 1) selectMonth(entry.date.slice(0, 7));
    });
  }
  function backup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password"));
    const file = data.get("file");
    void run(async () => {
      if (file instanceof File) {
        const restored = await decrypt(file, password);
        if (
          !confirm(
            "Заменить личный журнал? Записей в копии: " +
              restored.entries.length +
              ". Сначала сохраните актуальную копию.",
          )
        )
          return;
        await save(restored, true);
      } else {
        if (password !== data.get("repeat")) throw Error("Пароли не совпадают");
        const current = await loadBook();
        if (current.revision !== revision)
          throw Error(
            "Данные изменились. Перезагрузите страницу перед экспортом.",
          );
        const url = URL.createObjectURL(await encrypt(current.book, password));
        const a = document.createElement("a");
        a.href = url;
        a.download = "capital-" + today() + ".capital";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        notify("Копия подготовлена. Проверьте загрузки.");
      }
      form.reset();
    });
  }
  const options = (values: Item[]) =>
    values.map((i) => (
      <option key={i.key} value={i.key}>
        {i.name}
      </option>
    ));
  const amount = (label: string, field: string, initial = "") => (
    <label>
      {label}, ₽
      <input
        name={field}
        required
        inputMode="decimal"
        maxLength={17}
        placeholder="0,00"
        defaultValue={initial}
      />
    </label>
  );
  return (
    <div className="personal">
      <small>Личный режим · Только тестовые данные</small>
      <article className="hero">
        <small>Чистый капитал</small>
        <strong>{money(totals.wealth)}</strong>
        <div className="pair">
          <div>
            <small>Активы</small>
            <b>{money(totals.assets)}</b>
          </div>
          <div>
            <small>Обязательства</small>
            <b>{money(totals.debt)}</b>
          </div>
        </div>
      </article>
      <article>
        <div className="row">
          <em>Поток за месяц</em>
          <input
            aria-label="Месяц"
            type="month"
            value={month}
            onChange={(e) => {
              if (e.target.value) selectMonth(e.target.value);
            }}
          />
        </div>
        <b className={totals.flow < 0 ? "negative" : "positive"}>
          {money(totals.flow)}
        </b>
        <div className="row">
          <small>Доходы</small>
          {money(totals.income)}
        </div>
        <div className="row">
          <small>Расходы с процентами</small>
          {money(totals.expenses)}
        </div>
        <div className="row">
          <small>Погашение долга</small>
          {money(totals.principal)}
        </div>
      </article>
      {home ? (
        <button className="primary" onClick={open}>
          Управлять финансами
        </button>
      ) : (
        <>
          <div className="segments">
            {panels.map((label, i) => (
              <button
                key={i}
                disabled={busy}
                aria-pressed={i === panel}
                onClick={() => change(i)}
              >
                {label}
              </button>
            ))}
          </div>
          {hidden && panel !== 2 ? (
            <article>Чтобы редактировать данные, покажите суммы.</article>
          ) : (
            <>
              {panel === 0 && (
                <>
                  <article key={edit?.key ?? "new"}>
                    <h2>{edit ? "Редактирование" : "Добавить в баланс"}</h2>
                    <form key={revision} onSubmit={submit}>
                      <label>
                        Тип
                        <select
                          value={kind}
                          disabled={!!edit}
                          onChange={(e) => setKind(e.target.value as Kind)}
                        >
                          {Object.entries(kinds).map(([v, t]) => (
                            <option key={v} value={v}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Название
                        <input
                          name="name"
                          required
                          maxLength={60}
                          defaultValue={edit?.name}
                          placeholder={
                            kind === "account"
                              ? "Например, карта"
                              : kind === "debt"
                                ? "Например, кредит"
                                : "Например, автомобиль"
                          }
                        />
                      </label>
                      {amount(
                        kind === "asset" ? "Стоимость" : "Начальный остаток",
                        "opening",
                        edit ? decimal(edit.opening) : "",
                      )}
                      {edit && (
                        <small>
                          Остаток пересчитается с учётом всех операций.
                        </small>
                      )}
                      <button className="primary" disabled={busy}>
                        {edit ? "Сохранить" : "Добавить"}
                      </button>
                      {edit && (
                        <button
                          type="button"
                          onClick={() => setEdit(undefined)}
                        >
                          Отмена
                        </button>
                      )}
                    </form>
                  </article>
                  {!list.length && (
                    <p>Здесь пока пусто. Добавьте счёт для первой операции.</p>
                  )}
                  {list.map((i) => (
                    <article key={i.key}>
                      <div className="row">
                        <small>{kinds[i.kind]}</small>
                        <button
                          className="accent"
                          disabled={busy}
                          onClick={() => {
                            setKind(i.kind);
                            setEdit(i);
                            warn("");
                            notify("");
                            document
                              .querySelector(".segments")
                              ?.scrollIntoView();
                          }}
                        >
                          Изменить
                        </button>
                      </div>
                      <div className="row">
                        <em>{i.name}</em>
                        <b>{money(i.balance)}</b>
                      </div>
                    </article>
                  ))}
                </>
              )}
              {panel === 1 && (
                <article>
                  <h2>Новая операция</h2>
                  {!accounts.length ? (
                    <button className="accent" onClick={() => change(0)}>
                      Сначала добавьте счёт
                    </button>
                  ) : (
                    <form onSubmit={submit} key={type + revision}>
                      <label>
                        Операция
                        <select
                          value={type}
                          onChange={(e) => setType(e.target.value as Movement)}
                        >
                          {Object.entries(movements).map(([v, t]) => (
                            <option key={v} value={v}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Дата
                        <input
                          type="date"
                          required
                          name="date"
                          defaultValue={today()}
                          max={today()}
                        />
                      </label>
                      <label>
                        Счёт
                        <select
                          name="from"
                          required
                          value={source}
                          onChange={(e) => setSelected(e.target.value)}
                        >
                          {options(accounts)}
                        </select>
                      </label>
                      {type === "transfer" && (
                        <label>
                          Куда
                          <select key={source} name="to" required>
                            <option value="">
                              {accounts.length < 2
                                ? "Добавьте второй счёт"
                                : "Выберите другой счёт"}
                            </option>
                            {options(accounts.filter((a) => a.key !== source))}
                          </select>
                        </label>
                      )}
                      {type === "payment" && (
                        <label>
                          Обязательство
                          <select name="to" required>
                            <option value="">
                              {debts.length
                                ? "Выберите долг"
                                : "Добавьте обязательство"}
                            </option>
                            {options(debts)}
                          </select>
                        </label>
                      )}
                      {amount(
                        type === "payment" ? "Тело кредита" : "Сумма",
                        "amount",
                      )}
                      {type === "payment" &&
                        amount("Проценты", "interest", "0")}
                      <button disabled={busy} className="primary">
                        Записать
                      </button>
                    </form>
                  )}
                </article>
              )}
              {panel === 2 && (
                <>
                  <h2>История · все даты</h2>
                  {!book.entries.length && <p>Записей пока нет</p>}
                  {book.entries
                    .slice()
                    .reverse()
                    .sort((a, b) => b.date.localeCompare(a.date))
                    .map((e) => (
                      <article key={e.id}>
                        <small>{e.date.split("-").reverse().join(".")}</small>
                        {"key" in e ? (
                          <>
                            <h3>
                              {e.key === e.id ? "Добавлено" : "Изменено"} ·{" "}
                              {kinds[e.kind]}
                            </h3>
                            <div className="row">
                              {e.name}
                              <em>{money(e.opening)}</em>
                            </div>
                          </>
                        ) : (
                          <>
                            <h3>
                              {movements[e.kind]} ·{" "}
                              {money(e.amount + e.interest)}
                            </h3>
                            <div>
                              {name(e.from)}
                              {e.to && " → " + name(e.to)}
                            </div>
                            {e.kind === "payment" && (
                              <small>
                                Тело {money(e.amount)} · Проценты{" "}
                                {money(e.interest)}
                              </small>
                            )}
                          </>
                        )}
                      </article>
                    ))}
                </>
              )}
              {panel === 3 && (
                <>
                  <article>
                    <h2>Резервная копия</h2>
                    <p>
                      Файл защищён паролем. Без него восстановить журнал нельзя.
                      На устройстве данные хранятся без шифрования.
                    </p>
                    <form onSubmit={backup}>
                      <label>
                        Новый пароль
                        <input
                          type="password"
                          autoComplete="new-password"
                          name="password"
                          minLength={12}
                          required
                          placeholder="Минимум 12 символов"
                        />
                      </label>
                      <label>
                        Повторите пароль
                        <input
                          type="password"
                          autoComplete="new-password"
                          name="repeat"
                          required
                        />
                      </label>
                      <button disabled={busy} className="primary">
                        Скачать копию
                      </button>
                    </form>
                  </article>
                  <article>
                    <h2>Восстановление</h2>
                    <small>
                      Замена всех записей личного режима. Сохраните текущую
                      копию перед заменой.
                    </small>
                    <form onSubmit={backup}>
                      <label>
                        Файл копии
                        <input name="file" type="file" required />
                      </label>
                      <label>
                        Пароль копии
                        <input
                          name="password"
                          type="password"
                          autoComplete="off"
                          required
                          minLength={12}
                        />
                      </label>
                      <button disabled={busy} className="primary">
                        Восстановить
                      </button>
                    </form>
                  </article>
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </div>
  );
}
