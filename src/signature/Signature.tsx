import {useContext} from "react";
import { ViewContext } from "../ui/viewProjection";
import { Calculators } from "../ui/Calculators";
import {
  useEffect,
  useRef,
  useLayoutEffect,
  memo,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  History,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Plus,
  LockKeyhole,
  SlidersHorizontal,
  Bell,
  ArrowUp,
  ArrowDown,
  ScanText,
  House,
  ChartNoAxesColumn,
  ChartNoAxesCombined,
  Flag,
  Menu,
} from "lucide-react";
import { project, sum, type Journal, type Balance } from "../core/journal";
import { rubles } from "../core/ledger";
import { today, dateLabel } from "../core/time";
import { reconcile } from "../core/reconcile";
import { CashCalendar } from "../ui/CashCalendar";
import { Timeline } from "./Timeline";
import { Decisions } from "./Decisions";
import { Capture, type CaptureEntry } from "../capture/Capture";
import { historyOf } from "./history";
import {
  art,
  widgets,
  frame,
  picture,
  photoURL,
  type Preferences,
} from "./preferences";
import bgs from "./bg.json";
import "./backgrounds.css";
import "./analysis21.css";
import "./header.css";
import "./signature.css";
import "./depth.css";
import { GoalGallery, GoalScene } from "./GoalScene";
import { looks, styles, lookOf, motionSettings } from "./appearance";

