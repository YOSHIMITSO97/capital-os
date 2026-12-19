import "./ui/style.css";
import { Personal } from "./ui/Personal";
import { personalVault } from "./storage/vault";
import { moscow } from "./core/time";
import { useSyncExternalStore } from "react";
import { Logout, useSession } from "./ui/Session";
import { formatMoney } from "./ui/money";
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import {
  LayoutGrid,
  Wallet,
  Target,
  ChartCandlestick,
  Menu,
  Eye,
  EyeOff,
  Plus,
  Minus,
  Brain,
  ChevronRight,
  Check,
} from "lucide-react";
import { cashFlow, netWorth } from "./core/finance";
import { demo as d } from "./ui/demo";
import { read, save } from "./storage/actions";
import "./ui/identity.css";

declare const __BUILD__: { version: string; sha: string; date: string };
const build = __BUILD__;

const tabs = ["Главная", "Финансы", "Цели", "Рынки", "Ещё"];
const icons = [LayoutGrid, Wallet, Target, ChartCandlestick, Menu];
const modules = [
  "Долги",
  "Бизнес",
  "Распределение капитала",
  "Эффективность капитала",
  "Симулятор решений",
  "Инвестиции",
  "Недвижимость",
  "Карьера",
  "Управление рисками",
  "CAPITAL AI",
];
const wealth = netWorth(d.assets, d.debt);
function Chart({
  hidden,
  range,
  set,
}: {
  hidden: boolean;
  range: number;
  set: (value: number) => void;
}) {
  const data = [...d.history, wealth / 1000].slice(-range);
  const min = Math.min(...data);
  const points = data.map((v, i) => [
    5 + (i * 350) / (range - 1),
    105 - (94 * (v - min)) / (Math.max(...data) - min),
  ]);
  const path = "M" + points.join(" L");
  return (
    <>
      <div className="row ranges">
        <span className="gain">
          {hidden
            ? "•••"
            : "+" +
              ((wealth / 1000 / data[0] - 1) * 100).toLocaleString("ru", {
                maximumFractionDigits: 1,
              }) +
              "%"}
        </span>
        <div>
          {[3, 6, 12, 24].map((n, i) => (
            <button key={n} aria-pressed={range === n} onClick={() => set(n)}>
              {["3М", "6М", "1Г", "2Г"][i]}
            </button>
          ))}
        </div>
      </div>
      <svg
        className="chart"
        viewBox="0 0 360 120"
        preserveAspectRatio="none"
        role="img"
        aria-label="Динамика капитала за выбранный период"
      >
        <defs>
          <linearGradient id="area" x2="0" y2="1">
            <stop stopColor="#919aff" stopOpacity=".38" />
            <stop offset="1" stopColor="#919aff" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[12, 44, 76, 108].map((y) => (
          <path
            key={y}
            stroke="#ffffff13"
            strokeDasharray="3 5"
            d={"M5 " + y + "h350"}
          />
        ))}
        <path d={path + " V120 H5 Z"} fill="url(#area)" />
        <path
          d={path}
          fill="none"
          stroke="#a5adff"
          strokeWidth="2.8"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx="355"
          cy="11"
          r="4"
          fill="#c1c6ff"
          stroke="#929aff44"
          strokeWidth="7"
          paintOrder="stroke"
        />
      </svg>
    </>
  );
}
function Actions() {
  const [ids, set] = useState<string[]>([]);
  const [busy, lock] = useState(true);
  const [error, warn] = useState(false);
  useEffect(() => {
    read()
      .then((v) => set(v ?? []))
      .catch(() => warn(true))
      .finally(() => lock(false));
  }, []);
  async function toggle(id: string) {
    const next = ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];
    lock(true);
    set(next);
    try {
      await save(next);
    } catch {
      warn(true);
    } finally {
      lock(false);
    }
  }
  return (
    <section>
      <h2>Приоритетные действия</h2>
      <article>
        {d.actions.map(({ id, title }) => (
          <button
            className="task"
            key={id}
            disabled={busy}
            aria-pressed={ids.includes(id)}
            onClick={() => toggle(id)}
          >
            <i>{ids.includes(id) && <Check size={16} />}</i>
            {title}
          </button>
        ))}
        {error && (
          <p role="alert">Сохранение недоступно. Изменения могут пропасть.</p>
        )}
      </article>
    </section>
  );
}
function About() {
  return (
    <article aria-labelledby="about">
      <h2 id="about">О приложении</h2>
      <dl className="build">
        <dt>Версия</dt>
        <dd>{build.version} candidate</dd>
        <dt>Git SHA</dt>
        <dd>
          <code>{build.sha}</code>
        </dd>
        <dt>Дата сборки</dt>
        <dd>
          <time dateTime={build.date}>{moscow(build.date)}</time>
        </dd>
      </dl>
    </article>
  );
}
function App() {
  const { checking, active, offline, indicator, banner, logout, canExit } =
    useSession();
  const [page, go] = useState("Главная");
  const [range, set] = useState(12);
  const [personal, choose] = useState(
    () => localStorage.getItem("personal-initialized") === "1",
  );
  const epoch = useSyncExternalStore(
    personalVault.subscribe,
    personalVault.epoch,
  );
  const [hidden, mask] = useState(
    () => localStorage.getItem("privacy") === "on",
  );
  function hide(value: boolean) {
    localStorage.setItem("privacy", value ? "on" : "off");
    mask(value);
  }
  function enter() {
    if (!localStorage.getItem("personal-initialized")) {
      hide(true);
      localStorage.setItem("personal-initialized", "1");
    }
    choose(true);
  }
  useEffect(() => {
    function changed(e: StorageEvent) {
      if (e.key === "privacy" && e.newValue === "on") mask(true);
    }
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  function open(name: string) {
    go(name);
    window.scrollTo(0, 0);
  }
  if (personal && (active || offline || checking))
    return (
      <>
        {indicator}
        {!active && banner}
        <div
          style={checking ? { visibility: "hidden" } : undefined}
          inert={checking}
        >
          <Personal
            key={epoch}
            online={active}
            hidden={hidden}
            hide={hide}
            back={() => {
              personalVault.lock();
              choose(false);
            }}
            about={<About />}
            exit={<Logout logout={logout} />}
          />
        </div>
      </>
    );
  if (!active)
    return (
      <>
        {indicator}
        <h1>CAPITAL OS</h1>
        {banner}
        {offline && (
          <button className="primary" onClick={enter}>
            Личное хранилище
          </button>
        )}
        {!checking && <About />}
        {canExit && <Logout logout={logout} />}
      </>
    );
  const home = page === tabs[0],
    finance = page === tabs[1],
    goals = page === tabs[2];
  const money = (n: number) => (hidden ? "•••••" : formatMoney(n));
  return (
    <>
      {indicator}
      <header className="row">
        <div>
          <h1>
            CAPITAL OS<span>.</span>
          </h1>
          <small>Founder Edition · {build.version} candidate</small>
        </div>
        <div className="tools">
          <small>Демо</small>
          <button
            aria-label={hidden ? "Показать суммы" : "Скрыть суммы"}
            onClick={() => hide(!hidden)}
          >
            {hidden ? <EyeOff /> : <Eye />}
          </button>
        </div>
      </header>
      <button className="personal-entry" onClick={enter}>
        Личное хранилище <ChevronRight size={17} />
      </button>
      {!home && <h2>{page}</h2>}
      <main className={home ? "home" : ""}>
        {(home || finance) && (
          <div>
            <article className="hero">
              <small>Чистый капитал</small>
              <strong>{money(wealth)}</strong>
              {!hidden && <Chart hidden={hidden} range={range} set={set} />}
              <div className="pair">
                <div>
                  <small>Совокупные активы</small>
                  <b>{money(d.assets)}</b>
                </div>
                <div>
                  <small>Обязательства</small>
                  <b>{money(d.debt)}</b>
                </div>
              </div>
            </article>
            <div className="pair flow">
              {[d.income, d.expenses].map((n, i) => (
                <article key={i}>
                  <small>
                    {i ? <Minus /> : <Plus />}
                    {i ? "Расходы" : "Доходы"}
                  </small>
                  <b>{money(n)}</b>
                </article>
              ))}
            </div>
            {finance && (
              <article>
                Денежный поток за месяц
                <b>{money(cashFlow(d.income, d.expenses))}</b>
              </article>
            )}
          </div>
        )}
        {(home || goals) && (
          <section>
            {home && <h2>Мои цели</h2>}
            {d.goals.map((g) => (
              <article key={g.name}>
                <div className="row">
                  <em>{g.name}</em>
                  <small>
                    {hidden ? "••" : g.progress.toLocaleString("ru") + "%"}
                  </small>
                </div>
                <small>{hidden ? "•••••" : g.target}</small>
                <div className="track" hidden={hidden}>
                  <div style={{ width: g.progress + "%" }} />
                </div>
              </article>
            ))}
          </section>
        )}
        {(home || page === "Действия") && <Actions />}
        {home && (
          <button className="ai" onClick={() => open("CAPITAL AI")}>
            <Brain /> CAPITAL AI <small>В разработке</small>
            <ChevronRight />
          </button>
        )}
        {page === "Ещё" ? (
          <>
            <Logout logout={logout} />
            <About />
            <article>
              {["Действия", ...modules].map((m) => (
                <button className="row link" key={m} onClick={() => open(m)}>
                  {m}
                  <ChevronRight />
                </button>
              ))}
            </article>
          </>
        ) : (
          (modules.includes(page) || page === "Рынки") && (
            <article>
              <p>Раздел в разработке</p>
              <small>
                {page === "Рынки"
                  ? "Рыночные данные не подключены."
                  : page === "CAPITAL AI"
                    ? "Анализ эффективности капитала появится позже."
                    : "Функции этого раздела пока недоступны."}
              </small>
              <button className="link" onClick={() => open("Ещё")}>
                Все разделы
              </button>
            </article>
          )
        )}
      </main>
      <nav>
        {tabs.map((t, i) => {
          const Icon = icons[i];
          return (
            <button
              key={t}
              aria-current={
                page === t || (i === 4 && !tabs.includes(page))
                  ? "page"
                  : undefined
              }
              onClick={() => open(t)}
            >
              <Icon />
              {t}
            </button>
          );
        })}
      </nav>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
