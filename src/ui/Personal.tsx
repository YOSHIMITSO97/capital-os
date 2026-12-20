import { bindingFor, claim, trust, untrust } from "../storage/trusted";
import { registration, register, quick, forget } from "../storage/passkey";
import { seconds, options, type Policy } from "../storage/idle";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import {
  History,
  TrendingUp,
  Sun,
  Moon,
  LockKeyhole,
  Eye,
  EyeOff,
  ShieldCheck,
  ArrowLeft,
  RefreshCw,
  LayoutDashboard,
  Target,
  WalletCards,
  ChartCandlestick,
  Menu,
} from "lucide-react";
import {
  EnvelopeLimit,
  fileLimit,
  envelopeSize,
  maxBytes,
  Keys,
  recoveryCode,
  type Box,
} from "../storage/cipher";
import {
  commit,
  local,
  edited,
  enroll,
  legacyBooks,
  readBackup,
  download,
  type Slot,
} from "../storage/local";
import { lease, personalVault } from "../storage/vault";
import { remote, synced, synchronize, unseal } from "../storage/sync";
import { blank, migrate, project, type Journal } from "../core/journal";
import { moscow } from "../core/time";
import { Finance } from "./Finance";
import "./personal.css";
type Props = {
  online: boolean;
  hidden: boolean;
  hide: (v: boolean) => void;

  about: ReactNode;
  exit: ReactNode;
};
type Unlock = { keys: Keys; journal: Journal; slot: Slot };
const label = "Мастер-фраза";
function Secret({
  name = "password",
  title = label,
}: {
  name?: string;
  title?: string;
}) {
  return (
    <label>
      {title}
      <input
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        required
        minLength={12}
        maxLength={512}
        name={name}
      />
    </label>
  );
}
const lock = () => personalVault.lock();
const stamp = (time: number) => (time ? moscow(time) : "Ещё не было");
const themeKey = "capital-appearance";
function applyTheme(dark: boolean) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#090f23" : "#eef2f8");
}
applyTheme(localStorage.getItem(themeKey) === "dark");
function ThemeSwitch() {
  const [dark, setDark] = useState(
    document.documentElement.dataset.theme === "dark",
  );
  return (
    <button
      type="button"
      className="themeToggle"
      role="switch"
      aria-label="Тёмная тема"
      aria-checked={dark}
      onClick={() => {
        const next = !dark;
        applyTheme(next);
        setDark(next);
        try {
          localStorage.setItem(themeKey, next ? "dark" : "light");
        } catch {
          /* session only */
        }
      }}
    >
      <Sun size={16} />
      <Moon size={16} />
    </button>
  );
}