export const tabIds = ["Главная", "Финансы", "Рынки", "Цели", "Ещё"];
export const tabLabels = [
  "Обзор",
  "Финансы",
  "Портфель",
  "Планирование",
  "Меню",
];
export const navIcons = [
  House,
  ChartNoAxesColumn,
  ChartNoAxesCombined,
  Flag,
  Menu,
];
type Action = "expense" | "income" | "transfer" | "buy" | "sell" | "value";
type Props = {
  journal: Journal;
  hidden: boolean;
  hide: (v: boolean) => void;
  lock: () => void;
  section: string;
  navigate: (s: string, m?: Action, goal?: string, editId?: string) => void;
  onEditGoal: (id: string) => void;
  goalOrigin: { current: number | undefined };
  parent: string;
  save: (
    j: Journal | (() => Promise<Journal>),
    done: (saved: Journal) => void,
  ) => void;
  busy: boolean;
  status: ReactNode;
  footer: ReactNode;
  navigation: ReactNode;
  children: ReactNode;
  syncLabel: string;
  warning: ReactNode;
};
const measures = ["Чистый капитал", "Денежные средства", "Стоимость портфеля"];
const money = (n: number, s = false) => (s && n > 0 ? "+" : "") + rubles(n);
const cash = (p: Balance) => p.kind === "account";
const asset = (p: Balance) => p.kind === "asset" && p.type === "Инвестиции";
const total = (list: Balance[]) => sum(list.map((p) => p.balance));
function TopBar({
  index,
  section,
  lock,
  navigate,
  hidden,
  hide,
  parent,
}: Props & { index: number }) {
  return (
    <div className="topline unified22">
      <div className="label22">
        {index < 0 ? (
          <button
            className="ib"
            aria-label="Назад"
            onClick={() => navigate(parent)}
          >
            <ChevronLeft />
          </button>
        ) : index === 0 ? (
          <button className="ib" aria-label="Заблокировать" onClick={lock}>
            <LockKeyhole size={17} />
          </button>
        ) : null}
        {index === 0 ? (
          <b className="brand">
            <i /> CAPITAL OS
          </b>
        ) : (
          <h1>{tabLabels[index] || section}</h1>
        )}
      </div>
      <div className="inline">
        {[
          [
            hidden ? EyeOff : Eye,
            hidden ? "Показать суммы" : "Скрыть суммы",
            () => hide(!hidden),
          ],
          [Bell, "Платёжный календарь", () => navigate("Календарь")],
          [SlidersHorizontal, "Оформление", () => navigate("Оформление")],
          [Plus, "CAPITAL Capture", () => navigate("Capture")],
        ].map(([Icon, name, fn]: any) => (
          <button className="ib" key={name} aria-label={name} onClick={fn}>
            <Icon size={19} />
          </button>
        ))}
      </div>
    </div>
  );
}
const FinancialHeader = memo(function FinancialHeader({
  index,
  points,
  hidden,
  go,
}: {
  index: number;
  points: ReturnType<typeof historyOf>;
  hidden: boolean;
  go: (s: string) => void;
}) {
  const [period, choose] = useState(2);
  const data = useMemo(() => {
    const relevant = points.filter((p) => p.exists[index]);
    return (relevant.length ? relevant : points.slice(-1)).map((p) => ({
      date: p.date,
      value: p.values[index],
    }));
  }, [index, points]);
  const [dock, mount] = useState<HTMLDivElement | null>(null);
  const label = [
    "Сумма активов за вычетом долга и начисленных процентов.",
    "Сумма остатков собственных счетов, включая вклады. Лимиты кредитных карт исключены.",
    "Стоимость инвестиционных позиций. Изменение включает покупки и продажи и не равно доходности.",
  ][index];
  return (
    <>
      <Timeline
        key={index}
        data={data}
        family="home"
        dock={dock}
        period={period}
        setPeriod={choose}
        title={measures[index]}
        hidden={hidden}
        source={
          label +
          " Расчёт по датам журнала, без внешних котировок. На пропусках линия прерывается."
        }
        format={(v, s) => (hidden ? "•••••" : money(Math.round(v), s))}
        detail={
          <button
            className="plain21"
            onClick={() => go(["Аналитика", "Счета", "Инструменты"][index])}
          >
            Подробнее <ChevronRight size={17} />
          </button>
        }
      />
      <div className="dock22" ref={mount} />
    </>
  );
});
export function Signature(props: Props) {
  const {viewProjection}=useContext(ViewContext);
  const { journal: j, navigate: go, section: s, hidden, save } = props;
  const [entry, setEntry] = useState<CaptureEntry>();
  useEffect(() => {
    if (s !== "Capture") setEntry(undefined);
  }, [s]);
  const [selected, setSelected] = useState<{
    id: string;
    section: string;
    y: number;
    index: number;
  }>();
  const detail =
    !hidden && selected?.section === s
      ? j.goals.find((g) => g.id === selected.id)
      : undefined;
  const origin = props.goalOrigin;
  useLayoutEffect(() => {
    origin.current = detail ? selected?.y : undefined;
    return () => {
      origin.current = undefined;
    };
  }, [origin, selected, detail]);
  const [uploading, setUploading] = useState(false);
  const uploadID = useRef(0);
  useLayoutEffect(() => {
    if (!selected || detail) return;
    if (selected.section === s) {
      window.scrollTo(0, selected.y);
      document
        .querySelectorAll<HTMLElement>(".open58")
        [selected.index]?.focus({ preventScroll: true });
    }
    setSelected(undefined);
  }, [selected, detail, s]);
  useLayoutEffect(() => {
    setUploading(false);
    return () => {
      uploadID.current++;
    };
  }, [s, j.signature, hidden]);
  const original = j.signature || {};
  const [tmp, edit] = useState<Preferences>(original),
    [error, warn] = useState(""),
    [focus, select] = useState("");
  const [system, mode] = useState(
    () => matchMedia("(prefers-color-scheme:dark)").matches,
  );
  useEffect(() => {
    const q = matchMedia("(prefers-color-scheme:dark)");
    const update = () => mode(q.matches);
    q.addEventListener("change", update);
    return () => q.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (s === "Оформление") edit(j.signature || {});
    warn("");
  }, [s, j.signature]);
  const settings = s === "Оформление",
    p = settings ? tmp : original;
  const patch = (x: Partial<Preferences>) => edit((t) => ({ ...t, ...x }));
  const theme =
    p.theme === "system" ? (system ? "dark" : "light") : p.theme || "light";
  const look = lookOf(p.look);
  const motion = motionSettings(p);
  useLayoutEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (!meta) return;
    const former = meta.content;
    meta.content = theme === "dark" ? "#090f23" : "#eef2f8";
    return () => {
      meta.content = former;
    };
  }, [theme]);
  const photo = hidden ? undefined : p.photos?.[theme],
    own = photoURL(photo?.src);
  const bg =
    (hidden && p.backgrounds?.[theme] === "custom"
      ? undefined
      : p.backgrounds?.[theme]) ||
    (theme === "light" ? "arctic-blue" : "midnight-capital");
  const asOf = today();
  const r = useMemo(() => viewProjection(j, asOf.slice(0, 7), asOf), [j, asOf]);
  const points = useMemo(() => historyOf(j, asOf), [j, asOf]);
  const accounts = r.list.filter(cash),
    portfolio = r.list.filter(asset),
    worth = total(portfolio);
  const report = useMemo(() => {
    try {
      return reconcile(j, asOf);
    } catch {
      return null;
    }
  }, [j, asOf]);
  const upcoming = useMemo(
    () =>
      report?.rows
        .filter((v) => v.kind !== "income" && v.remaining)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [report],
  );
  const index = tabIds.indexOf(s),
    main = index >= 0 && index < 3;
  const reserve = accounts.find((a) => a.key === p.reserve);
  const fmt = (n: number) => (hidden ? "•••••" : money(n));
  const img = (k: string) =>
    p.illustrations === false ? (
      <span aria-hidden="true" />
    ) : (
      <img
        loading="lazy"
        decoding="async"
        alt=""
        data-art={k}
        src={art("v22-" + k)}
      />
    );
  const link = (name: string, route = name, sub?: string) => (
    <button className="sigRow link05" key={route} onClick={() => go(route)}>
      <span>
        {name}
        {sub && <small>{sub}</small>}
      </span>
      <ChevronRight size={17} />
    </button>
  );
  const card = (title: string, val: string, k: string, route: string) => (
    <button className="sigCard tile05" onClick={() => go(route)}>
      <span>{title}</span>
      <b>{val}</b>
      {img(k)}
    </button>
  );
  const pair = (
    <div className="duo">
      {card(
        measures[1],
        hidden || accounts.length ? fmt(total(accounts)) : "Добавить",
        "wallet",
        "Счета",
      )}
      {card(
        "Резервный фонд",
        hidden ? "•••••" : reserve ? fmt(reserve.balance) : "Выбрать счёт",
        "safe",
        "Оформление",
      )}
    </div>
  );
  const activity = (
    <div className="sigCard quick05">
      {[ArrowDownLeft, ArrowUpRight, ArrowLeftRight, History].map((Icon, i) => (
        <button
          key={i}
          onClick={() =>
            go(
              i === 3 ||
                accounts.filter((p) => !p.archived).length > (i === 2 ? 1 : 0)
                ? "Операции"
                : "Счета",
              (["income", "expense", "transfer"] as const)[i],
            )
          }
        >
          <i>
            <Icon size={19} />
          </i>
          {["Доход", "Расход", "Перевод", "Операции"][i]}
        </button>
      ))}
    </div>
  );
  const payments = (index === 0 || index === 3 || s === "Календарь") && (
    <section>
      <button className="h05" onClick={() => go("Календарь")}>
        Предстоящие платежи <ChevronRight size={16} />
      </button>
      <div className="rail05">
        {hidden ? (
          <div className="sigCard">•••••</div>
        ) : upcoming?.length ? (
          upcoming.map((v, i) => (
            <button
              className="sigCard payment05"
              key={i}
              onClick={() => go("Календарь")}
            >
              {img("calendar")}
              <strong>{v.name}</strong>
              <b>{fmt(v.remaining)}</b>
              <small>
                {dateLabel(v.date)} · {v.overdue ? "Дата прошла" : "План"}
              </small>
            </button>
          ))
        ) : (
          <button className="sigCard link05" onClick={() => go("Календарь")}>
            {upcoming
              ? "До конца месяца платежей нет"
              : "Проверьте параметры бюджета"}
          </button>
        )}
      </div>
    </section>
  );
  const holdings = index === 0 && (
    <div className="sigCard portfolio05">
      <button className="link05" onClick={() => go("Рынки")}>
        <span>Портфель</span>
        <strong>
          {hidden || portfolio.length ? fmt(worth) : "Добавить актив"}
        </strong>
      </button>
      {!hidden && portfolio.length > 0 && (
        <Timeline
          family="thumb"
          title={measures[2]}
          data={points
            .filter((p) => p.exists[2])
            .map((t) => ({ date: t.date, value: t.values[2] }))}
          format={money}
          source="Оценка из журнала"
        />
      )}
      {img("investments")}
    </div>
  );
  const goals = (
    <GoalGallery
      journal={j}
      items={r.items}
      asOf={asOf}
      save={save}
      busy={props.busy}
      hidden={hidden}
      full={index === 3}
      show={() => go("Все цели")}
      open={(g, trigger) =>
        setSelected({
          id: g.id,
          section: s,
          y: window.scrollY,
          index: Array.from(document.querySelectorAll(".open58")).indexOf(
            trigger,
          ),
        })
      }
    />
  );
  const balance = (
    <div className="duo">
      {card("Активы", fmt(r.assets), "stocks", "Аналитика")}
      {card("Обязательства", fmt(r.debt), "credit-card", "Долги")}
    </div>
  );
  const flow = (
    <div className="duo">
      {card("Доходы", fmt(r.income), "income", "Аналитика")}
      {card("Расходы", fmt(r.expenses), "expense", "Аналитика")}
    </div>
  );
  const capture = (
    <button className="sigCard link05 sigRow" onClick={() => go("Capture")}>
      <ScanText size={22} />
      <span>
        CAPITAL Capture<small>Текст, диктовка и документы</small>
      </span>
      <ChevronRight size={17} />
    </button>
  );
  const order = p.order || widgets,
    off = p.off || widgets.slice(4);
  const home = (
    <>
      <h2 className="overview58">Мой капитал</h2>
      {activity}
      {!j.items.length && !p.skipIntro && (
        <div className="sigCard">
          <small>С чего начать</small>
          <strong>Первоначальное заполнение</strong>
          <p>
            Выберите удобный способ. Перед записью проверьте суммы и даты. Пока
            идёт приёмка, используйте учебные данные.
          </p>
          {(
            [
              ["Рассказать о финансах", "voice"],
              ["Загрузить документы", "documents"],
              ["Добавить скриншоты", "photos"],
              ["Вставить текст", "text"],
              ["Импортировать таблицу", "table"],
            ] as const
          ).map(([label, choice]) => (
            <button
              key={choice}
              className="sigRow link05"
              onClick={() => {
                setEntry(choice);
                go("Capture");
              }}
            >
              {label}
              <ChevronRight size={17} />
            </button>
          ))}
          {link("Заполнить вручную", "Счета")}
          <button
            className="sigRow link05"
            disabled={props.busy}
            onClick={() =>
              save({ ...j, signature: { ...p, skipIntro: true } }, () =>
                go("Главная"),
              )
            }
          >
            Начать с пустого профиля
          </button>
        </div>
      )}
      {order.map((name) =>
        off.includes(name) ? null : (
          <div key={name}>
            {
              [pair, payments, holdings, goals, balance, flow][
                widgets.indexOf(name)
              ]
            }
          </div>
        ),
      )}
      {!!j.items.length && capture}
      <div className="sigCard">
        {link("Аналитика")}
        {link("Настроить обзор", "Оформление")}
      </div>
    </>
  );
  const finance = index === 1 && (
    <>
      {activity}
      <section>
        <button className="h05" onClick={() => go("Счета")}>
          Счета <ChevronRight size={16} />
        </button>
        <div className="sigCard">
          {!hidden &&
            accounts
              .filter((p) => !p.archived)
              .map((a) => (
                <button
                  key={a.key}
                  className="account05"
                  onClick={() => go("Счета")}
                >
                  {img(
                    a.type === "Наличные"
                      ? "cash"
                      : a.key === p.reserve
                        ? "safe"
                        : "bank-cards",
                  )}
                  <span>
                    {a.name}
                    <small>{a.type}</small>
                  </span>
                  <b>{fmt(a.balance)}</b>
                </button>
              ))}
          {link("Управление счетами", "Счета")}
        </div>
      </section>
      {flow}
      <div className="sigCard">
        {link("Обязательства", "Долги", fmt(r.debt))}
        {link("Активы")}
        {link("Платёжный календарь", "Календарь")}
        {link("Аналитика")}
      </div>
      {capture}
    </>
  );
  const colors = ["#386fee", "#20b19a", "#ae89e5", "#ecab59", "#4dbce2"];
  let angle = 0;
  const gradient = (index === 2 && worth && !hidden ? portfolio : [])
    .map(
      (a, i) =>
        colors[i % 5] +
        " " +
        angle +
        "% " +
        (angle += (100 * a.balance) / worth) +
        "%",
    )
    .join(",");
  const chosen = portfolio.find((a) => a.key === focus);
  const fund = index === 2 && (
    <>
      <div className="sigCard">
        {link("Распределение активов", "Инструменты")}
        {!!worth && !hidden && (
          <button
            className="ring05"
            style={{
              background:
                portfolio.length === 1
                  ? colors[0]
                  : "conic-gradient(" + gradient + ")",
            }}
            onClick={() => select("")}
          >
            <span>
              {chosen
                ? ((chosen.balance / worth) * 100).toFixed(1) + "%"
                : "100%"}
              <small>{fmt(chosen?.balance ?? worth)}</small>
            </span>
          </button>
        )}
        {!hidden &&
          portfolio.map((a, i) => (
            <button
              className="link05 sigRow"
              key={a.key}
              aria-pressed={a.key === focus}
              onClick={() => select(focus === a.key ? "" : a.key)}
            >
              <i style={{ background: colors[i % 5] }} />
              {a.name}
              <b>{fmt(a.balance)}</b>
            </button>
          ))}
        {!hidden && !portfolio.length && (
          <small>Позиции не добавлены. Внешние котировки не подключены.</small>
        )}
      </div>
      <div className="duo">
        {card("Инструменты", "Портфель", "stocks", "Инструменты")}
        {card("Учёт активов", "Позиции", "bonds", "Активы")}
      </div>
      <div className="sigCard">
        {link("Операции")}
        {link("Финансовые решения", "Решения")}
        {link("Аналитика")}
      </div>
      {capture}
    </>
  );
  const planning = (
    <>
      {goals}
      <div className="sigCard">
        {link("Бюджет")}
        {link("Календарь")}
        {link("Прогноз")}
        {link("Финансовые решения", "Решения")}
      </div>
      {payments}
    </>
  );
  const menu = (
    <>
      {capture}
      <div className="sigCard">
        {link("Аналитика")}
        {link("Финансовые решения", "Решения")}
        {link("Оформление")}
        {link("Приёмка на iPhone")}
        {link("Обратная связь")}
      </div>
      <div className="sigCard">
        {link("Синхронизация", "Синхронизация", props.syncLabel)}
        {link("Копии")}
        {link("Безопасность")}
        <button className="link05" onClick={props.lock}>
          Заблокировать
        </button>
      </div>
      <details className="sigCard">
        <summary>О приложении</summary>Signature 2.2 · Personal Beta
        {props.footer}
      </details>
    </>
  );
  const photoChange = (x: Partial<typeof frame>) =>
    photo && patch({ photos: { ...p.photos, [theme]: { ...photo, ...x } } });
  const appearance = settings && (
    <div className="sigForm">
      <div className="sigCard">
        <label>
          Режим
          <select
            disabled={uploading}
            value={p.theme || "light"}
            onChange={(e) =>
              patch({ theme: e.target.value as Preferences["theme"] })
            }
          >
            <option value="light">Светлый</option>
            <option value="dark">Тёмный</option>
            <option value="system">Системный</option>
          </select>
        </label>
        <div className="duo">
          {styles.map((key) => (
            <button
              key={key}
              className="look58"
              data-style={key}
              aria-pressed={look === key}
              onClick={() => patch({ look: key })}
            >
              <i aria-hidden="true" />
              {looks[key]}
            </button>
          ))}
        </div>
        <h2>Фон</h2>
        <div className="duo">
          {bgs.map((b) => (
            <button
              key={b.id}
              className="swatch05"
              aria-pressed={bg === b.id}
              disabled={uploading || (b.id === "custom" && !own)}
              onClick={() =>
                patch({ backgrounds: { ...p.backgrounds, [theme]: b.id } })
              }
            >
              <i
                style={{
                  backgroundImage:
                    "url(" +
                    (b.id === "custom" ? own || "" : art(b.id + "-512")) +
                    ")",
                }}
              />
              {b.name}
            </button>
          ))}
        </div>
        {!hidden && (
          <label className="custom-file58">
            Своё изображение
            <input
              key={theme}
              disabled={uploading || props.busy}
              type="file"
              accept="image/*"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                const token = ++uploadID.current;
                setUploading(true);
                try {
                  const src = await picture(f, 650);
                  if (token !== uploadID.current) return;
                  patch({
                    backgrounds: { ...p.backgrounds, [theme]: "custom" },
                    photos: { ...p.photos, [theme]: { ...frame, src } },
                  });
                } catch {
                  if (token === uploadID.current) warn("Выберите другое фото");
                } finally {
                  if (token === uploadID.current) setUploading(false);
                }
              }}
            />
          </label>
        )}
        {photo && bg === "custom" && (
          <>
            {(
              [
                "zoom",
                "x",
                "y",
                "brightness",
                "saturation",
                "blur",
                "dim",
                "tint",
              ] as const
            ).map((key, i) => (
              <label key={key}>
                {
                  [
                    "Масштаб",
                    "По горизонтали",
                    "По вертикали",
                    "Яркость",
                    "Насыщенность",
                    "Размытие",
                    "Затемнение",
                    "Тонировка",
                  ][i]
                }
                <input
                  type="range"
                  min={i === 0 ? 1 : 0}
                  max={[3, 100, 100, 170, 170, 15, 100, 100][i]}
                  step={i === 0 ? 0.1 : 1}
                  value={photo[key]}
                  onChange={(e) =>
                    photoChange({ [key]: Number(e.target.value) })
                  }
                />
              </label>
            ))}
            <input
              aria-label="Цвет подложки"
              type="color"
              value={photo.color}
              onChange={(e) => photoChange({ color: e.target.value })}
            />
            <button onClick={() => photoChange(frame)}>
              Сбросить параметры
            </button>
          </>
        )}
        <label>
          Движение фона
          <input
            type="range"
            min="0"
            max="3"
            aria-label="Движение фона"
            value={motion.level}
            onChange={(e) => patch({ motion: +e.target.value })}
          />
        </label>
        <small>
          {["Выключено", "Спокойное", "Умеренное", "Активное"][motion.level]}
          {p.lite ? " · приостановлено" : ""}
        </small>
        <label>
          <input
            type="checkbox"
            checked={!!p.lite}
            onChange={(e) => patch({ lite: e.target.checked })}
          />{" "}
          Облегчённый режим
        </label>
        <small>
          Без движения фона, теней и размытия панели. Выбранная скорость
          сохранится.
        </small>
        <label>
          <input
            type="checkbox"
            checked={p.illustrations !== false}
            onChange={(e) => patch({ illustrations: e.target.checked })}
          />{" "}
          Иллюстрации
        </label>
      </div>
      <div className="sigCard">
        <label>
          Резервный фонд
          <select
            disabled={hidden}
            value={hidden ? "" : p.reserve || ""}
            onChange={(e) => patch({ reserve: e.target.value })}
          >
            <option value="">Не выбран</option>
            {!hidden &&
              accounts.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
        <small>
          Это часть денежных средств. Второй раз в капитал не включается.
        </small>
        {order.map((name, i) => (
          <div className="sigRow" key={name}>
            <label>
              <input
                type="checkbox"
                checked={!off.includes(name)}
                onChange={() =>
                  patch({
                    off: off.includes(name)
                      ? off.filter((n) => n !== name)
                      : [...off, name],
                  })
                }
              />
              {name}
            </label>
            {[-1, 1].map((n) => (
              <button
                key={n}
                aria-label={name + (n === 1 ? " вниз" : " вверх")}
                disabled={!order[i + n]}
                onClick={() => {
                  const a = order.slice();
                  a.splice(i + n, 0, ...a.splice(i, 1));
                  patch({ order: a });
                }}
              >
                {n === 1 ? <ArrowDown size={16} /> : <ArrowUp size={16} />}
              </button>
            ))}
          </div>
        ))}
      </div>
      <button
        className="primary"
        disabled={uploading || props.busy}
        onClick={() => save({ ...j, signature: p }, () => go(props.parent))}
      >
        Применить оформление
      </button>
      <button
        onClick={() =>
          save({ ...j, signature: { ...original, enabled: false } }, () =>
            go("Главная"),
          )
        }
      >
        Вернуть прежний интерфейс
      </button>
    </div>
  );
  const financial = main || settings;
  const vista =
    look === "immersive" && bg !== "custom" && (index === 0 || settings);
  const scene = detail && selected && (
    <GoalScene
      key={detail.id}
      journal={j}
      goal={detail}
      items={r.items}
      asOf={asOf}
      busy={props.busy}
      save={save}
      lock={props.lock}
      warning={
        <>
          {props.warning}
          {props.status}
        </>
      }
      back={() => setSelected({ ...selected, id: "" })}
      mask={() => props.hide(true)}
      edit={() => props.onEditGoal(detail.id)}
    />
  );
  return (
    <div
      className="phone s2"
      data-theme={theme}
      data-look={detail ? "immersive" : look}
      data-lite={p.lite || undefined}
    >
      {scene}
      <div
        hidden={!!detail}
        className={
          "top cos-bg " +
          (financial ? "financial22 " : "") +
          (vista || bgs.find((b) => b.id === bg)?.ink.startsWith("#F")
            ? "onblue"
            : "")
        }
        data-bg={bg}
        data-vista={vista || undefined}
        data-motion={motion.animate ? "on" : "off"}
        style={{ "--cos-speed": motion.seconds + "s" } as CSSProperties}
      >
        {bg === "custom" && photo && own && (
          <>
            <img
              className="back05"
              alt=""
              src={own}
              style={{
                objectPosition: photo.x + "% " + photo.y + "%",
                transformOrigin: photo.x + "% " + photo.y + "%",
                transform: "scale(" + photo.zoom + ")",
                filter:
                  "brightness(" +
                  photo.brightness +
                  "%) saturate(" +
                  photo.saturation +
                  "%) blur(" +
                  photo.blur +
                  "px)",
              }}
            />
            <div
              className="shade05"
              style={{ background: photo.color, opacity: photo.tint / 100 }}
            />
            <div
              className="shade05"
              style={{
                background: "#040b19",
                opacity: 0.62 + (0.38 * photo.dim) / 100,
              }}
            />
          </>
        )}
        <TopBar {...props} index={index} />
        {financial && (
          <FinancialHeader
            index={settings ? 0 : index}
            points={points}
            hidden={hidden}
            go={go}
          />
        )}
      </div>
      <div className="deck05" hidden={!!detail}>
        {props.warning}
        {error && <div role="alert">{error}</div>}
        {index >= 0 ? (
          [home, finance, fund, planning, menu][index]
        ) : settings ? (
          <>
            <h2 className="overview58">Мой капитал</h2>
            {activity}
            {pair}
            {appearance}
          </>
        ) : s === "Capture" ? (
          <Capture {...props} entry={entry} />
        ) : s === "Решения" ? (
          <>
            <Decisions journal={j} hidden={hidden} />
            {!hidden && <div className="pf"><Calculators j={j} /></div>}
          </>
        ) : s === "Календарь" ? (
          <>
            {payments}
            {!hidden && (
              <CashCalendar
                j={j}
                asOf={asOf}
                openOperation={(id) => go("Операции", undefined, undefined, id)}
                extended
                save={props.save}
                busy={props.busy}
              />
            )}
            <div className="sigCard">
              {link("Плановые операции", "Операции")}
              {link("Сверка с фактом", "Бюджет")}
              {link("Обязательства", "Долги")}
            </div>
          </>
        ) : (
          <div className="pf">{props.children}</div>
        )}
        <div className="sync05">
          {props.status}
          <button onClick={() => go("Синхронизация")}>{props.syncLabel}</button>
        </div>
      </div>
      {detail ? (
        <div onClick={() => setSelected(undefined)}>{props.navigation}</div>
      ) : (
        props.navigation
      )}
    </div>
  );
}
