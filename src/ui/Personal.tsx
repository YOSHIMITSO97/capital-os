import {createViews,ViewContext} from "./viewProjection";
import {afterGesture} from "./gesture";
import { snapshotFile } from "../storage/fileFormat";
import {DraftProvider} from "../storage/drafts";
import { Signature,tabIds,tabLabels,navIcons } from "../signature/Signature";
import { MobileAcceptance } from "../signature/MobileAcceptance";
import { Feedback } from "../signature/Feedback";
import { Example } from "./Example";
import { connect, accountProof, registerAccount } from "../storage/trusted";
import { forget } from "../storage/passkey";
import { seconds, options, type Policy } from "../storage/idle";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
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
import { blank, migrate, project, validateEdit, type Journal } from "../core/journal";
import { moscow } from "../core/time";
import { Finance } from "./Finance";
import "./personal.css";
import "./Alpha.css";
type Props = {
  online: boolean;
  paired: boolean;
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

export function Personal({ paired, online, hidden, hide, about, exit }: Props) {
  const [guard] = useState(() => lease());
  const [db, setDB] = useState<Awaited<ReturnType<typeof local>>>();
  const [live, setLive] = useState<Unlock>();
  const views=useMemo(()=>createViews(live?.journal),[live?.journal]);
  const [busy, working] = useState("");
  const [error, warn] = useState("");
  const [notice, say] = useState("");
  const [conflict, hold] = useState<Box>();
  const [rejected, rejectSave] = useState(false);
  const [syncError, fail] = useState(false);
  const [code, setCode] = useState("");
  const tabs = ["Главная", "Финансы", "Цели", "Рынки", "Ещё"];
  const [parent, setParent] = useState("Главная");
  const [timers, setTimers] = useState(() => ({idle: seconds("idle"), background: seconds("background")}));
  function applyTimers(next: typeof timers) {
    for (const kind of Object.keys(options) as Policy[])
      localStorage.setItem("capital-seconds-" + kind, String(next[kind]));
    setTimers(next);
    window.dispatchEvent(new Event("idle-change"));
  }
  const [section, go] = useState("Главная");
  const [mode, setMode] = useState("local");
  const [recovery, useCode] = useState(false);
  const mutex = useRef(false);
  const [saved, setSaved] = useState("");
  const slot = live?.slot ?? db?.current;
  const box = slot?.box;
  const nearLimit = useMemo(()=>box && envelopeSize(box)>=maxBytes*0.9,[box]);
  const [blocked, setBlocked] = useState(false);
  useEffect(()=>{
    if(busy!=="Синхронизация") return;
    const hint=(e:PointerEvent)=>{
      if(e.target instanceof Element && e.target.closest("fieldset:disabled, button:disabled"))
        setBlocked(true);
    };
    window.addEventListener("pointerdown",hint,true);
    return ()=>window.removeEventListener("pointerdown",hint,true);
  },[busy]);
  useEffect(()=>{
    if (!blocked) return;
    const clear=()=>setBlocked(false);
    const timer=setTimeout(clear,4500);
    window.addEventListener("pointerdown",clear,true);
    return ()=>{clearTimeout(timer);window.removeEventListener("pointerdown",clear,true)};
  },[blocked]);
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
      if (name === "Разблокировка" && !restore && slot) {
        warn("Не удалось войти. Проверьте пароль или воспользуйтесь восстановлением доступа.");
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
  const pendingAccount = useRef<ReturnType<typeof accountProof> | null>(null);
  const [keyNotice, setKeyNotice] = useState("");
  const [recovered, setRecovered] = useState(false);
  const [entering, setEntering] = useState(false);
  useEffect(() => {
    if (!online || !db || live) return;
    if (db.legacy) {
      delete document.body.dataset.accountOpening;
      setEntering(false);
      return;
    }
    function open(event: Event) {
      const {password: phrase, recovery: rescue} = (event as CustomEvent).detail ?? {};
      if (typeof phrase !== "string" || document.hidden || mutex.current) return;
      setEntering(true);
      enter(new FormData(), phrase, slot ? "local" : "remote", true, rescue === true);
    }
    document.addEventListener("capital-open", open, { once: true });
    document.dispatchEvent(new Event("capital-ready"));
    document.removeEventListener("capital-open", open);
  }, [db, online, live]);
  useEffect(() => {
    const pending = pendingAccount.current;
    if (!online || !live || !pending || live.slot.dirty || !live.slot.synced) return;
    const salt = live.slot.box.master.salt;
    pendingAccount.current = null;
    void pending.then(value => {
      if (value.marker === salt) return registerAccount(value, guard).then(() => {
        guard();
        say("Единый вход подключён. Для входа используйте мастер-фразу журнала.");
      });
    }).catch(() => warn("Не удалось подключить вход на новых устройствах. Повторите вход здесь при наличии сети."));
  }, [live, online]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      fields = new FormData(form);
    if (fields.has("username") && String(fields.get("username")).trim().toLowerCase() !== "owner") {
      warn("Проверьте логин и пароль.");
      return;
    }
    const password = String(fields.get("password"));
    form.reset();
    enter(fields, password, mode, false);
  }
  function enter(fields: FormData, password: string, mode: string, first: boolean, byKey = recovery) {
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
            if (!old.length && location.hostname === "capital-os-personal-beta.danyatalipov97.workers.dev") journal.signature = { enabled: true };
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
            pendingAccount.current = accountProof(password, created.master.salt);
            await install(
              keys,
              edited(undefined, created),
              journal,
              old.length ? { old, previous } : undefined,
            );
            void navigator.storage?.persist?.().catch(() => {});
          } else {
            let candidate: Box;
            let imported: Journal | undefined;
            if (mode === "import") {
              if (!online || db.legacy) throw Error();
              const file = await readBackup(
                fields.get("backup") as File,
                password,
                byKey,
              );
              keys = file.keys;
              candidate = file.box;
              imported = file.journal;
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
              keys = await Keys.unlock(data, password, byKey);
            }
            const journal = imported ?? await unseal(keys, candidate);
            guard();
            if (!first && !byKey && (paired || online) && mode !== "import")
              pendingAccount.current = accountProof(password, candidate.master.salt);
            if (mode === "local") {
              if (paired) {
                try {
                  await connect(keys, true, guard);
                } catch {
                  guard();
                  warn("Не удалось подключить синхронизацию. Проверьте сеть или выберите «Восстановить доступ → Войти через облако».");
                  return;
                }
                guard();
              }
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
                !(first && mode === "remote" && !slot) && !confirm(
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
          const opened = keys;
          keys = undefined;
          if (paired) window.dispatchEvent(new Event("capital-resumed"));
          if (online && opened) {
            try {
              await connect(opened, false, guard);
            } catch {
              guard();
              warn("Не удалось сохранить подключение. В следующий раз войдите через облако.");
            }
          }
          if (first && byKey) {
            go("Безопасность");
            setRecovered(true);
          }
          window.scrollTo(0, 0);
          setCode("");
          setMode("local");
          setRestore(false);
          useCode(false);
        } finally {
          keys?.lock();
          setEntering(false);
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
    return afterGesture(sync);
  }, [change, online, rejected, conflict]);
  function save(
    input: Journal | (() => Promise<Journal>),
    done: (saved: Journal) => void,
  ) {
    if (mutex.current) {
      if (busy === "Синхронизация") setBlocked(true);
      warn("Идёт другая операция. Изменение не записано. Повторите после её завершения.");
      return;
    }
    // Reserve the writer before Capture computes the asynchronous undo
    // fingerprint. Otherwise debounced sync can take the writer in between
    // confirmation and commit, silently discarding the user's request.
    void run("Сохранение", async () => {
      if (!live || conflict) throw Error();
      let journal: Journal;
      try {
        journal = typeof input === "function" ? await input() : input;
        validateEdit(journal, live.journal);
      } catch (e) {
        warn(e instanceof Error ? e.message : "Проверьте значения");
        return;
      }
      guard();
      const next = await live.keys.save(
        journal,
        live.slot.box.revision + 1,
        db!.device,
      );
      await install(live.keys, edited(live.slot, next), journal);
      rejectSave(false);
      done(journal);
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
  const [editId,setEditId]=useState<string>();
  const [goalPreset, setGoalPreset] = useState<string>();
  const [movementPreset, setQuick] = useState<
    "income" | "expense" | "buy" | "sell" | "value" | "transfer" | undefined
  >();
  useEffect(() => {
    if (movementPreset) setQuick(undefined);
    if (goalPreset) setGoalPreset(undefined);
    if (editId) setEditId(undefined);
  }, [movementPreset, goalPreset, editId]);
  const scrolls = useRef<Record<string, number>>({});
  // A goal scene shares its tab ID but has a separate scroll position.
  const goalOrigin = useRef<number | undefined>(undefined);
  // The next animation frame may already contain the user's next scroll.
  // Restore once, synchronously with the new route, before accepting it.
  const pendingScroll = useRef<{page: string; top: number} | null>(null);
  useLayoutEffect(() => {
    const target = pendingScroll.current;
    pendingScroll.current = null;
    if (target?.page === section) window.scrollTo(0, target.top);
  }, [section]);
  function navigate(page: string, movement?: "income" | "expense" | "buy" | "sell" | "value" | "transfer", goalId?: string, operation?:string) {
    setEditId(operation);
    setGoalPreset(goalId);
    if(live?.journal.signature?.enabled && tabs.includes(section)) scrolls.current[section]=goalOrigin.current ?? window.scrollY;
    pendingScroll.current = live?.journal.signature?.enabled && tabs.includes(page) && page !== section
      ? {page, top: scrolls.current[page] ?? 0}
      : null;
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
          CAPITAL OS
        </h1>
        <small>{live ? section : "Доступ"}</small>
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
      {blocked && <div role="status" className="draft55" style={{pointerEvents:"none"}}>Действие недоступно во время синхронизации. Проверьте запись и при необходимости повторите.</div>}
      {error && <p role="alert">{error}</p>}
      {notice && <p className="ok">{notice}</p>}
    </div>
  );
  const [example,showExample]=useState(false);
  useEffect(()=>{if(!live) showExample(false)},[live]);
  const [restore, setRestore] = useState(false);
  if (!live && (entering || (db && !db.legacy && document.body.dataset.accountOpening))) return <p role="status">Открываем журнал…</p>;
  if (!live && !db && !error) return null;
  if (!live && slot && !restore)
    return (
      <main className="pf narrow signIn">
        {/* Static illustration only. Never copy user input into the app switcher. */}
        <article className="loginRest" aria-hidden="true" inert>
          <h1>CAPITAL OS</h1>
          <h2>Разблокировка журнала</h2>
          <div className="restLabel">Пароль<div /></div>
          <div className="primary">Войти</div>
          <div className="link">Восстановить доступ</div>
        </article>
        <article>
          <h1>CAPITAL OS</h1>
          <h2>Разблокировка журнала</h2>
          <p>
            {paired
              ? "Для возобновления сеанса на этом устройстве нужна мастер-фраза."
              : ({
                  start: "После запуска приложения нужно открыть защищённый журнал.",
                  background: "Истекло время работы в фоне.",
                  idle: "Истекло время бездействия.",
                  network: "Изменилось подключение к сети.",
                  verification: "Сетевую проверку не удалось завершить.",
                  session: "Нужно повторно открыть журнал.",
                  local: "Журнал заблокирован на устройстве.",
                })[personalVault.reason()]}
            {!paired && (online
              ? " Вы уже вошли в аккаунт. Введите мастер-фразу журнала."
              : " Введите мастер-фразу для доступа к локальной копии.")}
          </p>
          <form method="post" onSubmit={submit}>
            <input type="hidden" name="username" aria-label="Логин" autoComplete="username" value="owner" />
            <label>Пароль
              <input type="password" autoComplete="current-password" name="password"
                required minLength={12} maxLength={512} spellCheck={false} />
            </label>
            {status}
            <button disabled={!!busy} type="submit" className="primary">Войти</button>
          </form>
          <button type="button" className="link" disabled={!!busy} onClick={() => {
            warn("");
            setRestore(true);
          }}>Восстановить доступ</button>
        </article>
      </main>
    );
  if (!live)
    return (
      <div className="pf narrow welcome">
        {title}
        {status}
        {db && (
          <article>
            {slot && paired && <a href="/auth/login?account=1">Войти через облако</a>}
            {slot && <button className="link" disabled={!!busy} onClick={() => {
              setMode("local");
              useCode(false);
              setRestore(false);
              warn("");
            }}>Вернуться ко входу</button>}
            <ShieldCheck size={24} />
            <h2>
              {slot
                ? "Восстановление доступа"
                : db.legacy
                  ? "Перенос журнала"
                  : "Настройка защиты"}
            </h2>
            <p>
              {slot
                ? "Откройте свои счета, цели и прогноз."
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
                    onClick={() => download(snapshotFile(p), p)}
                  >
                    № {p.revision} · {moscow(p.date)} ↓
                  </button>
                ))}
              </details>
            )}
            <fieldset disabled={!!busy}>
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
              {paired && !slot && (
                <a href="/auth/login?account=1">Войти через облако</a>
              )}
              {!paired && !online && !slot && (
                <p>Для первичной настройки подключитесь к серверу.</p>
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
  const backupPage = section==="Копии" && (
    <article>
      <h2>Резервные копии</h2>
      <p>Последняя проверенная внешняя копия · {stamp(slot!.backup)}</p>
      <p>
        Скачайте файл в независимое место. Затем выберите сохранённый файл для
        проверки. Синхронизация не заменяет копию. Для новых событий, бюджетов и инструментов нужна совместимая сборка 0.5.8 или новее.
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
              project(await keys.checkBackup(data));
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
              const text = snapshotFile(p);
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
  const statusPage = section==="Синхронизация" && (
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

  const security = section==="Безопасность" && (
    <>
      <article>
        <h2>Безопасность</h2>
        {recovered && <p role="status">Журнал открыт ключом. Чтобы задать новый пароль, выберите «Ключ восстановления» в форме смены пароля.</p>}
        {(Object.keys(options) as Policy[]).map((kind) => (
          <label key={kind}>
            {kind === "idle" ? "Бездействие" : "После сворачивания"}
            <select
              aria-label={kind === "idle" ? "Бездействие" : "После сворачивания"}
              value={timers[kind]}
              onChange={(e) => applyTimers({...timers, [kind]: Number(e.target.value)})}
            >
              {options[kind].map((n) => (
                <option key={n} value={n}>
                  {!n ? "Немедленно" : n < 60 ? n + " с" : n / 60 + " мин"}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button className="link" type="button" onClick={() => applyTimers({idle: Math.max(timers.idle, 300), background: 300})}>
          5 минут после сворачивания
        </button>
        <p>Кнопка установит 5 минут в фоне и увеличит срок бездействия минимум до 5 минут. В это время вернуться можно без пароля.</p>
        <p>
          Сработает первый срок. Время в фоне входит в бездействие. Перед
          сворачиванием скройте суммы. iOS может сохранить предыдущий кадр.
        </p>
        <p>
          Старые ключи открывают старые копии. После смены защиты войдите
          заново, синхронизируйте и сделайте новую копию.
        </p>
        <details>
          <summary>Резервный ключ для нового устройства</summary>
          <p>Один раз подтвердите сохранённый ключ для восстановления из облака. После замены ключа повторите подключение.</p>
          <form method="post" onSubmit={event => {
            event.preventDefault();
            const input = String(new FormData(event.currentTarget).get("backupKey")).trim();
            event.currentTarget.reset();
            setKeyNotice("");
            void run("Проверка ключа", async () => {
              if (!online || !box || conflict || live.slot.dirty || !live.slot.synced) {
                warn("Сначала завершите синхронизацию.");
                return;
              }
              try {
                const verified = await Keys.unlock(box, input, true);
                verified.lock();
              } catch {
                setKeyNotice("Ключ не подходит к текущему журналу.");
                return;
              }
              guard();
              await registerAccount(await accountProof(input, box.rescue.salt, true), guard);
              guard();
              setKeyNotice("Резервный ключ подключён для входа с нового устройства.");
            });
          }}>
            {keyNotice && <p role="status">{keyNotice}</p>}
            <Secret title="Сохранённый резервный ключ" name="backupKey" />
            <button type="submit" className="primary" disabled={!online || !!busy}>
              Подключить резервный ключ
            </button>
          </form>
        </details>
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
  if(example && !conflict && !rejected) return <Example controls={controls} hidden={hidden} exit={()=>{showExample(false);navigate("Главная")}}/>;
  const signature=!!journal.signature?.enabled;
  // A dirty slot can only be acknowledged, rejected or taken to conflict
  // resolution (synchronize never installs another journal during a push).
  // Keep the draft and local selectors usable, e.g. Purchase and Coupon.
  // save() still owns the exclusive writer. Never queue a financial action.
  const editingDuringPush =
    busy === "Синхронизация" &&
    !!slot?.dirty &&
    !conflict &&
    ["Инструменты", "Рынки", "Портфель", "Бюджет", "Счета",
     "Операции", "Цели", "Все цели", "Долги", "Плановые операции"].includes(section);
  const details=(<fieldset disabled={!!busy && !editingDuringPush}>
        {section === "Приёмка на iPhone" ? <MobileAcceptance keys={keys} device={db!.device} hidden={hidden} /> : section === "Обратная связь" ? <Feedback keys={keys} device={db!.device} theme={journal.signature?.theme||"light"} screen={parent} /> : section === "Безопасность" ? (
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
              preview:()=>{showExample(true);window.scrollTo(0,0)},
              section: section==="Все цели"?"Цели":section==="Инструменты"?"Рынки":section,
              navigate,
              hidden,
              save,
              quick: movementPreset,
              quickGoal: goalPreset, editId,
            }}
          />
        )}
      </fieldset>);
  const navigation=(<nav>
        {(signature?tabIds:tabs).map((p, i) => {
          const Icon = signature?navIcons[i]:[
            LayoutDashboard,
            WalletCards,
            Target,
            ChartCandlestick,
            Menu,
          ][i];
          return (
            <button
              key={signature?tabLabels[i]:p}
              aria-current={
                p === (tabs.includes(section) ? section : parent)
                  ? "page"
                  : undefined
              }
              onClick={() => navigate(p)}
            >
              <Icon size={20} />
              {signature?tabLabels[i]:p}
            </button>
          );
        })}
      </nav>);
  const warning=<>{(rejected || nearLimit) && (
        <article>
          {rejected
            ? "Последнее изменение не записано."
            : "Журнал близок к лимиту."}{" "}
          Сохраните копию перед дальнейшими изменениями.
          <button className="link" onClick={() => navigate("Копии")}>
            Перейти к копиям
          </button>
        </article>
      )}</>;
  const protect=(children:ReactNode)=><DraftProvider {...{keys,device:db!.device,box:box!,section,parent,hidden}} resume={(s,p)=>{navigate(s);setParent(p)}}><ViewContext.Provider value={views}>{children}</ViewContext.Provider></DraftProvider>;
  if(signature)return protect(<Signature goalOrigin={goalOrigin} onEditGoal={id => navigate("Все цели",undefined,id)} {...{journal,section,parent,hidden,hide,navigate,save,navigation,warning,status,lock,busy:!!busy,syncLabel:syncLabel+(slot!.dirty?" · ожидает "+slot!.dirty:"")}} footer={<>{exit}{about}</>}>{details}</Signature>);
  return protect(
    <div className="pf">
      {title}
      {section==="Главная"&&<button className="primary enable05" disabled={!!busy||!!conflict} onClick={()=>save({...journal,signature:{...journal.signature,enabled:true}},()=>navigate("Главная"))}>Включить Signature 2.2 и Capture</button>}
      <button className="sync-chip" onClick={() => navigate("Синхронизация")}>
        <RefreshCw size={14} /> {syncLabel}
        {slot!.dirty > 0 && " · ожидает " + slot!.dirty}
      </button>
      {(!slot!.backup || Date.now() - slot!.backup >= 86400000) && (
        <button className="reminder" onClick={() => navigate("Копии")}>
          Сделать копию →
        </button>
      )}
      {warning}
      {status}
      {details}
      {section === "Ещё" && (
        <>
          {exit}
          {about}
        </>
      )}
      {navigation}
    </div>
  );
}
