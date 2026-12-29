import { useEffect, useRef, useState } from "react";
import { parseCapture, sanitizeCapture, type Candidate } from "./parseCapture";
import {
  CaptureFileError,
  ReaderSession,
  checkedLength,
  check,
  documentText,
  fileBytes,
  kindOf,
  rasterCanvas,
} from "./localDocuments";
import {
  columnNames,
  csvRows,
  gridOf,
  parseGrid,
  xlsxRows,
  type Col,
  type Grid,
} from "./statements";
import { useDraft } from "../storage/drafts";
import "./captureDocs.css";

type Data = { source: string; text: string; candidates: Candidate[] };
type Props = {
  today: string;
  onData: (items: Data[]) => unknown;
  templates?: Record<string, string>;
  onTemplate?: (key: string, value: string) => unknown;
};
type Doc = {
  id: number;
  file?: File;
  label: string;
  state: "wait" | "reading" | "ok" | "error" | "duplicate";
  info: string;
  hash?: string;
  ocr?: boolean;
  pasted?: boolean;
  grid?: Grid;
  template?: string;
  text?: string;
};
const firstChoice =
  "image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif";
const maxRows = 500;
const tooLarge =
  "До 500 записей за один раз. Разделите выписку или исключите часть документов.";
const hash = async (bytes: Uint8Array<ArrayBuffer>) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const message = (error: unknown) =>
  error instanceof CaptureFileError
    ? error.message
    : "Документ не удалось прочитать. Проверьте формат и повторите попытку.";

async function readFile(
  file: File,
  b: Uint8Array<ArrayBuffer>,
  session: ReaderSession,
  stage: (text: string) => void,
  templates: Record<string, string>,
) {
  const kind = kindOf(file);
  let text = "",
    ocr = false,
    grid: Grid | undefined;
  if (kind === "Фото") {
    text = await session.photo(file, b, stage);
    ocr = true;
  } else if (kind === "PDF") {
    const pdf = await session.pdf(b, stage);
    text = pdf.text;
    ocr = pdf.ocr;
  } else if (kind === "XLSX") {
    const sheet = xlsxRows(b);
    grid = gridOf(sheet.rows, true, sheet.is1904);
  } else {
    text = documentText(b);
    if (kind === "CSV") grid = gridOf(csvRows(text));
  }
  if (
    !grid &&
    !ocr &&
    (kind === "PDF" || kind === "Текст") &&
    text.includes("\t")
  ) {
    const candidate = gridOf(csvRows(text));
    if (candidate && candidate.map.filter((c) => c !== "skip").length >= 2)
      grid = candidate;
  }
  if (grid) {
    if (grid.rows.length > maxRows) throw new CaptureFileError(tooLarge);
    const template = await hash(
      new TextEncoder().encode(JSON.stringify(grid.headers)),
    );
    const mapping = templates[template]?.split(",");
    const custom =
      mapping?.length === grid.headers.length &&
      mapping.every((c) => Object.hasOwn(columnNames, c));
    if (custom) grid.map = mapping as Col[];
    return {
      grid,
      template,
      info:
        "Строк в таблице · " +
        grid.rows.length +
        (custom ? " · ваш шаблон" : ""),
    };
  }
  if (kind === "CSV" || kind === "XLSX")
    throw new CaptureFileError(
      "Нужны названия столбцов в первой строке и хотя бы одна строка данных.",
    );
  return {
    text: checkedLength(sanitizeCapture(text)),
    ocr,
    info: ocr ? "Распознано · проверьте цифры и даты" : "Текст извлечён",
  };
}

function prepare(doc: Doc, today: string): Data {
  const { grid, ocr } = doc;
  const source = doc.label + (doc.pasted ? " · вставка" : ocr ? " · OCR" : "");
  const candidates = grid
    ? parseGrid(grid, today)
    : parseCapture(checkedLength(sanitizeCapture(doc.text || "")), today);
  // A currency caption can be a separate OCR line on a single-instrument screenshot.
  // Never apply it to multiple positions or across a multi-page statement.
  if (ocr && doc.label.startsWith("Фото") && candidates.length === 2) {
    const [position, caption] = candidates;
    if (
      ["buy", "sell", "asset"].includes(position.kind) &&
      !position.currency &&
      caption.kind === "other" &&
      caption.currency &&
      /^валюта\s*:?\s*[a-z]{3}$/i.test(caption.snippet.trim())
    ) {
      position.currency = caption.currency;
      position.snippet += " | " + caption.snippet;
      candidates.pop();
    }
  }
  if (!candidates.length)
    throw new CaptureFileError(source + " · уточните текст.");
  if (ocr)
    for (const c of candidates)
      c.issues.push(
        "Сверьте с оригиналом. Цифры, даты и знаки могли распознаться неверно.",
      );
  return {
    source,
    text: grid
      ? candidates.map((c) => c.snippet).join("\n")
      : sanitizeCapture(doc.text || ""),
    candidates,
  };
}

