import { useState, useRef, useLayoutEffect, type CSSProperties } from "react";
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronRight,
  EyeOff,
  Image as ImageIcon,
  Pencil,
  X,
  CalendarDays,
  LockKeyhole,
} from "lucide-react";
import {
  goalProgress,
  type Goal,
  type Journal,
  type Balance,
} from "../core/journal";
import { dateLabel } from "../core/time";
import { rubles } from "../core/ledger";
import { GoalCheck } from "../ui/Finance";
import { art, photoURL, picture } from "./preferences";
import { coverFor, scenes, type Cover, type Scene } from "./appearance";

type Save = (
  j: Journal | (() => Promise<Journal>),
  done: (saved: Journal) => void,
) => void;
type Model = {
  journal: Journal;
  items: Map<string, Balance>;
  asOf: string;
  busy: boolean;
  save: Save;
};
const presets: Record<Scene, string> = {
  apartment: "light-home-interior",
  house: "light-home-interior",
  car: "light-premium-car",
  travel: "light-travel-city",
  freedom: "arctic-blue-512",
  reserve: "midnight-capital-512",
  capital: "aurora-512",
  business: "graphite-512",
  education: "royal-indigo-512",
  personal: "ocean-glass-512",
};
const objects: Partial<Record<Scene, string>> = {
  freedom: "wallet",
  reserve: "safe",
  capital: "investments",
  business: "bonds",
  education: "calendar",
  personal: "bank-cards",
};
function coverStyle(c: Cover, image?: string, shared = false): CSSProperties {
  const pos = c.x + "% " + c.y + "%";
  return {
    backgroundImage:
      shared && !(c.usePhoto && image)
        ? "var(--scene-" + c.scene + ")"
        : 'url("' + ((c.usePhoto && image) || art(presets[c.scene])) + '")',
    backgroundPosition: pos,
    "--scene-origin": pos,
    "--scale": c.zoom,
    "--shade": c.dim / 100,
  } as CSSProperties;
}
function ObjectArt({
  cover,
  src,
  enabled,
}: {
  cover: Cover;
  src?: string;
  enabled?: boolean;
}) {
  const illustration = objects[cover.scene];
  return enabled !== false && illustration && !(src && cover.usePhoto) ? (
    <img
      alt=""
      className="scene-object"
      loading="lazy"
      decoding="async"
      src={art("v22-" + illustration)}
    />
  ) : null;
}
function progressPercent(saved: number, target: number) {
  return Math.min(
    100,
    Math.max(0, Number((BigInt(saved) * 100n) / BigInt(target))),
  );
}
function withCover(j: Journal, id: string, cover: Cover, src?: string) {
  const prefs = j.signature;
  return {
    ...j,
    signature: {
      ...prefs,
      covers: { ...prefs?.covers, [id]: cover },
      ...(src ? { goals: { ...prefs?.goals, [id]: src } } : {}),
    },
  };
}

