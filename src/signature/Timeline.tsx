import { createPortal } from "react-dom";
import React, { useMemo, useEffect, useRef, useState, useId } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
  Table2,
  ChartLine,
  ArrowLeftRight,
  Check,
} from "lucide-react";
import {
  day,
  bands,
  brief,
  startDate,
  change,
  signPct,
  displayDate,
  type Observation,
} from "./series21";
// Calculate the extrema once per line, not once per plotted point.
export function sparkPath(points: Observation[]) {
  let lo = Infinity,
    hi = -Infinity;
  for (const { value } of points) {
    lo = Math.min(lo, value);
    hi = Math.max(hi, value);
  }
  const span = Math.max(1, hi - lo),
    last = Math.max(1, points.length - 1);
  return points
    .map(
      ({ value }, i) =>
        (i ? "L" : "M") +
        (i * 120) / last +
        " " +
        (44 - (40 * (value - lo)) / span),
    )
    .join(" ");
}

const round = (v: number) => Math.round(v * 100) / 100;
type Show = (n: number, signed?: boolean) => string;
type Props = {
  title: string;
  data: Observation[];
  format: Show;
  source: string;
  kind?: "forecast" | "history" | "manual" | "monthly";
  period?: number;
  setPeriod?: (i: number) => void;
  family?: "home" | "fund" | "cash" | "thumb" | "module";
  dock?: HTMLElement | null;
  hidden?: boolean;
  info?: () => void;
  current?: number;
  onPick?: (i: number) => void;
  currency?: string;
  detail?: React.ReactNode;
  compareLabel?: string;
  bars?: boolean;
  percentage?: boolean;
};
const nearest = (a: Observation[], d: number) =>
  a.reduce(
    (best, p, i) =>
      Math.abs(day(p.date) - d) < Math.abs(day(a[best].date) - d) ? i : best,
    0,
  );