// Never embed a user PDF/HTML or navigate to a blob URL. Decode a single validated photo.
function ImagePreview({ file }: { file: File }) {
  const node = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const job = new AbortController(),
      parent = node.current;
    let preview: HTMLCanvasElement | undefined;
    void fileBytes(file)
      .then((b) => rasterCanvas(file, b, job.signal))
      .then((canvas) => {
        if (!job.signal.aborted) {
          preview = canvas;
          canvas.setAttribute("aria-label", "Выбранный снимок");
          canvas.style.width = "100%";
          canvas.style.height = "auto";
          parent?.replaceChildren(canvas);
        }
      })
      .catch(() => {
        if (!job.signal.aborted) setError(true);
      });
    return () => {
      job.abort();
      if (preview) preview.width = preview.height = 1;
      parent?.replaceChildren();
    };
  }, [file]);
  return <div ref={node}>{error ? "Предпросмотр недоступен." : null}</div>;
}

// Only material already extracted for review enters a local, sealed draft.
// An interrupted read has to be retried with the original on this device.
function draftDocument({
  id,
  state,
  label,
  hash,
  grid,
  text,
  template,
  ocr,
  pasted,
}: Doc): Doc {
  const complete = state === "ok" || state === "duplicate";
  const sanitized = grid && {
    ...grid,
    headers: grid.headers.map((v, i) =>
      grid.map[i] === "skip" ? "[скрыто]" : sanitizeCapture(v),
    ),
    rows: grid.rows.map((row) =>
      grid.headers.map((_, i) =>
        grid.map[i] === "skip" ? "" : sanitizeCapture(row[i] || ""),
      ),
    ),
  };
  return {
    id,
    label,
    hash: complete ? hash : undefined,
    state: complete ? state : "error",
    info:
      state === "duplicate"
        ? "Повтор. Пропущен."
        : complete
          ? "Из черновика · сверьте распознанные данные"
          : "Выберите оригинал заново и исключите эту строку.",
    grid: sanitized,
    template,
    ocr,
    pasted,
    text: text && sanitizeCapture(text),
  };
}
// Source files and previews are ephemeral. Only selected, redacted records enter review.
// No reading or writing to localStorage, no sending financial data to an external parser.
export function CaptureFiles({ today, onData, templates, onTemplate }: Props) {
  const input = useRef<HTMLInputElement>(null),
    camera = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const { initial, updateDraft, clearDraft } = useDraft<Doc[]>("files");
  const files = useRef<Doc[]>(initial || []),
    seq = useRef(Math.max(0, ...(initial || []).map((d) => d.id))),
    sessionMap = useRef<Record<string, string>>({});
  const [list, setList] = useState<Doc[]>(initial || []),
    [status, setStatus] = useState(""),
    [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false),
    [preview, show] = useState<number | null>(null);
  const disabled = busy || saving;
  const ok = list.filter((d) => d.state === "ok");
  const waiting = list.filter((d) => d.state === "wait");
  const done =
    list.length -
    list.filter((d) => d.state === "wait" || d.state === "reading").length;
  const replace = (docs: Doc[]) => {
    files.current = docs;
    setList(docs);
    if (!docs.length) clearDraft();
    else if (!docs.some((d) => d.state === "reading"))
      updateDraft(docs.map(draftDocument));
  };
  const patch = (id: number, part: Partial<Doc>) =>
    replace(files.current.map((d) => (d.id === id ? { ...d, ...part } : d)));
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  async function run(ids: number[]) {
    if (controller.current || !ids.length) return;
    const job = (controller.current = new AbortController()),
      { signal } = job;
    const reader = new ReaderSession(signal);
    setBusy(true);
    setStatus("");
    try {
      // One source, bitmap, PDF page and OCR worker at a time.
      for (const id of ids) {
        const src = files.current.find((d) => d.id === id);
        if (!src?.file || signal.aborted) break;
        const update = (info: string) => {
          if (!signal.aborted) patch(id, { info });
        };
        patch(id, {
          state: "reading",
          info: "Чтение",
          hash: undefined,
          text: undefined,
          ocr: false,
          pasted: false,
          grid: undefined,
        });
        try {
          const bytes = await fileBytes(src.file);
          check(signal);
          const key = await hash(bytes);
          check(signal);
          const prior = files.current.find(
            (d) => (d.state === "ok" || d.state === "error") && d.hash === key,
          );
          if (prior) {
            patch(id, {
              state: "duplicate",
              info: "Повтор · " + prior.label + ". Пропущен.",
            });
            continue;
          }
          patch(id, { hash: key });
          const result = await readFile(src.file, bytes, reader, update, {
            ...templates,
            ...sessionMap.current,
          });
          check(signal);
          patch(id, { ...result, state: "ok", hash: key });
        } catch (e) {
          if (signal.aborted) {
            patch(id, { state: "wait", info: "Остановлено" });
            break;
          }
          patch(id, { state: "error", info: message(e) });
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally {
      reader.close();
      controller.current = null;
      setBusy(false);
    }
  }
  function add(selection: FileList | null) {
    if (!selection?.length || controller.current) return;
    if (selection.length + files.current.length > 40) {
      setStatus("До 40 файлов в пакете. Уменьшите выбор.");
      return;
    }
    const selected: Doc[] = Array.from(selection, (file) => {
      const id = ++seq.current;
      let format = "Файл";
      try {
        format = kindOf(file);
      } catch {
        /* Explain in the queue. */
      }
      return {
        id,
        file,
        label: format + " " + id,
        state: "wait",
        info: "В очереди",
      };
    });
    replace([...files.current, ...selected]);
    void run(selected.map((d) => d.id));
  }
  async function submit() {
    if (disabled || !ok.length) return;
    setSaving(true);
    setStatus("");
    try {
      const data: Data[] = [];
      let count = 0;
      for (const row of ok) {
        const item = prepare(row, today);
        count += item.candidates.length;
        if (count > maxRows) throw new CaptureFileError(tooLarge);
        data.push(item);
      }
      if ((await onData(data)) === false) return;
      replace([]);
      setStatus("Документы переданы на проверку.");
    } catch (e) {
      setStatus(
        e instanceof CaptureFileError
          ? e.message
          : "Не удалось перейти к проверке. Исходные файлы доступны до закрытия окна.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function remember(d: Doc) {
    if (!d.grid || !d.template) return;
    const mapping = d.grid.map.join(",");
    try {
      parseGrid(d.grid, today);
      if (onTemplate) await onTemplate(d.template, mapping);
      sessionMap.current[d.template] = mapping;
      setStatus(
        onTemplate
          ? "Шаблон будет сохранён вместе с импортом или черновиком."
          : "Шаблон будет действовать до закрытия окна.",
      );
    } catch (e) {
      setStatus(
        e instanceof CaptureFileError
          ? e.message
          : "Не удалось сохранить шаблон.",
      );
    }
  }

  return (
    <section className="capDocs" aria-label="Снимки и документы">
      <input
        ref={input}
        hidden
        type="file"
        multiple
        data-testid="capture-files"
        accept={firstChoice + ",.pdf,.xlsx,.csv,.tsv,.txt"}
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={camera}
        hidden
        type="file"
        capture="environment"
        accept="image/*"
        onChange={(e) => {
          add(e.target.files);
          e.target.value = "";
        }}
      />
      <div className="cdActions">
        <button
          type="button"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          Снимки и файлы
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => camera.current?.click()}
        >
          Камера
        </button>
      </div>
      <p>
        До 40 файлов по 18 МБ · PDF до 30 страниц, XLSX, CSV, TXT и фото.
        Обработка на устройстве. После закрытия окна оригиналы нужно выбрать
        заново.
      </p>
      <p>
        Перед загрузкой закройте пароли, коды и полные номера карт.
        Распознавание фото зависит от браузера.
      </p>
      {list.length > 0 && (
        <>
          <div role="status">
            Обработано {done} из {list.length} · готово {ok.length}
          </div>
          <progress
            max={list.length}
            value={done}
            aria-label="Распознавание документов"
          />
          {busy && (
            <button type="button" onClick={() => controller.current?.abort()}>
              Остановить обработку
            </button>
          )}
          {!disabled && waiting.length > 0 && (
            <button
              type="button"
              onClick={() => void run(waiting.map((d) => d.id))}
            >
              Продолжить
            </button>
          )}
          <div className="cdQueue">
            {list.map((d) => {
              const grid = d.grid;
              return (
                <article key={d.id} data-state={d.state}>
                  <strong>{d.label}</strong>
                  <p>{d.info}</p>
                  {!disabled && d.file && d.label.startsWith("Фото") && (
                    <>
                      <button
                        type="button"
                        aria-expanded={preview === d.id}
                        onClick={() => show(preview === d.id ? null : d.id)}
                      >
                        {preview === d.id
                          ? "Скрыть снимок"
                          : "Посмотреть снимок"}
                      </button>
                      {preview === d.id && <ImagePreview file={d.file} />}
                    </>
                  )}
                  {!disabled &&
                    d.state === "error" &&
                    /^(Фото|PDF)/.test(d.label) && (
                      <div>
                        Скопируйте текст в «Фото» или из PDF и вставьте сюда
                        <textarea
                          aria-label={"Текст из источника " + d.label}
                          rows={3}
                          spellCheck={false}
                          autoCorrect="off"
                          value={d.text || ""}
                          onChange={(e) =>
                            patch(d.id, { text: e.target.value })
                          }
                        />
                        <button
                          disabled={!d.text?.trim()}
                          onClick={() =>
                            patch(d.id, {
                              state: "ok",
                              info: "Текст добавлен вручную. Сверьте с источником.",
                              text: sanitizeCapture(d.text || ""),
                              ocr: true,
                              pasted: true,
                            })
                          }
                        >
                          Использовать текст
                        </button>
                      </div>
                    )}
                  {d.state === "ok" &&
                    (grid ? (
                      <details>
                        <summary>Столбцы и первая строка</summary>
                        {grid.headers.map((h, i) => (
                          <label key={i}>
                            <span>{h || "Столбец " + (i + 1)}</span>
                            <select
                              value={grid.map[i]}
                              disabled={disabled || h.includes("[скрыто]")}
                              onChange={(e) =>
                                patch(d.id, {
                                  grid: {
                                    ...grid,
                                    map: grid.map.map((c, j) =>
                                      i === j ? (e.target.value as Col) : c,
                                    ),
                                  },
                                })
                              }
                            >
                              {Object.entries(columnNames).map(([v, n]) => (
                                <option key={v} value={v}>
                                  {n}
                                </option>
                              ))}
                            </select>
                            {grid.map[i] !== "skip" && (
                              <small>
                                {sanitizeCapture(grid.rows[0][i] || "—")}
                              </small>
                            )}
                          </label>
                        ))}
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => void remember(d)}
                        >
                          Запомнить столбцы
                        </button>
                      </details>
                    ) : (
                      <details>
                        <summary>Проверить извлечённый текст</summary>
                        <textarea
                          aria-label={"Текст · " + d.label}
                          disabled={disabled}
                          rows={5}
                          autoCorrect="off"
                          autoComplete="off"
                          spellCheck={false}
                          value={d.text}
                          onChange={(e) =>
                            patch(d.id, { text: e.target.value })
                          }
                        />
                      </details>
                    ))}
                  <div className="cdActions">
                    <button
                      type="button"
                      disabled={disabled || !d.file}
                      onClick={() => void run([d.id])}
                    >
                      Повторить
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        replace(files.current.filter((r) => r.id !== d.id));
                        setStatus("");
                      }}
                    >
                      Исключить
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          {list.some((d) => d.state === "error") && (
            <p>Исправьте ошибки или исключите непрочитанные файлы.</p>
          )}
          <button
            className="cdNext"
            type="button"
            disabled={
              disabled ||
              !ok.length ||
              !!waiting.length ||
              list.some((d) => d.state === "error")
            }
            onClick={() => void submit()}
          >
            Проверить документы · {ok.length}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              replace([]);
              setStatus("");
            }}
          >
            Отменить пакет
          </button>
        </>
      )}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