export function Personal({ online, hidden, hide, about, exit }: Props) {
  const [reg, setReg] = useState<Awaited<ReturnType<typeof registration>>>();
  const [prf, support] = useState(false);
  useEffect(() => {
    void registration()
      .then(setReg)
      .catch(() => {});
    if (typeof window.PublicKeyCredential?.getClientCapabilities === "function")
      void PublicKeyCredential.getClientCapabilities()
        .then((c) => support(!!c["extension:prf"]))
        .catch(() => {});
  }, []);
  const [guard] = useState(() => lease());
  const [db, setDB] = useState<Awaited<ReturnType<typeof local>>>();
  const [live, setLive] = useState<Unlock>();
  const [busy, working] = useState("");
  const [error, warn] = useState("");
  const [notice, say] = useState("");
  const [conflict, hold] = useState<Box>();
  const [rejected, rejectSave] = useState(false);
  const [syncError, fail] = useState(false);
  const [code, setCode] = useState("");
  const tabs = ["Главная", "Финансы", "Цели", "Рынки", "Ещё"];
  const [parent, setParent] = useState("Главная");
  const [section, go] = useState("Главная");
  const [mode, setMode] = useState("local");
  const [recovery, useCode] = useState(false);
  const mutex = useRef(false);
  const [saved, setSaved] = useState("");
  const slot = live?.slot ?? db?.current;
  const box = slot?.box;
  const [bound, setBound] = useState<Awaited<ReturnType<typeof bindingFor>>>();
  const [checked, setChecked] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const [offer, setOffer] = useState(false);
  const attempted = useRef(false);
  useEffect(() => {
    if (!box) return;
    let active = true;
    bindingFor(box)
      .then((b) => {
        if (active) {
          setBound(b);
          setChecked(true);
        }
      })
      .catch(() => { if (active) setChecked(true); });
    return () => {
      active = false;
    };
  }, [box?.master.salt, box?.vault]);
  const trusted =
    bound && bound.master === box?.master.salt && bound.vault === box.vault;
  useEffect(() => {
    if (
      !online ||
      live ||
      !slot ||
      !box ||
      !trusted ||
      !bound ||
      attempted.current ||
      personalVault.epoch() !== 0
    )
      return;
    attempted.current = true;
    void run("Вход", async () => {
      const keys = await claim(box, bound);
      if (!keys) return;
      try {
        const journal = await unseal(keys, box);
        guard();
        personalVault.attach(keys);
        if (localStorage.getItem("privacy") === null) hide(false);
        setLive({ keys, slot, journal });
      } catch (e) {
        keys.lock();
        throw e;
      }
    });
  }, [online, trusted, live]);
  const syncLabel = rejected
    ? "Изменение не сохранено"
    : busy === "Синхронизация"
      ? "Выполняется синхронизация"
      : conflict
        ? "Конфликт данных"
        : !online
          ? "Офлайн"
          : syncError
            ? "Ошибка синхронизации"
            : slot?.dirty
              ? "Есть несинхронизированные изменения"
              : "Синхронизировано";
  useEffect(() => {
    let disposed = false;
    function changed(e: StorageEvent) {
      if (e.key === "capital-local-change") lock();
    }
    window.addEventListener("storage", changed);
    local()
      .then((v) => {
        if (!disposed) setDB(v);
      })
      .catch(() =>
        warn("База недоступна. Закройте старые окна, не очищайте данные."),
      );
    return () => {
      disposed = true;
      window.removeEventListener("storage", changed);
    };
  }, []);
  async function run(name: string, fn: () => Promise<void>) {
    if (mutex.current) return;
    mutex.current = true;
    working(name);
    warn("");
    say("");
    try {
      guard();
      await fn();
    } catch (e) {
      if (
        e instanceof EnvelopeLimit ||
        (e instanceof DOMException && e.name === "QuotaExceededError")
      ) {
        if (name === "Сохранение") rejectSave(true);
        warn(
          (e instanceof EnvelopeLimit
            ? "Превышен лимит манифеста или сегментов."
            : "Недостаточно места на устройстве.") +
            " Изменение не записано. Исходные данные сохранены. Выгрузите последнюю копию. Не очищайте данные сайта.",
        );
        return;
      }
      if (
        live &&
        (e instanceof DOMException ||
          (e instanceof Error &&
            /поврежд|в другой вкладке|сегменты/i.test(e.message))) &&
        name !== "Ключ устройства" &&
        (name !== "Синхронизация" ||
          (e instanceof Error &&
            /поврежд|в другой вкладке|сегменты/i.test(e.message)))
      ) {
        lock();
        return;
      }
      if (name === "Привязка" || name === "Вход") {
        warn(
          name === "Привязка"
            ? "Не удалось привязать устройство. Проверьте пароль приложения и подключение."
            : "Войдите заново или откройте данные мастер-фразой.",
        );
        return;
      }
      if (name === "Ключ устройства") {
        warn("Не удалось использовать PRF. Используйте мастер-фразу.");
        return;
      }
      if (name === "Синхронизация") fail(true);
      warn(
        name === "Синхронизация"
          ? "Синхронизация не завершена. Проверьте сеть и вход. Локальная версия сохранена."
          : "Операция отклонена. Проверьте фразу, ключ, файл и версию журнала. При изменениях в другой вкладке заблокируйте журнал и войдите снова.",
      );
    } finally {
      mutex.current = false;
      working("");
    }
  }
  async function install(
    keys: Keys,
    next: Slot,
    journal: Journal,
    migration?: Parameters<typeof commit>[4],
  ) {
    guard();
    await commit(slot, next, db!.device, guard, migration);
    guard();
    personalVault.attach(keys);
    setLive({ keys, slot: next, journal });
    if (online) void enroll().catch(() => {});
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      fields = new FormData(form);
    const password = String(fields.get("password"));
    form.reset();
    void run(
      mode === "import"
        ? "Восстановление"
        : db?.legacy
          ? "Миграция"
          : "Разблокировка",
      async () => {
        let keys: Keys | undefined;
        try {
          if (!db) throw Error();
          if (mode === "create") {
            if (
              !online ||
              slot ||
              password !== fields.get("confirm") ||
              !code ||
              !fields.has("saved")
            )
              throw Error();
            if (!db.legacy && (await remote(guard))) {
              warn(
                "На сервере уже есть хранилище. Выберите «С сервера» и разблокируйте его.",
              );
              return;
            }
            const old = await legacyBooks();
            if (old.length !== db.legacy) throw Error();
            const journal = old.length ? migrate(old[0].book) : blank();
            keys = await Keys.create(password, code);
            const previous = old[1]
              ? await keys.save(migrate(old[1].book), 1, db.device)
              : undefined;
            if (previous) await unseal(keys, previous);
            const created = await keys.save(
              journal,
              previous ? 2 : 1,
              db.device,
            );
            const test = await Keys.unlock(created, password);
            try {
              await unseal(test, created);
            } finally {
              test.lock();
            }
            await install(
              keys,
              edited(undefined, created),
              journal,
              old.length ? { old, previous } : undefined,
            );
            void navigator.storage?.persist?.().catch(() => {});
          } else {
            let candidate: Box;
            if (mode === "import") {
              if (!online || db.legacy) throw Error();
              const file = await readBackup(
                fields.get("backup") as File,
                password,
                recovery,
              );
              keys = file.keys;
              candidate = file.box;
            } else {
              const data =
                mode === "remote" && online ? await remote(guard) : box;
              if (!data && mode === "remote" && online) {
                guard();
                warn(
                  "На сервере нет копии. Откройте прежний браузер или выберите «Из файла».",
                );
                return;
              }
              if (!data) throw Error();
              candidate = data;
              keys = await Keys.unlock(data, password, recovery);
            }
            const journal = await unseal(keys, candidate);
            guard();
            if (mode === "local") {
              personalVault.attach(keys);
              setLive({ keys, slot: slot!, journal });
            } else {
              if (
                db.legacy ||
                (slot &&
                  (candidate.vault !== box?.vault ||
                    candidate.revision <= slot.box.revision ||
                    slot.dirty))
              )
                throw Error();
              if (
                !confirm(
                  "Проверена ревизия " +
                    candidate.revision +
                    " от " +
                    moscow(candidate.date) +
                    ". " +
                    journal.ops.length +
                    " записей. " +
                    (slot
                      ? "Сохранить прежнее состояние в локальных снимках и заменить журнал?"
                      : "Открыть на этом устройстве?"),
                )
              )
                return;
              await install(
                keys,
                mode === "remote"
                  ? synced(candidate)
                  : edited(undefined, candidate),
                journal,
              );
            }
          }
          setOffer(online && !trusted);
          keys = undefined;
          window.scrollTo(0, 0);
          setCode("");
          setMode("local");
          useCode(false);
        } finally {
          keys?.lock();
        }
      },
    );
  }
  function sync() {
    if (!online || !live || conflict || rejected) return;
    void run("Синхронизация", async () => {
      const result = await synchronize(live.slot, live.keys, guard);
      guard();
      if (result.conflict) {
        hold(result.conflict);
        go("Синхронизация");
        return;
      }
      await install(live.keys, result.next, result.journal ?? live.journal);
      if (result.journal)
        say("Загружен новый снимок. Проверьте записи перед продолжением.");
      fail(false);
    });
  }
  // A single debounced attempt per local revision. No retry loop on failure.
  const change = live?.slot.box.change;
  useEffect(() => {
    if (
      rejected ||
      !change ||
      !online ||
      conflict ||
      (!live?.slot.dirty && live?.slot.synced !== db?.current?.synced)
    )
      return;
    const timer = setTimeout(sync, 1800);
    return () => clearTimeout(timer);
  }, [change, online, rejected]);
  function save(journal: Journal, done: () => void) {
    try {
      project(journal);
    } catch (e) {
      warn(e instanceof Error ? e.message : "Проверьте значения");
      return;
    }
    void run("Сохранение", async () => {
      if (!live || conflict) throw Error();
      const next = await live.keys.save(
        journal,
        live.slot.box.revision + 1,
        db!.device,
      );
      await install(live.keys, edited(live.slot, next), journal);
      rejectSave(false);
      done();
      say("Сохранено на устройстве");
    });
  }
  function password(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    e.currentTarget.reset();
    void run("Смена защиты", async () => {
      if (
        !live ||
        !box ||
        !online ||
        conflict ||
        fields.get("new") !== fields.get("confirm")
      )
        throw Error();
      const proof = await Keys.unlock(
        box,
        String(fields.get("password")),
        fields.has("rescue"),
      );
      proof.lock();
      guard();
      const phrase = String(fields.get("new"));
      let next: Box;
      if (code) {
        if (!fields.has("saved")) throw Error();
        const rotated = await Keys.create(phrase, code, box.vault);
        try {
          next = await rotated.save(live.journal, box.revision + 1, db!.device);
        } finally {
          rotated.lock();
        }
      } else next = await live.keys.changePassword(box, phrase, db!.device);
      const test = await Keys.unlock(next, phrase);
      try {
        await unseal(test, next);
      } finally {
        test.lock();
      }
      await forget();
      guard();
      await commit(slot, edited(slot, next), db!.device, guard);
      guard();
      lock();
    });
  }
  const [movementPreset, setQuick] = useState<
    "income" | "expense" | undefined
  >();
  useEffect(() => {
    if (movementPreset) setQuick(undefined);
  }, [movementPreset]);
  function navigate(page: string, movement?: "income" | "expense") {
    setParent(
      tabs.includes(page)
        ? "Главная"
        : tabs.includes(section)
          ? section
          : parent,
    );
    setQuick(movement);
    setCode("");
    warn("");
    say("");
    go(page);
    window.scrollTo(0, 0);
  }
  const recoveryPanel = code && (
    <div className="recovery">
      <p>
        Сохраните ключ отдельно от файла. Утрата и фразы, и ключа означает
        окончательную потерю доступа.
      </p>
      <code>{code}</code>
      <label>
        <input type="checkbox" required name="saved" /> Я сохранил ключ
        восстановления
      </label>
    </div>
  );
  const controls = (
    <>
      <button
        aria-label={hidden ? "Показать суммы" : "Скрыть суммы"}
        onClick={() => hide(!hidden)}
      >
        {hidden ? <EyeOff /> : <Eye />}
      </button>
      <button aria-label="Заблокировать" onClick={lock}>
        <LockKeyhole />
      </button>
    </>
  );
  const title = (
    <header className="row">
      {live && section !== "Главная" && (
        <button
          aria-label={"Назад · " + parent}
          onClick={() => navigate(parent)}
        >
          <ArrowLeft />
        </button>
      )}
      <div>
        <h1>
          CAPITAL OS<span>.</span>
        </h1>
        <small>{live ? section : "Главная"}</small>
      </div>
      <div className="tools">
        <ThemeSwitch />
        {live && controls}
      </div>
    </header>
  );
  const status = (
    <div aria-live="polite">
      {busy && <p>{busy}…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p className="ok">{notice}</p>}
    </div>
  );
  const passwordFirst = trusted && online && !alternate;
  const accessPanel = useRef<HTMLElement>(null);
  if (!live)
    return (
      <div className="pf narrow welcome">
        {title}
        <div className="plot privateHome">
          <small>Чистый капитал</small>
          <div className="mask" aria-label="Сумма скрыта">
            •••••• ₽
          </div>
          <div>
            <LockKeyhole size={15} /> Суммы и график скрыты
          </div>
        </div>
        {db && (
          <div className="shortcuts" aria-label="После разблокировки">
            {(
              [
                ["Счета", WalletCards],
                ["Операции", History],
                ["Цели", Target],
                ["Прогноз", TrendingUp],
              ] as const
            ).map(([name, Icon]) => (
              <button
                key={name}
                disabled={!!busy}
                aria-pressed={section === name}
                onClick={() => {
                  const target = section === name ? "Главная" : name;
                  setParent("Главная");
                  go(target);
                  accessPanel.current?.scrollIntoView({ block: "nearest" });
                }}
              >
                <Icon />
                {name}
              </button>
            ))}
          </div>
        )}
        {status}
        {db && (
          <article ref={accessPanel}>
            {slot && online && !checked ? <p>Проверяем устройство…</p> :
              passwordFirst ? (
                <fieldset disabled={!!busy}>
                  <h2>Вход на этом устройстве</h2>
                  <button type="button" className="primary"
                    onClick={() => location.assign("/auth/login")}>
                    Войти по паролю приложения
                  </button>
                  <button type="button" onClick={() => setAlternate(true)}>
                    Другие способы входа
                  </button>
                </fieldset>
              ) : (
              <>
            {section !== "Главная" && (
              <p aria-live="polite">
                После разблокировки откроется раздел «{section}».
              </p>
            )}
            <ShieldCheck size={24} />
            <h2>
              {slot
                ? "Хранилище заблокировано"
                : db.legacy
                  ? "Перенос журнала"
                  : "Настройка защиты"}
            </h2>
            <p>
              {slot
                ? online && !trusted ? "Откройте журнал мастер-фразой. Затем на главной можно включить вход одним паролем для этого браузера." : "Откройте свои счета, цели и прогноз."
                : db.legacy
                  ? "Перенесите предыдущие записи."
                  : "В этом браузере нет локальной копии. Уже пользовались CAPITAL OS? Выберите «С сервера» или загрузите копию из файла."}
            </p>
            {db.legacy > 0 && (
              <p>
                Найдены открытые записи старой версии. Закройте другие окна и
                сохраните независимую копию перед переносом. Перенос заменит
                открытые записи зашифрованными.
              </p>
            )}
            {online && db.prior.length > 0 && (
              <details>
                <summary>Аварийные снимки</summary>
                <p>
                  Откройте на чистом устройстве с фразой или ключом на момент
                  снимка.
                </p>
                {db.prior.map((p) => (
                  <button
                    key={p.change}
                    className="link"
                    onClick={() => download(JSON.stringify({ snapshot: p }), p)}
                  >
                    № {p.revision} · {moscow(p.date)} ↓
                  </button>
                ))}
              </details>
            )}
            <fieldset disabled={!!busy}>
              {trusted && online && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => setAlternate(false)}
                >
                  Войти по паролю приложения
                </button>
              )}
              <div className="chips accessOptions">
                {[
                  ...(slot
                    ? [["local", "Открыть"]]
                    : online && !db.legacy
                      ? [["remote", "С сервера"]]
                      : []),
                  ...(online && !db.legacy ? [["import", "Из файла"]] : []),
                  ...(online && !slot
                    ? [["create", db.legacy ? "Перенести" : "Создать"]]
                    : []),
                ].map(([key, title]) => (
                  <button
                    key={key}
                    aria-pressed={mode === key}
                    onClick={() => {
                      setMode(key);
                      setCode(key === "create" ? recoveryCode() : "");
                      useCode(false);
                      warn("");
                    }}
                  >
                    {title}
                  </button>
                ))}
              </div>
              {!online && !slot && (
                <p>Для первичной настройки подключитесь к серверу.</p>
              )}
              {mode === "local" &&
                box &&
                reg &&
                reg.master === box.master.salt && (
                  <button
                    className="primary"
                    onClick={() =>
                      void run("Ключ устройства", async () => {
                        const keys = await quick(box, reg, guard);
                        try {
                          const journal = await unseal(keys, box);
                          guard();
                          personalVault.attach(keys);
                          setLive({ keys, slot: slot!, journal });
                        } catch (e) {
                          keys.lock();
                          throw e;
                        }
                      })
                    }
                  >
                    Открыть ключом устройства
                  </button>
                )}
              {(mode !== "local" || !!slot) && (
                <form
                  method="post"
                  key={mode}
                  onSubmit={submit}
                  autoComplete="off"
                >
                  {mode === "create" && (
                    <p>
                      Придумайте отдельную мастер-фразу от 12 символов. Пока
                      используйте только тестовые данные.
                    </p>
                  )}
                  {mode === "remote" && (
                    <p>
                      Введите прежнюю мастер-фразу. Перед открытием вы увидите
                      дату копии и число записей.
                    </p>
                  )}
                  {mode === "import" && (
                    <label>
                      Файл .capital
                      <input required type="file" name="backup" />
                    </label>
                  )}
                  {mode !== "create" && (
                    <label>
                      <input
                        type="checkbox"
                        checked={recovery}
                        onChange={(e) => useCode(e.target.checked)}
                      />{" "}
                      Использовать ключ восстановления
                    </label>
                  )}
                  <Secret title={recovery ? "Ключ восстановления" : label} />
                  {mode === "create" && (
                    <>
                      <Secret name="confirm" title="Повторите фразу" />
                      {recoveryPanel}
                    </>
                  )}
                  <button className="primary">
                    {mode === "create"
                      ? "Создать хранилище"
                      : mode === "import"
                        ? "Проверить копию"
                        : "Разблокировать"}
                  </button>
                </form>
              )}
            </fieldset>
              </>
            )}
          </article>
        )}
        {exit}
        <details open={!online}>
          <summary>Сведения о версии</summary>
          {about}
        </details>
      </div>
    );
  const { keys, journal } = live;
  const backupPage = (
    <article>
      <h2>Резервные копии</h2>
      <p>Последняя проверенная внешняя копия · {stamp(slot!.backup)}</p>
      <p>
        Скачайте файл в независимое место. Затем выберите сохранённый файл для
        проверки. Синхронизация не заменяет копию.
      </p>
      <button
        className="primary"
        onClick={() =>
          void run("Экспорт", async () => {
            const text = await keys.backup(box!);
            guard();
            download(text, box!);
          })
        }
      >
        Скачать копию
      </button>
      <label>
        Проверить сохранённый файл
        <input
          type="file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            void run("Проверка", async () => {
              if (file.size > fileLimit) throw Error();
              const data = JSON.parse(await file.text());
              await keys.checkBackup(data);
              if (data.box.tag !== box!.tag) throw Error();
              const next = {
                ...slot!,
                backup: Date.parse(data.date),
                stamp: crypto.randomUUID(),
              };
              await install(keys, next, journal);
              setSaved(box!.change);
              say("Целостность копии подтверждена");
            });
          }}
        />
      </label>
      <h2>Локальные снимки</h2>
      <p>
        До пяти предыдущих поколений на этом устройстве. Для восстановления
        откройте файл на чистом устройстве.
      </p>
      <button
        className="link"
        onClick={() =>
          void run("Чтение", async () => {
            const state = await local();
            guard();
            setDB(state);
          })
        }
      >
        Обновить список
      </button>
      {db?.prior.map((p) => (
        <button
          className="row link"
          key={p.change}
          onClick={() =>
            void run("Экспорт", async () => {
              const text = JSON.stringify({ snapshot: p });
              guard();
              download(text, p);
            })
          }
        >
          № {p.revision} · {moscow(p.date)} ↓
        </button>
      ))}
    </article>
  );
  const statusPage = (
    <article>
      <h2>{syncLabel}</h2>
      <p>
        Ревизия {box!.revision} · Изменений к отправке {slot!.dirty}
      </p>
      <small>Последняя успешная синхронизация · {stamp(slot!.synced)}</small>
      {conflict ? (
        <>
          <p>
            На сервере другая версия № {conflict.revision}. Запись остановлена.
            Скачайте и проверьте местную копию. Сравните журналы на двух
            устройствах и перенесите изменения вручную. Автоматического
            объединения нет.
          </p>
          <button className="link" onClick={() => navigate("Копии")}>
            К резервным копиям
          </button>
          <form
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              e.currentTarget.reset();
              void run("Разрешение конфликта", async () => {
                if (!online || saved !== box!.change) throw Error();
                const key = await Keys.unlock(
                  conflict,
                  String(f.get("password")),
                  f.has("rescue"),
                );
                let adopted = false;
                try {
                  const restored = await unseal(key, conflict);
                  const head = await remote(guard);
                  if (!head) throw Error();
                  await key.verify(head);
                  guard();
                  if (
                    head?.tag !== conflict.tag ||
                    !confirm(
                      "Внимание! Серверная версия может быть старше или из другого хранилища. Заменить местный журнал серверным? Для переноса изменений используйте проверенный файл.",
                    )
                  )
                    return;
                  await install(key, synced(conflict), restored);
                  adopted = true;
                  hold(undefined);
                  fail(false);
                } finally {
                  if (!adopted) key.lock();
                }
              });
            }}
          >
            <Secret title="Фраза серверной версии или ключ" />
            <label>
              <input type="checkbox" name="rescue" /> Ключ восстановления
            </label>
            <button className="primary" disabled={saved !== box!.change}>
              Принять серверную версию
            </button>
          </form>
        </>
      ) : (
        <button
          className="primary"
          disabled={!online || rejected}
          onClick={sync}
        >
          Синхронизировать
        </button>
      )}
    </article>
  );

  const trustPanel = (
            <details>
              <summary>Вход одним паролем</summary>
              <p>
                Только для личного устройства. После входа с паролем приложения
                этот браузер сможет открыть данные без второго секрета.
                Сохраните мастер-фразу для восстановления, смены пароля и работы
                офлайн.
              </p>
              <form
                method="post"
                onSubmit={(e) => {
                  e.preventDefault();
                  const password = String(
                    new FormData(e.currentTarget).get("password"),
                  );
                  e.currentTarget.reset();
                  void run("Привязка", async () => {
                    setBound(
                      await trust(live.slot.box, live.keys, password, guard),
                    );
                    setOffer(false);
                    say("Вход одним паролем включён для этого браузера.");
                  });
                }}
              >
                <label>
                  Пароль приложения
                  <input
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <button disabled={!!busy}>Доверять этому устройству</button>
              </form>
            </details>
  );
  const security = (
    <>
      <article>
        <h2>Безопасность</h2>
        {trusted ? (
          <button
            disabled={!!busy}
            onClick={() =>
              void run("Отключение", async () => {
                await untrust();
                setBound(undefined);
              })
            }
          >
            Отключить вход одним паролем
          </button>
        ) : (
          online && (
            trustPanel
          )
        )}
        {(Object.keys(options) as Policy[]).map((kind) => (
          <label key={kind}>
            {kind === "idle" ? "Бездействие" : "После сворачивания"}
            <select
              defaultValue={seconds(kind)}
              onChange={(e) => {
                localStorage.setItem("capital-seconds-" + kind, e.target.value);
                window.dispatchEvent(new Event("idle-change"));
              }}
            >
              {options[kind].map((n) => (
                <option key={n} value={n}>
                  {!n ? "Немедленно" : n < 60 ? n + " с" : n / 60 + " мин"}
                </option>
              ))}
            </select>
          </label>
        ))}
        <p>
          Сработает первый срок. Время в фоне входит в бездействие. Перед
          сворачиванием скройте суммы. iOS может сохранить предыдущий кадр.
        </p>
        <p>
          Старые ключи открывают старые копии. После смены защиты войдите
          заново, синхронизируйте и сделайте новую копию.
        </p>
        {reg ? (
          <button
            onClick={() =>
              void run("Отключение", async () => {
                await forget();
                lock();
              })
            }
          >
            Отключить ключ устройства
          </button>
        ) : prf ? (
          <form
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              const phrase = String(
                new FormData(e.currentTarget).get("password"),
              );
              e.currentTarget.reset();
              void run("Ключ устройства", async () => {
                await register(box!, phrase, guard);
                guard();
                setReg(await registration());
              });
            }}
          >
            <h3>Быстрое открытие</h3>
            <p>
              Потребуется проверка устройства. Подходит только ключ с PRF.
              Системный диалог может запросить PIN вместо биометрии.
            </p>
            <Secret title="Мастер-фраза для регистрации" />
            <button className="primary">Подключить ключ устройства</button>
          </form>
        ) : (
          <p>Для быстрого открытия нужен браузер с поддержкой WebAuthn PRF.</p>
        )}
        <form method="post" onSubmit={password}>
          <Secret title="Текущая фраза или ключ" />
          <label>
            <input name="rescue" type="checkbox" /> Ключ восстановления
          </label>
          <Secret name="new" title="Новая фраза" />
          <Secret name="confirm" title="Повторите фразу" />
          <button
            type="button"
            className="link"
            onClick={() => setCode(code ? "" : recoveryCode())}
          >
            {code
              ? "Отменить ротацию"
              : "Сменить также DEK и ключ восстановления"}
          </button>
          {recoveryPanel}
          <button className="primary" disabled={!online || !!conflict}>
            Изменить защиту и заблокировать
          </button>
        </form>
      </article>
      {about}
    </>
  );
  return (
    <div className="pf">
      {title}
      <button className="sync-chip" onClick={() => navigate("Синхронизация")}>
        <RefreshCw size={14} /> {syncLabel}
        {slot!.dirty > 0 && " · ожидает " + slot!.dirty}
      </button>
      {(!slot!.backup || Date.now() - slot!.backup >= 86400000) && (
        <button className="reminder" onClick={() => navigate("Копии")}>
          Сделать копию →
        </button>
      )}
      {(rejected || envelopeSize(box!) >= maxBytes * 0.9) && (
        <article>
          {rejected
            ? "Последнее изменение не записано."
            : "Журнал близок к лимиту."}{" "}
          Сохраните копию перед дальнейшими изменениями.
          <button className="link" onClick={() => navigate("Копии")}>
            Перейти к копиям
          </button>
        </article>
      )}
      {status}
      {offer && !trusted && online && section === "Главная" && (
        <article>
          <h2>В следующий раз — только пароль</h2>
          <p>Включите вход для этого браузера на личном устройстве.</p>
          {trustPanel}
          <button type="button" onClick={() => setOffer(false)}>Позже</button>
        </article>
      )}
      <fieldset disabled={!!busy}>
        {section === "Безопасность" ? (
          security
        ) : section === "Копии" ? (
          backupPage
        ) : section === "Синхронизация" ? (
          statusPage
        ) : (
          <Finance
            key={section + box!.change}
            {...{
              journal,
              section,
              navigate,
              hidden,
              save,
              quick: movementPreset,
            }}
          />
        )}
      </fieldset>
      {section === "Ещё" && (
        <>
          {exit}
          {about}
        </>
      )}
      <nav>
        {tabs.map((p, i) => {
          const Icon = [
            LayoutDashboard,
            WalletCards,
            Target,
            ChartCandlestick,
            Menu,
          ][i];
          return (
            <button
              key={p}
              aria-current={
                p === (tabs.includes(section) ? section : parent)
                  ? "page"
                  : undefined
              }
              onClick={() => navigate(p)}
            >
              <Icon size={20} />
              {p}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