export function GoalGallery({
  journal: j,
  items,
  asOf,
  save,
  busy,
  hidden,
  full,
  show,
  open,
}: Model & {
  hidden: boolean;
  full: boolean;
  show: () => void;
  open: (goal: Goal, trigger: HTMLElement) => void;
}) {
  const prefs = j.signature;
  const list = full ? j.goals : j.goals.slice(0, 2);
  // One CSS image value per system scene instead of parsing identical
  // embedded image URLs on every card. Never inherit a private photograph.
  const surfaces: Record<string, string> = {};
  if (full && !hidden)
    for (const g of list) {
      const { scene } = coverFor(g.name, prefs?.covers?.[g.id]);
      surfaces["--scene-" + scene] ??= 'url("' + art(presets[scene]) + '")';
    }
  return (
    <section>
      <button className="h05" onClick={show}>
        Финансовые цели <ChevronRight size={16} />
      </button>
      <div
        className={full ? "goals05" : "duo"}
        style={full && !hidden ? surfaces : undefined}
      >
        {list.length ? (
          list.map((g) => {
            if (hidden)
              return (
                <div key={"private:" + g.id} className="goal05 protected58">
                  <button onClick={show}>
                    <strong>Цель</strong>
                    <small>Данные скрыты</small>
                  </button>
                </div>
              );
            const { saved } = goalProgress(g, items, asOf);
            const cover = coverFor(g.name, prefs?.covers?.[g.id]),
              src = photoURL(prefs?.goals?.[g.id]);
            const n = progressPercent(saved, g.target);
            return (
              <div
                key={"scene:" + g.id}
                className="goal05 scene58"
                style={coverStyle(cover, src, full)}
              >
                <ObjectArt
                  cover={cover}
                  src={src}
                  enabled={prefs?.illustrations}
                />
                <button
                  className="open58"
                  onClick={(e) => open(g, e.currentTarget)}
                >
                  <strong>{g.name}</strong>
                  <span>{n}%</span>
                  <small>
                    {rubles(saved)} из {rubles(g.target)}
                  </small>
                  <progress
                    aria-label="Прогресс накоплений"
                    max="100"
                    value={n}
                  />
                </button>
                {full && (
                  <label aria-label="Заменить фотографию">
                    <Camera size={19} />
                    <input
                      aria-label="Фотография цели"
                      type="file"
                      accept="image/*"
                      disabled={busy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        // Reserve the existing journal writer before decoding, as in Capture.
                        save(
                          async () => {
                            const bytes = await picture(file, 900);
                            return withCover(
                              j,
                              g.id,
                              { ...coverFor(g.name), scene: cover.scene },
                              bytes,
                            );
                          },
                          () => {},
                        );
                      }}
                    />
                  </label>
                )}
              </div>
            );
          })
        ) : (
          <button className="sigCard link05" onClick={show}>
            Создать цель
          </button>
        )}
      </div>
    </section>
  );
}