const within = (i: number, n: number) => Math.min(n - 1, Math.max(0, i));
const deltaText = (first: number, end: number, show: Show) => {
  const { diff, percent } = change(first, end);
  return show(diff, true) + (percent === null ? "" : " · " + signPct(percent));
};
type PlotProps = {
  points: Observation[];
  i: number;
  active: boolean;
  from: number;
  pick: (n: number) => void;
  reset: () => void;
  fmt: Show;
  title: string;
  monthly: boolean;
  step?: boolean;
  bars?: boolean;
  comparing?: boolean;
};
export function Plot21({
  points: p,
  i,
  active,
  from,
  pick,
  reset,
  fmt,
  title,
  monthly,
  step,
  bars,
  comparing,
}: PlotProps) {
  const uid = "series" + useId().replace(/[^a-z0-9]/gi, "");
  const { first, span, n, xs, y, parts, path, lo, hi } = useMemo(() => {
    const first = day(p[0].date),
      span = day(p.at(-1)!.date) - first,
      n = p.length;
    const xs = p.map((z) =>
      span ? 10 + ((day(z.date) - first) / span) * 328 : 174,
    );
    const all = p.flatMap((r) =>
      r.base != null ? [r.value, r.base] : [r.value],
    );
    if (bars) all.push(0);
    const lo = Math.min(...all),
      hi = Math.max(...all);
    const y = (v: number) =>
      hi === lo ? 55 : 96 - ((v - lo) / (hi - lo)) * 82;
    const parts: number[][] = [];
    p.forEach((v, j) => {
      if (!j || day(v.date) - day(p[j - 1].date) > (monthly ? 32 : 1))
        parts.push([]);
      parts.at(-1)!.push(j);
    });
    function path(g: number[], base = false) {
      return g
        .map((j, k) => {
          const v = y(base ? p[j].base! : p[j].value);
          return k && step
            ? "H" + xs[j] + " V" + v
            : (k ? "L" : "M") + xs[j] + " " + v;
        })
        .join(" ");
    }
    return { first, span, n, xs, y, parts, path, lo, hi };
  }, [p, bars, monthly, step]);
  const gesture = useRef<{
    id: number;
    x: number;
    y: number;
    axis: string;
    last: number;
  } | null>(null);
  const prev = useRef({ ms: 0, x: 0, y: 0 });
  function atPoint(e: React.PointerEvent<HTMLDivElement>) {
    let b = e.currentTarget.getBoundingClientRect();
    return nearest(
      p,
      first + ((((e.clientX - b.left) / b.width) * 348 - 10) / 328) * span,
    );
  }
  function move(e: React.PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = Math.abs(e.clientX - g.x),
      dy = Math.abs(e.clientY - g.y);
    if (!g.axis && Math.max(dx, dy) > 7) {
      g.axis = dx > dy * 1.1 ? "x" : "y";
      if (g.axis === "x")
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {}
    }
    if (g.axis === "x" && !comparing) {
      const j = atPoint(e);
      if (g.last !== j) {
        g.last = j;
        pick(j);
      }
    }
  }
  return (
    <div
      className="plot track21"
      role="slider"
      aria-label={title}
      aria-valuetext={displayDate(p[i].date) + ", " + fmt(p[i].value)}
      aria-valuenow={i}
      aria-valuemin={0}
      aria-valuemax={p.length - 1}
      tabIndex={0}
      data-selected={active}
      data-point={p[i].date}
      onPointerDown={(e) => {
        if (!e.isPrimary) {
          gesture.current = null;
          return;
        }
        if (e.button !== 0) return;
        gesture.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          axis: "",
          last: -1,
        };
      }}
      onPointerMove={move}
      onPointerCancel={() => {
        gesture.current = null;
        prev.current.ms = 0;
      }}
      onLostPointerCapture={() => {
        gesture.current = null;
      }}
      onPointerLeave={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId))
          gesture.current = null;
      }}
      onPointerUp={(e) => {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        gesture.current = null;
        if (g.axis === "y" || (!g.axis && Math.abs(e.clientY - g.y) > 8))
          return;
        const dt = performance.now(),
          p0 = prev.current;
        if (
          !g.axis &&
          !comparing &&
          dt - p0.ms < 295 &&
          Math.hypot(e.clientX - p0.x, e.clientY - p0.y) < 16
        ) {
          reset();
          prev.current.ms = 0;
          return;
        }
        prev.current = { ms: g.axis ? 0 : dt, x: e.clientX, y: e.clientY };
        const k = atPoint(e);
        if (k !== g.last) pick(k);
      }}
      onClick={(e) => {
        if (e.detail === 0) pick(i);
      }}
      onKeyDown={(e) => {
        const keys: Record<string, number> = {
          ArrowLeft: i - 1,
          ArrowRight: i + 1,
          ArrowUp: i + 1,
          ArrowDown: i - 1,
          Home: 0,
          End: n - 1,
        };
        if (e.key === "Escape" && active) {
          e.preventDefault();
          e.stopPropagation();
          reset();
        } else if (e.key in keys) {
          e.preventDefault();
          pick(within(keys[e.key], n));
        }
      }}
    >
      <svg viewBox="0 0 348 110" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={uid} x1={0} y1={0} x2={0} y2={1}>
            <stop stopColor="currentColor" stopOpacity=".32" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[20, 55, 90].map((t) => (
          <path
            key={t}
            d={"M6 " + t + "H342"}
            stroke="currentColor"
            strokeDasharray="2 4"
            opacity=".18"
          />
        ))}
        {lo < 0 && hi > 0 && (
          <path d={"M6 " + y(0) + "H342"} stroke="currentColor" opacity=".55" />
        )}
        {bars
          ? p.map((r, j) => (
              <rect
                key={r.date}
                x={xs[j] - Math.min(8, 110 / n)}
                width={Math.min(16, 220 / n)}
                rx={2}
                y={Math.min(y(0), y(r.value))}
                height={Math.abs(y(r.value) - y(0))}
                fill="currentColor"
                opacity={i === j ? 1 : 0.4}
              />
            ))
          : parts.map((g) => (
              <g key={g[0]}>
                <path
                  d={
                    path(g) +
                    "L" +
                    xs[g.at(-1)!] +
                    " 109 L" +
                    xs[g[0]] +
                    " 109Z"
                  }
                  fill={"url(#" + uid + ")"}
                />
                {g.every((j) => p[j].base != null) && (
                  <path
                    d={path(g, true)}
                    fill="none"
                    stroke="currentColor"
                    opacity=".6"
                    strokeDasharray="4 3"
                    strokeWidth="1.45"
                  />
                )}
                <path
                  className="trace"
                  pathLength="1"
                  d={path(g)}
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            ))}
        {from >= 0 && (
          <rect
            fill="currentColor"
            x={Math.min(xs[from], xs[i])}
            width={Math.abs(xs[from] - xs[i])}
            height={110}
            opacity=".13"
          />
        )}
        {[...new Set([from, active ? i : -1])]
          .filter((j) => j >= 0)
          .map((j) => (
            <line
              key={j}
              stroke="currentColor"
              strokeOpacity=".8"
              x1={xs[j]}
              x2={xs[j]}
              y1="0"
              y2="110"
              vectorEffect="non-scaling-stroke"
              strokeWidth="1.2"
              strokeDasharray="3 2"
            />
          ))}
      </svg>
      {!bars &&
        parts
          .filter((g) => g.length === 1)
          .map((g) => (
            <span
              className="pin21"
              key={g[0]}
              style={{
                left: xs[g[0]] / 3.48 + "%",
                top: y(p[g[0]].value) / 1.1 + "%",
              }}
            />
          ))}
      {[...new Set([from, i])]
        .filter((j) => j >= 0)
        .map((j) => (
          <i
            className="point"
            key={j === i ? "focus" : "base"}
            style={{ left: xs[j] / 3.48 + "%", top: y(p[j].value) / 1.1 + "%" }}
          />
        ))}
    </div>
  );
}
function Layer({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return createPortal(
    <dialog
      className="lab21"
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="frame21">
        <header>
          <h2>{title}</h2>
          <button aria-label="Закрыть график" onClick={close}>
            <X size={21} />
          </button>
        </header>
        {children}
      </section>
    </dialog>,
    document.querySelector(".phone.s2")!,
  );
}
function DateButton({
  value,
  left,
  right,
  pick,
}: {
  value: string;
  left: string;
  right: string;
  pick: (v: string) => void;
}) {
  return (
    <label className="date21">
      <CalendarDays size={15} />
      {displayDate(value)}
      <input
        type="date"
        aria-label="Выбрать дату"
        value={value}
        min={left}
        max={right}
        onChange={(e) => {
          if (e.target.value >= left && e.target.value <= right)
            pick(e.target.value);
        }}
      />
    </label>
  );
}
export function Timeline({
  data,
  title,
  format,
  kind = "history",
  source,
  dock,
  family = "module",
  period,
  setPeriod,
  info,
  hidden,
  current,
  onPick,
  currency,
  detail,
  compareLabel,
  bars,
  percentage,
}: Props) {
  const [chosen, setChosen] = useState(""),
    [full, expand] = useState(false),
    [comparing, compare] = useState(false),
    [pair, pairSet] = useState<string[]>([]),
    [table, tabulate] = useState(false),
    [note, notify] = useState(""),
    [windowed, crop] = useState<string[]>([]),
    [custom, configure] = useState(false),
    [edited, edit] = useState<string[]>([]);
  const home = family === "home" || family === "cash",
    port = family === "fund",
    thumb = family === "thumb",
    future = kind === "forecast";
  const origin = data[0].date,
    last = data.at(-1)!.date;
  const requested = period ?? 5;
  const { options, t, p, shown } = useMemo(() => {
    const options = [0, 1, 2, 3, 6, 7, 4, 8, 9, 5].filter((k) => {
      if (k === 5) return true;
      const boundary = startDate(k, last);
      return data.some((p) => p.date <= boundary);
    });
    const t = options.includes(requested) ? requested : 5;
    const lower = startDate(t, last);
    const shown =
      period == null || !options.includes(t)
        ? data
        : data.filter((r) => r.date >= lower);
    const subset = windowed.length
      ? data.filter((row) => row.date >= windowed[0] && row.date <= windowed[1])
      : shown;
    const p = subset.length ? subset : shown;
    return { options, t, p, shown };
  }, [data, requested, period, last, windowed]);
  const size = p.length,
    first = p[0],
    end = p[size - 1];
  const inView = (s: string) => p.findIndex((row) => row.date === s);
  const sel = inView(chosen),
    active = sel >= 0;
  const i = active ? sel : current != null ? within(current, size) : size - 1,
    r = p[i];
  const from = comparing && pair.length ? inView(pair[0]) : -1;
  const a = from < 0 ? first : p[Math.min(from, i)],
    b = from < 0 ? r : p[Math.max(from, i)];
  const fmt: Show = format;
  const delta = change(a.value, b.value);
  const reset = () => {
    setChosen(future ? last : "");
    pairSet([]);
    compare(false);
    notify("");
    onPick?.(data.length - 1);
  };
  function pick(j: number, step = false) {
    const dt = p[j].date;
    setChosen(dt);
    notify("");
    if (comparing)
      pairSet((z) =>
        z.length === 1 || (step && z.length) ? [z[0], dt] : [dt],
      );
    onPick?.(data.indexOf(p[j]));
  }
  function chooseDate(dt: string) {
    const j = nearest(p, day(dt));
    pick(j);
    if (p[j].date !== dt)
      notify("На " + displayDate(dt) + " данных нет. Выбрана ближайшая дата.");
  }
  const returnNow = () => {
    crop([]);
    configure(false);
    reset();
  };
  const close = () => {
    expand(false);
    compare(false);
    pairSet([]);
    tabulate(false);
    configure(false);
  };
  const date = displayDate(r.date),
    status = active
      ? future
        ? "Прогноз"
        : r.date === last
          ? "На дату среза"
          : "История"
      : future
        ? "Прогноз"
        : "По журналу";
  const text = percentage
    ? signPct(delta.diff).replace("%", " п. п.")
    : deltaText(a.value, b.value, fmt);
  const isBig = fmt(r.value).length > 14;
  const measured = !!windowed.length;
  const zoom = (factor: number) => {
    const count = Math.max(2, Math.min(data.length, Math.round(size * factor)));
    const left = within(
      Math.min(data.length - count, data.indexOf(r) - Math.floor(count / 2)),
      data.length,
    );
    crop([data[left].date, data[left + count - 1].date]);
    pairSet([]);
    notify("");
  };
  const controls = (
    <div className="precision21" data-id="precision">
      <button
        aria-label="Предыдущая точка"
        disabled={i === 0}
        onClick={() => pick(i - 1, true)}
      >
        <ChevronLeft size={19} />
      </button>
      <DateButton
        value={r.date}
        left={first.date}
        right={end.date}
        pick={chooseDate}
      />
      <button
        aria-label="Следующая точка"
        disabled={i === size - 1}
        onClick={() => pick(i + 1, true)}
      >
        <ChevronRight size={19} />
      </button>
      <button
        className="reset21"
        aria-label="К последнему значению"
        onClick={returnNow}
      >
        <RotateCcw size={15} />
        {future ? "Итог" : "Сейчас"}
      </button>
    </div>
  );
  const chart = (
    <Plot21
      step={family === "cash" && kind !== "manual"}
      points={p}
      i={i}
      active={active}
      from={from}
      pick={(j) => pick(j)}
      reset={returnNow}
      fmt={fmt}
      title={title}
      monthly={future || kind === "monthly"}
      bars={bars}
      comparing={comparing}
    />
  );
  const axis = (
    <div className="dates21">
      <span>{displayDate(first.date)}</span>
      <span>{size > 1 && displayDate(end.date)}</span>
    </div>
  );
  const msg = note && (
    <div className="note21" role="status">
      {note}
    </div>
  );
  const duration = day(b.date) - day(a.date);
  const measures = p.map((x) => x.value);
  const results = [
    ["Минимум", Math.min(...measures)],
    ["Среднее по точкам", round(measures.reduce((x, y) => x + y, 0) / size)],
    ["Максимум", Math.max(...measures)],
  ] as const;
  const subtitle =
    active || measured
      ? "с " + displayDate(first.date, false)
      : [
          "за день",
          "за неделю",
          "за месяц",
          "за квартал",
          "за год",
          "за всё время",
          "за полгода",
          "с начала года",
          "за 3 года",
          "за 5 лет",
        ][options.includes(t) ? t : 5];
  const rangeControls = (wide: boolean) => (
    <div className="periods21">
      {options.map((k) => (
        <button
          key={k}
          aria-label={bands[k]}
          aria-pressed={!measured && (options.includes(t) ? t : 5) === k}
          onClick={() => {
            returnNow();
            setPeriod?.(k);
          }}
        >
          {brief[k]}
        </button>
      ))}
      {wide && (
        <button
          aria-label="Произвольный период"
          aria-pressed={custom || measured}
          onClick={() => {
            edit([first.date, end.date]);
            configure(!custom);
          }}
        >
          <CalendarDays size={18} />
        </button>
      )}
    </div>
  );
  const expandIcon = (
    <button
      className="open21"
      aria-label={"Развернуть график · " + title}
      onClick={() => expand(true)}
    >
      <Maximize2 size={17} />
    </button>
  );
  const overlay = full && !hidden && (
    <Layer title={title} close={close}>
      <div className="labBody21">
        <div className="read21" aria-live="polite">
          <div>
            {family === "cash" && !active ? "Расчёт" : status} · {date}
          </div>
          <strong className={isBig ? "long21" : ""}>{fmt(r.value)}</strong>
          <b className={delta.diff < 0 ? "down" : "up"}>
            {size > 1 ? text : "Одна оценка"}
          </b>
          <small>
            {from > i
              ? "Изменение с " +
                displayDate(a.date) +
                " по " +
                displayDate(b.date)
              : from >= 0
                ? "Сравнение с " + displayDate(a.date)
                : "База · " +
                  displayDate(first.date) +
                  " · " +
                  fmt(first.value)}
          </small>
        </div>
        <div className="mode21">
          <button
            disabled={size <= 1}
            aria-pressed={comparing}
            onClick={() => {
              compare(!comparing);
              pairSet([]);
              notify("");
              tabulate(false);
            }}
          >
            <ArrowLeftRight size={17} />
            Сравнить
          </button>
          <button
            aria-label="Увеличить масштаб"
            disabled={size <= 2}
            onClick={() => zoom(0.5)}
          >
            <ZoomIn size={19} />
          </button>
          <button
            aria-label="Уменьшить масштаб"
            disabled={size >= data.length}
            onClick={() => zoom(2)}
          >
            <ZoomOut size={19} />
          </button>
          <button
            aria-label={table ? "К графику" : "Показать таблицу"}
            aria-pressed={table}
            onClick={() => tabulate(!table)}
          >
            {table ? <ChartLine size={19} /> : <Table2 size={19} />}
          </button>
        </div>
        {comparing && (
          <div className="range21" aria-live="polite">
            {pair.length < 2 ? (
              <b>
                {pair.length ? "Выберите вторую дату" : "Выберите первую дату"}
              </b>
            ) : (
              <>
                <div>
                  <span>{displayDate(a.date)}</span>
                  <strong>{fmt(a.value)}</strong>
                </div>
                <div>
                  <span>{displayDate(b.date)}</span>
                  <strong>{fmt(b.value)}</strong>
                </div>
                <div>
                  <span>{duration} дн.</span>
                  <strong>{text}</strong>
                </div>
              </>
            )}
          </div>
        )}
        {table ? (
          <div className="tabwrap21">
            <table>
              <caption>Наблюдения · {p.length}</caption>
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Значение</th>
                  {r.base != null && <th>{compareLabel || "План"}</th>}
                </tr>
              </thead>
              <tbody>
                {p.map((v, j) => (
                  <tr
                    key={v.date}
                    aria-selected={i === j}
                    onClick={() => pick(j)}
                  >
                    <td>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          pick(j);
                        }}
                      >
                        {displayDate(v.date)}
                      </button>
                    </td>
                    <td>{fmt(v.value)}</td>
                    {v.base != null && <td>{fmt(v.base)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            {chart}
            {axis}
          </>
        )}
        {controls}
        {msg}
        {setPeriod ? (
          rangeControls(true)
        ) : (
          <button
            className="plain21"
            onClick={() => {
              edit([first.date, end.date]);
              configure(!custom);
            }}
          >
            <CalendarDays size={16} />
            Изменить диапазон
          </button>
        )}
        {custom && (
          <div className="custom21">
            {["Начало", "Окончание"].map((l, j) => (
              <label key={l}>
                {l}
                <input
                  type="date"
                  min={origin}
                  max={last}
                  value={edited[j]}
                  onChange={(e) => {
                    let v = edited.slice();
                    v[j] = e.target.value;
                    edit(v);
                  }}
                />
              </label>
            ))}
            <button
              disabled={
                !edited.every((v) => v >= origin && v <= last) ||
                edited[0] > edited[1] ||
                !data.some((v) => v.date >= edited[0] && v.date <= edited[1])
              }
              onClick={() => {
                reset();
                crop(edited);
                configure(false);
                if (!edited.every((dt) => data.some((z) => z.date === dt)))
                  notify("Показаны только доступные даты внутри интервала.");
              }}
            >
              <Check size={18} />
              Применить
            </button>
            {!data.some((v) => v.date >= edited[0] && v.date <= edited[1]) && (
              <small>Выберите интервал с наблюдениями.</small>
            )}
          </div>
        )}
        <div className="stat21">
          {r.base !== undefined && (
            <div>
              <span>{compareLabel || "По графику"}</span>
              <b>{fmt(r.base)}</b>
            </div>
          )}
          {results.map(([s, v]) => (
            <div key={s}>
              <span>{s}</span>
              <b>{fmt(v)}</b>
            </div>
          ))}
          <div>
            <span>Изменение за период</span>
            <b>
              {size > 1
                ? percentage
                  ? signPct(round(end.value - first.value)).replace(
                      "%",
                      " п. п.",
                    )
                  : fmt(round(end.value - first.value), true)
                : "—"}
            </b>
          </div>
          {size > 1 && (
            <div>
              <span>Наблюдений</span>
              <b>{size}</b>
            </div>
          )}
        </div>
        {!percentage && delta.percent === null && (
          <p>
            Для нулевой или отрицательной базы изменение в процентах не
            определено.
          </p>
        )}
        {r.note && <p>{r.note}</p>}
        <p>{source}</p>
        {partsMissing(p, kind) && (
          <p>Между отдельными точками нет наблюдений. Пропуски не заполнены.</p>
        )}
        {detail && <div onClick={close}>{detail}</div>}
      </div>
    </Layer>
  );
  if (thumb)
    return (
      <>
        <div
          className="thumb21"
          role="button"
          aria-label="Динамика портфеля"
          tabIndex={0}
          onClick={() => expand(true)}
          onKeyDown={(e) => {
            if (["Enter", " "].includes(e.key)) expand(true);
          }}
        >
          <svg viewBox="0 0 120 48" preserveAspectRatio="none">
            <path
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              d={sparkPath(shown)}
            />
          </svg>
        </div>
        {overlay}
      </>
    );
  if (home || port)
    return (
      <div
        className={
          "trend chron21 " + (home ? "wealth" : "wealth fund22 fund21")
        }
        data-id={"chart-" + family}
      >
        <div className="readout">
          <button
            className="capname"
            disabled={hidden}
            onClick={info ?? (() => expand(true))}
          >
            {title}
            {!hidden && (
              <span className="stamp" data-history={active && r.date !== last}>
                {active ? "На " : "· "}
                {date}
              </span>
            )}
          </button>
          <div aria-live="polite" className={"sum " + (isBig ? "long" : "")}>
            {hidden ? "•••••" : format(r.value)}
          </div>
          <button
            className={
              "delta homeDelta " + (!hidden && delta.diff < 0 ? "negative" : "")
            }
            aria-label="Выбрать период"
            onClick={() => expand(true)}
            disabled={hidden}
          >
            {!hidden && size > 1 && (
              <>
                {delta.diff !== 0 &&
                  (delta.diff < 0 ? (
                    <ArrowDownRight size={15} />
                  ) : (
                    <ArrowUpRight size={15} />
                  ))}
                {text}
              </>
            )}
            <span>
              {hidden
                ? "Суммы скрыты"
                : size < 2
                  ? "Нет предыдущих данных"
                  : family === "cash" && !active && !measured && t === 5
                    ? "с " + displayDate(first.date, false)
                    : subtitle}
            </span>
            {!hidden && <ChevronDown size={14} />}
          </button>
          {!hidden && expandIcon}
        </div>
        {hidden || data.length < 2 ? (
          <div className="empty22">
            {!hidden && (
              <button onClick={() => expand(true)}>
                Доступен только один срез
              </button>
            )}
          </div>
        ) : (
          chart
        )}
        {!hidden && (
          <>
            {dock ? (
              createPortal(
                <>
                  {active && controls}
                  {msg}
                </>,
                dock,
              )
            ) : (
              <>
                {active && controls}
                {msg}
              </>
            )}
            {overlay}
          </>
        )}
      </div>
    );
  return (
    <div className="instrument21">
      <div className="metric21" aria-live="polite">
        <small>
          {status} · {date}
        </small>
        <strong>{fmt(r.value)}</strong>
        <small>
          {size > 1
            ? text + " с " + displayDate(first.date, false)
            : "Нет истории для сравнения"}
        </small>
        {expandIcon}
      </div>
      {chart}
      {controls}
      {msg}
      {overlay}
    </div>
  );
}
function partsMissing(data: Observation[], kind: string) {
  return data.some(
    (v, i) =>
      i > 0 &&
      day(v.date) - day(data[i - 1].date) >
        (kind === "monthly" || kind === "forecast" ? 32 : 1),
  );
}
