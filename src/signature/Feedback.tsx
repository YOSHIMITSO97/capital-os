import { useEffect, useRef, useState } from "react";
import { openDB, type DBSchema } from "idb";
import { Download, MessageSquare, RefreshCw, X } from "lucide-react";
import { type Keys, type Box, id } from "../storage/cipher";
import { sanitizeCapture } from "../capture/parseCapture";

declare const __BUILD__: { version: string; sha: string; date: string };
const categories = [
  "Сообщить об ошибке",
  "Предложить улучшение",
  "Неудобный интерфейс",
  "Ошибка расчёта",
  "Отсутствующая функция",
];
const touch = { minHeight: 44, minWidth: 44 };
const pageSize = 5;
type Props = { keys: Keys; device: string; theme: string; screen: string };
type Note = {
  kind: "feedback-v1";
  category: string;
  text: string;
  screenshot?: string;
  voice?: string;
  context: {
    screen: string;
    version: string;
    device: string;
    viewport: string;
    theme: string;
    date: string;
  };
};

// The encrypted notes live on this device only. Never copy key wrappers
// out of the profile vault, or write this journal to the sync/backup path.
// Keep signed property order intact when masking and reinserting wrappers.
type Packet = Omit<Box, "master" | "rescue"> & { master: null; rescue: null };
interface NotesDB extends DBSchema {
  notes: { key: string; value: Packet };
}
function connect() {
  return openDB<NotesDB>("capital-feedback-local-v1", 1, {
    upgrade(db) {
      db.createObjectStore("notes");
    },
  });
}
function keyFor(box: { vault: string; date: string; change: string }) {
  return [box.vault, box.date, box.change].join("|");
}
async function append(keys: Keys, device: string, note: Note) {
  const box = await keys.save(note, 1, device);
  const db = await connect();
  try {
    await keys.verify(box);
    // insert-only. A racing tab or stale key cannot replace an existing note.
    await db.add("notes", { ...box, master: null, rescue: null }, keyFor(box));
  } finally {
    db.close();
  }
}
async function readPage(keys: Keys, device: string, page: number) {
  const marker = await keys.save({ kind: "feedback-context-v1" }, 1, device);
  const db = await connect();
  try {
    const prefix = marker.vault + "|";
    const list = await db.getAllKeys(
      "notes",
      IDBKeyRange.bound(prefix, prefix + "\uffff"),
    );
    const rows: { id: string; note: Note }[] = [];
    let inaccessible = 0;
    for (const key of list
      .reverse()
      .slice(page * pageSize, (page + 1) * pageSize)) {
      const packet = await db.get("notes", key);
      try {
        if (!packet || keyFor(packet) !== key || packet.refs || packet.chunks)
          throw Error();
        const note: Note = await keys.open({
          ...packet,
          master: marker.master,
          rescue: marker.rescue,
        });
        if (note?.kind !== "feedback-v1" || !categories.includes(note.category))
          throw Error();
        rows.push({ id: key, note });
      } catch {
        inaccessible++;
      }
    }
    await keys.verify(marker);
    return { rows, inaccessible, count: list.length };
  } finally {
    db.close();
  }
}
function context(screen: string, theme: string): Note["context"] {
  const { userAgent, maxTouchPoints } = navigator;
  const device = /iPhone|iPod/.test(userAgent)
    ? "iPhone"
    : /iPad/.test(userAgent) ||
        (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
      ? "iPad"
      : /Android/.test(userAgent)
        ? "Android"
        : "Компьютер или другое устройство";
  const version =
    typeof __BUILD__ === "undefined"
      ? "Локальная сборка"
      : __BUILD__.version + " · " + __BUILD__.sha.slice(0, 8);
  return {
    screen,
    theme,
    device,
    version,
    viewport: innerWidth + " × " + innerHeight,
    date: new Date().toISOString(),
  };
}
function asData(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(Error());
    reader.readAsDataURL(file);
  });
}
export async function imageData(file: File) {
  if (
    !file.size ||
    file.size > 12_000_000 ||
    !/^image\/(?:png|jpeg|webp|heic|heif)$/.test(file.type)
  )
    throw Error();
  const image = new Image();
  image.src = await asData(file);
  await image.decode();
  const canvas = document.createElement("canvas");
  const ratio = Math.min(
    1,
    1280 / Math.max(image.naturalWidth, image.naturalHeight),
  );
  canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error();
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const q of [0.84, 0.68, 0.5]) {
    const data = canvas.toDataURL("image/jpeg", q);
    if (data.startsWith("data:image/jpeg;base64,") && data.length <= 320_000)
      return data;
  }
  throw Error();
}
async function voiceData(file: File) {
  if (
    !file.size ||
    file.size > 160_000 ||
    !/^audio\/(?:mp4|mpeg|webm|ogg|aac|x-m4a|m4a)$/.test(file.type)
  )
    throw Error();
  return asData(file);
}
function exportOne(note: Note) {
  if (
    !window.confirm(
      "Сохранить незашифрованный файл JSON с текстом и вложениями этой записи? Предварительно проверьте, что в них нет личных данных.",
    )
  )
    return;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(note, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.download =
    "capital-feedback-" + note.context.date.slice(0, 10) + ".json";
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function Meta({ value }: { value: Note["context"] }) {
  return (
    <p className="quiet">
      {value.screen} · {value.version} · {value.device} · {value.viewport} ·{" "}
      {value.theme} · {new Date(value.date).toLocaleString("ru-RU")}
    </p>
  );
}
const sessions = new WeakMap<Keys, string>();
export function Feedback(props: Props) {
  // Remount even on a same-device profile switch, including a key rotation.
  if (!sessions.has(props.keys)) sessions.set(props.keys, id());
  return <Journal key={sessions.get(props.keys)} {...props} />;
}
type Action = "image" | "audio" | "save";
function Journal({ keys, device, theme, screen }: Props) {
  const [meta, setMeta] = useState(() => context(screen, theme));
  const [category, setCategory] = useState(categories[0]);
  const [text, setText] = useState("");
  const [image, setImage] = useState("");
  const [audio, setAudio] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [history, setHistory] =
    useState<Awaited<ReturnType<typeof readPage>>>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  useEffect(() => {
    let active = true;
    setHistory(undefined);
    setFailed(false);
    readPage(keys, device, page).then(
      (result) => {
        if (active) setHistory(result);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [keys, device, page, reload]);
  async function act(action: Action, file?: File) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (action === "image" && file) setImage(await imageData(file));
      if (action === "audio" && file) setAudio(await voiceData(file));
      if (action === "save") {
        const clean = sanitizeCapture(text.trim());
        if (clean !== text.trim()) {
          setText(clean);
          setError(
            "Текст обработан для защиты данных. Проверьте его и повторите сохранение.",
          );
          return;
        }
        if (!clean && !image && !audio) return;
        if (image.length + audio.length > 535000) {
          setError(
            "Вложения слишком велики. Сократите запись или прикрепите уменьшенный снимок.",
          );
          return;
        }
        await append(keys, device, {
          kind: "feedback-v1",
          context: meta,
          category,
          text: clean,
          screenshot: image || undefined,
          voice: audio || undefined,
        });
        setText("");
        setImage("");
        setAudio("");
        setMeta(context(screen, theme));
        setPage(0);
        setReload((n) => n + 1);
        setStatus("Запись сохранена на этом устройстве.");
      }
    } catch {
      setError(
        action === "save"
          ? "Не удалось сохранить запись. Проверьте доступ к профилю и свободное место на устройстве."
          : action === "image"
            ? "Не удалось подготовить снимок. Выберите меньший файл PNG или JPEG до 12 МБ."
            : "Выберите короткую аудиозаметку M4A, MP3, AAC, OGG или WebM до 160 КБ.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  function upload(action: "image" | "audio") {
    const visual = action === "image";
    const attached = visual ? image : audio;
    const title = visual ? "Снимок экрана" : "Голосовая заметка";
    return (
      <details>
        <summary style={{ ...touch, cursor: "pointer" }}>
          {title}
          {attached ? " · прикреплено" : ""}
        </summary>
        {!visual && (
          <p className="quiet">
            Выберите готовую аудиозапись до 160 КБ. Приложение не запрашивает
            доступ к микрофону.
          </p>
        )}
        <input
          aria-label={title}
          type="file"
          disabled={busy}
          style={{ width: "100%", minWidth: 0 }}
          accept={
            visual
              ? "image/png,image/jpeg,image/webp,image/heic,image/heif"
              : "audio/mp4,audio/x-m4a,audio/mpeg,audio/aac,audio/webm,audio/ogg"
          }
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void act(action, file);
          }}
        />
        {visual && image && (
          <img
            src={image}
            alt="Предпросмотр снимка"
            style={{ width: "100%", maxHeight: 280, objectFit: "contain" }}
          />
        )}
        {attached && (
          <button
            style={touch}
            disabled={busy}
            type="button"
            onClick={() => (visual ? setImage("") : setAudio(""))}
          >
            <X size={16} /> Убрать вложение
          </button>
        )}
      </details>
    );
  }
  return (
    <div className="sigForm" style={{ overflowWrap: "anywhere" }}>
      <form
        className="sigCard sigForm"
        onSubmit={(event) => {
          event.preventDefault();
          void act("save");
        }}
      >
        <label>
          Тема замечания
          <select
            disabled={busy}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            {categories.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        <label>
          Описание
          <textarea
            disabled={busy}
            rows={4}
            value={text}
            autoComplete="off"
            maxLength={4000}
            style={{ width: "100%", boxSizing: "border-box", fontSize: 16 }}
            placeholder="Опишите ситуацию или используйте диктовку клавиатуры"
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <p className="quiet">
          Уберите из текста и вложений суммы, реквизиты, имена и коды доступа.
          Записи хранятся зашифрованными только на этом устройстве. После смены
          ключей или очистки данных браузера они могут стать недоступны.
        </p>
        {upload("image")}
        {upload("audio")}
        <details>
          <summary style={{ ...touch, cursor: "pointer" }}>
            Диагностика без данных профиля
          </summary>
          <Meta value={meta} />
        </details>
        <button
          style={touch}
          type="submit"
          className="primary"
          disabled={busy || (!text.trim() && !image && !audio)}
        >
          <MessageSquare size={17} /> Сохранить замечание
        </button>
        {error && <p role="alert">{error}</p>}
        <div role="status">{busy ? "Обработка…" : status}</div>
      </form>
      <div className="sigCard sigForm">
        <div className="sigRow">
          <strong>
            Журнал замечаний{history ? " · " + history.count : ""}
          </strong>
          <button
            style={touch}
            aria-label="Обновить журнал"
            type="button"
            onClick={() => setReload((n) => n + 1)}
          >
            <RefreshCw size={17} />
          </button>
        </div>
        {failed ? (
          <p role="alert">
            Журнал недоступен. Проверьте доступ к локальному хранилищу.
          </p>
        ) : !history ? (
          <p role="status">Открываем журнал…</p>
        ) : (
          <>
            {!history.count && (
              <p className="quiet">Пока нет сохранённых замечаний.</p>
            )}
            {!!history.inaccessible && (
              <p role="alert">
                Не удалось открыть записей на этой странице —{" "}
                {history.inaccessible}. Возможно, изменились ключи доступа.
                Предыдущие записи сохранены без изменений.
              </p>
            )}
            {history.rows.map(({ id, note }) => (
              <details key={id}>
                <summary style={{ ...touch, cursor: "pointer" }}>
                  {note.category} ·{" "}
                  {new Date(note.context.date).toLocaleDateString("ru-RU")}
                </summary>
                <p style={{ whiteSpace: "pre-wrap" }}>{note.text}</p>
                <Meta value={note.context} />
                {note.screenshot && (
                  <img
                    src={note.screenshot}
                    alt="Прикреплённый снимок"
                    style={{
                      width: "100%",
                      maxHeight: 300,
                      objectFit: "contain",
                    }}
                  />
                )}
                {note.voice && <p>Голосовая заметка в составе экспорта</p>}
                <button
                  type="button"
                  style={touch}
                  onClick={() => exportOne(note)}
                >
                  <Download size={17} /> Экспорт записи
                </button>
              </details>
            ))}
            {(page > 0 || history.count > pageSize) && (
              <div className="sigRow">
                <button
                  type="button"
                  style={touch}
                  disabled={!page}
                  onClick={() => setPage((n) => n - 1)}
                >
                  Новее
                </button>
                <button
                  type="button"
                  style={touch}
                  disabled={(page + 1) * pageSize >= history.count}
                  onClick={() => setPage((n) => n + 1)}
                >
                  Ранее
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