export function GoalScene({
  journal: j,
  goal: g,
  items,
  asOf,
  busy,
  save,
  back,
  mask,
  edit,
  lock,
  warning,
}: Model & {
  goal: Goal;
  back: () => void;
  mask: () => void;
  edit: () => void;
  lock: () => void;
  warning: React.ReactNode;
}) {
  const prefs = j.signature;
  const original = coverFor(g.name, prefs?.covers?.[g.id]);
  const [draft, setDraft] = useState<Cover | null>(null);
  const [preview, setPreview] = useState<string>();
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const fileVersion = useRef(0);
  const returnRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    returnRef.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return () => {
      fileVersion.current++;
    };
  }, []);
  const cover = draft ?? original;
  const src = preview || photoURL(prefs?.goals?.[g.id]);
  const patch = (change: Partial<Cover>) => setDraft({ ...cover, ...change });
  const done = () => {
    fileVersion.current++;
    setDraft(null);
    setPreview(undefined);
    setLoading(false);
    setMessage("");
    window.scrollTo(0, 0);
  };
  const { saved, pace, status, months, first } = goalProgress(g, items, asOf);
  const pct = progressPercent(saved, g.target);
  const left = Math.max(0, g.target - saved);
  return (
    <div className="goal-detail58">
      <div className="hero58 scene58" style={coverStyle(cover, src)}>
        <ObjectArt cover={cover} src={src} enabled={prefs?.illustrations} />
        <div className="scene-bar58">
          <button ref={returnRef} aria-label="Назад к целям" onClick={back}>
            <ArrowLeft size={20} />
          </button>
          <span>Финансовая цель</span>
          <button aria-label="Заблокировать" onClick={lock}>
            <LockKeyhole size={18} />
          </button>
          <button aria-label="Скрыть суммы" onClick={mask}>
            <EyeOff size={20} />
          </button>
        </div>
        <div className="scene-facts58">
          <h1>{g.name}</h1>
          <strong>{rubles(saved)}</strong>
          <span>из {rubles(g.target)}</span>
          <progress aria-label="Прогресс накоплений" max="100" value={pct} />
          <div>
            <CalendarDays size={15} /> До {dateLabel(g.due)} <b>{pct}%</b>
          </div>
        </div>
      </div>
      <div className="deck05">
        {warning}
        {draft ? (
          <section
            className="sigForm sigCard cover58"
            aria-label="Обложка цели"
          >
            <div className="sigRow">
              <h2>Обложка цели</h2>
              <button aria-label="Отменить настройку" onClick={done}>
                <X size={20} />
              </button>
            </div>
            <label>
              Сюжет
              <select
                value={cover.usePhoto && src ? "photo" : cover.scene}
                onChange={(e) =>
                  patch(
                    e.target.value === "photo"
                      ? { usePhoto: true }
                      : { scene: e.target.value as Scene, usePhoto: false },
                  )
                }
              >
                {src && <option value="photo">Моя фотография</option>}
                {Object.entries(scenes).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="custom-file58">
              <Camera size={18} /> Загрузить фотографию
              <input
                type="file"
                accept="image/*"
                disabled={busy || loading}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  const key = ++fileVersion.current;
                  setLoading(true);
                  setMessage("");
                  try {
                    const url = await picture(file, 900);
                    if (key === fileVersion.current) {
                      setPreview(url);
                      setDraft((old) => ({
                        ...coverFor(g.name),
                        scene: old?.scene ?? original.scene,
                      }));
                    }
                  } catch {
                    if (key === fileVersion.current)
                      setMessage("Выберите другое изображение");
                  } finally {
                    if (key === fileVersion.current) setLoading(false);
                  }
                }}
              />
            </label>
            {(
              [
                ["zoom", "Масштаб"],
                ["x", "По горизонтали"],
                ["y", "По вертикали"],
                ["dim", "Затемнение"],
              ] as const
            ).map(([k, label]) => (
              <label key={k}>
                {label}
                <output>
                  {k === "zoom" ? cover[k].toFixed(1) + "×" : cover[k] + "%"}
                </output>
                <input
                  aria-label={label}
                  type="range"
                  min={k === "zoom" ? 1 : 0}
                  max={k === "zoom" ? 3 : 100}
                  step={k === "zoom" ? 0.1 : 1}
                  value={cover[k]}
                  onChange={(e) => patch({ [k]: Number(e.target.value) })}
                />
              </label>
            ))}
            {message && <p role="alert">{message}</p>}
            <button
              className="primary"
              disabled={busy || loading}
              onClick={() => save(withCover(j, g.id, cover, preview), done)}
            >
              <Check size={17} /> Сохранить обложку
            </button>
            <button onClick={done}>Отмена</button>
            {(prefs?.covers?.[g.id] || prefs?.goals?.[g.id]) && (
              <button
                type="button"
                disabled={busy || loading}
                onClick={() => {
                  if (
                    !window.confirm(
                      "Сбросить обложку? Сохранённое фото этой цели и настройки кадра будут удалены из журнала.",
                    )
                  )
                    return;
                  const covers = { ...prefs?.covers },
                    goals = { ...prefs?.goals };
                  delete covers[g.id];
                  delete goals[g.id];
                  save({ ...j, signature: { ...prefs, covers, goals } }, done);
                }}
              >
                Сбросить обложку
              </button>
            )}
          </section>
        ) : (
          <>
            <div className="duo goal-tools58">
              <button className="sigCard" onClick={edit}>
                <Pencil size={18} /> Изменить цель
              </button>
              <button className="sigCard" onClick={() => setDraft(original)}>
                <ImageIcon size={18} /> Обложка
              </button>
            </div>
            <article className="sigCard goal-summary58">
              <small>{status}</small>
              <h2>Осталось накопить</h2>
              <strong>{rubles(left)}</strong>
              {first && (
                <div className="duo">
                  <div>
                    <small>В месяц</small>
                    <b>{rubles(pace)}</b>
                  </div>
                  <div>
                    <small>Число взносов</small>
                    <b>{months}</b>
                  </div>
                </div>
              )}
              <small>
                {g.linked
                  ? "По остатку · " + items.get(g.linked)?.name
                  : "Прогресс отмечается вручную. Денежные средства остаются на счёте."}
              </small>
            </article>
            {!!left && (
              <div className="sigCard goal-check58">
                <GoalCheck goal={g} items={items} asOf={asOf} />
              </div>
            )}
            <button className="sigCard link05" onClick={back}>
              <span>К списку целей</span>
              <ChevronRight size={18} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
