import { useMemo, useState } from "react";
import { project, type Journal } from "../core/journal";
import { rubles } from "../core/ledger";
import { dateLabel } from "../core/time";

const periods = ["День", "7 дней", "30 дней", "Год"];
export function baseline(end: string, index: number) {
  const d = new Date(end + "T00:00:00Z");
  if (index === 3) {
    const month = d.getUTCMonth();
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    if (d.getUTCMonth() !== month) d.setUTCDate(0);
  } else d.setUTCDate(d.getUTCDate() - [1, 7, 30][index]);
  return d.toISOString().slice(0, 10);
}
export function difference(base: number | null, value: number) {
  if (base === null) return "Нет данных";
  const d = value - base;
  if (!Number.isSafeInteger(d)) return "Вне диапазона";
  const sign = d > 0 ? "+" : "";
  return (
    sign +
    rubles(d) +
    (base > 0
      ? " · " +
        sign +
        ((100 * d) / base).toLocaleString("ru-RU", {
          maximumFractionDigits: 2,
        }) +
        "%"
      : "")
  );
}
export function CapitalTrend({
  j,
  end,
  value,
}: {
  j: Journal;
  end: string;
  value: number;
}) {
  const [range, set] = useState(2);
  const [cursor, pick] = useState<number | null>(null);
  const { summary, points } = useMemo(() => {
    const first = j.items.reduce((v, p) => (p.date < v ? p.date : v), end);
    const cache = new Map<string, number>([[end, value]]);
    function at(date: string) {
      if (date < first) return null;
      if (!cache.has(date))
        cache.set(date, project(j, date.slice(0, 7), date).wealth);
      return cache.get(date)!;
    }
    const starts = periods.map((_, i) => baseline(end, i));
    const summary = starts.map((d) => difference(at(d), value));
    const start = starts[range] < first ? first : starts[range];
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000);
    const steps = Math.min(12, days);
    const points = Array.from({ length: steps + 1 }, (_, i) => {
      const date = new Date(
        Date.parse(start) + 86400000 * Math.round((days * i) / (steps || 1)),
      )
        .toISOString()
        .slice(0, 10);
      return { date, n: at(date)! };
    });
    return { summary, points };
  }, [j, end, value, range]);
  const last = points.length - 1,
    index = cursor ?? last;
  const hi = Math.max(...points.map((p) => p.n)),
    lo = Math.min(...points.map((p) => p.n));
  const x = (i: number) => (last ? 6 + (308 * i) / last : 160),
    y = (n: number) => (hi === lo ? 55 : 100 - (90 * (n - lo)) / (hi - lo));
  const line = points.map((p, i) => x(i) + "," + y(p.n)).join(" ");
  const point = points[index];
  function move(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    pick(
      Math.max(
        0,
        Math.min(
          last,
          Math.round(
            ((((e.clientX - r.left) / r.width) * 320 - 6) * last) / 308,
          ),
        ),
      ),
    );
  }
  return (
    <div className="capitalTrend">
      <div className="plot">
        <small>
          Чистый капитал · {index === last ? "сейчас" : dateLabel(point.date)}
        </small>
        <strong>{rubles(point.n)}</strong>
        <div>
          {difference(points[0].n, point.n)} · с {dateLabel(points[0].date)}
        </div>
        {last > 0 ? (
          <svg
            viewBox="0 0 320 110"
            role="slider"
            aria-label="История капитала"
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={index}
            aria-valuetext={dateLabel(point.date) + " " + rubles(point.n)}
            tabIndex={0}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              move(e);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
            }}
            onPointerCancel={() => pick(null)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") pick(Math.max(0, index - 1));
              if (e.key === "ArrowRight") pick(Math.min(last, index + 1));
              if (e.key === "End") pick(null);
              if (e.key === "Home") pick(0);
            }}
          >
            <defs>
              <linearGradient id="tint" x2="0" y2="1">
                <stop stopColor="#73e4ff" stopOpacity=".4" />
                <stop offset="1" stopColor="#73e4ff" stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon fill="url(#tint)" points={"6,110 " + line + " 314,110"} />
            <polyline
              stroke="#97eeff"
              strokeWidth="2.5"
              strokeLinejoin="round"
              fill="none"
              points={line}
            />
            <path
              d={"M" + x(index) + " 0v110"}
              stroke="#ffffff85"
              strokeDasharray="3 3"
            />
            {points.map((p, i) => (
              <circle
                key={p.date}
                cx={x(i)}
                cy={y(p.n)}
                r={i === index ? 5 : 2.5}
                fill={i === index ? "white" : "#163884"}
                stroke="#97eeff"
                strokeWidth="2"
              />
            ))}
          </svg>
        ) : (
          <p>История появится со второго дня учёта</p>
        )}
        {last > 0 && (
          <div className="row">
            <small>{dateLabel(points[0].date)}</small>
            <button onClick={() => pick(null)}>Сегодня</button>
          </div>
        )}
      </div>
      <div className="windows">
        {periods.map((text, i) => (
          <button
            key={text}
            aria-pressed={i === range}
            onClick={() => {
              set(i);
              pick(null);
            }}
          >
            {text}
            <b>{summary[i].split(" · ")[0]}</b>
            {summary[i].split(" · ")[1]}
          </button>
        ))}
      </div>
    </div>
  );
}
