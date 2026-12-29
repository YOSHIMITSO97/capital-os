/// <reference types="vite/client" />
import type { Worker as OcrWorker } from "tesseract.js";
import core from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import simdCore from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";
import worker from "tesseract.js/dist/worker.min.js?url";
import rus from "@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz?url";
import eng from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

// No imported file names or document contents in exception messages.
export class CaptureFileError extends Error {}
type Progress = (stage: string) => void;
const MAX_FILE = 18 * 1024 * 1024;
export const MAX_CHARS = 125000;
export function checkedLength(text: string) {
  if (text.length > MAX_CHARS)
    throw new CaptureFileError(
      "Слишком много строк. Разделите документ на несколько частей.",
    );
  if (!text.trim())
    throw new CaptureFileError(
      "Текст не найден. Проверьте качество изображения или вставьте текст.",
    );
  return text;
}
const abort = () => new DOMException("Отменено", "AbortError");
export function check(signal: AbortSignal) {
  if (signal.aborted) throw abort();
}
export async function fileBytes(file: File) {
  if (!file.size || file.size > MAX_FILE)
    throw new CaptureFileError("Один непустой файл может занимать до 18 МБ.");
  return new Uint8Array(await file.arrayBuffer());
}
function sameOrigin(path: string) {
  const local = new URL(path, location.href);
  if (local.origin !== location.origin)
    throw new CaptureFileError(
      "Ресурс распознавания должен находиться на этом же сайте.",
    );
  return local;
}
const cleanText = (str: string) =>
  str
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
      "",
    )
    .trim();
export function documentText(bytes: Uint8Array) {
  if (bytes.length > MAX_CHARS * 4)
    throw new CaptureFileError("Разделите выписку на части.");
  const bom =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : "utf-8";
  let str: string;
  try {
    str = new TextDecoder(bom, { fatal: true }).decode(bytes);
  } catch {
    str = new TextDecoder("windows-1251").decode(bytes);
  }
  if (str.includes("\u0000") || /<html|<script|<iframe|<!doctype/i.test(str))
    throw new CaptureFileError("Нужен обычный текст, CSV или файл XLSX.");
  return checkedLength(cleanText(str));
}
export type DocumentKind = "Фото" | "PDF" | "XLSX" | "CSV" | "Текст";
export function kindOf(file: File): DocumentKind {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (
    ["png", "jpg", "jpeg", "webp", "heic", "heif"].includes(ext) ||
    /^image\/(?:png|jpeg|webp|heic|heif)$/.test(file.type)
  )
    return "Фото";
  if (ext === "pdf" || file.type === "application/pdf") return "PDF";
  if (ext === "xlsx") return "XLSX";
  if (["csv", "tsv"].includes(ext)) return "CSV";
  if (ext === "txt" || file.type === "text/plain") return "Текст";
  throw new CaptureFileError(
    "Откройте PNG, JPEG, WebP, HEIC, PDF, XLSX, CSV или TXT. Старую таблицу XLS сначала сохраните как XLSX.",
  );
}
function checkSize(w: number, h: number) {
  if (
    !w ||
    !h ||
    !Number.isFinite(w * h) ||
    w * h > 25000000 ||
    Math.max(w, h) > 24000
  )
    throw new CaptureFileError(
      "Снимок слишком большой или повреждён. Уменьшите его до 25 мегапикселей.",
    );
}
function rasterType(b: Uint8Array) {
  const s = String.fromCharCode(...b.subarray(0, 20));
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (s.startsWith("\x89PNG\r\n\x1a\n")) {
    checkSize(v.getUint32(16), v.getUint32(20));
    return "image/png";
  }
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) {
    for (let i = 2; i < b.length - 8;) {
      if (b[i++] !== 255) break;
      while (b[i] === 255) i++;
      const tag = b[i++];
      if (tag === 218 || tag === 217) break;
      if (tag >= 192 && tag <= 207 && ![196, 200, 204].includes(tag)) {
        checkSize(v.getUint16(i + 5), v.getUint16(i + 3));
        return "image/jpeg";
      }
      const len = v.getUint16(i);
      if (len < 2) break;
      i += len;
    }
    throw new CaptureFileError("Не удалось определить размеры JPEG.");
  }
  if (s.startsWith("RIFF") && s.substring(8, 12) === "WEBP") {
    if (s.substring(12, 16) === "VP8X")
      checkSize(
        (v.getUint32(24, true) & 0xffffff) + 1,
        (v.getUint32(27, true) & 0xffffff) + 1,
      );
    if (s.substring(12, 16) === "VP8 ")
      checkSize(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
    if (s.substring(12, 16) === "VP8L")
      checkSize(
        (v.getUint32(21, true) & 0x3fff) + 1,
        ((v.getUint32(21, true) >>> 14) & 0x3fff) + 1,
      );
    return "image/webp";
  }
  if (/^ftyp(?:heic|heix|heim|heis|heif|mif1|msf1)/.test(s.slice(4)))
    return "image/heic";
  throw new CaptureFileError(
    "Формат фотографии не поддерживается. Используйте JPEG или PNG.",
  );
}
function canvasSize(w: number, h: number) {
  const k = Math.min(
    2,
    2600 / Math.max(w, h),
    Math.sqrt(2350000 / (w * h)),
    Math.max(1, 1250 / Math.min(w, h)),
  );
  return {
    width: Math.max(1, Math.round(w * k)),
    height: Math.max(1, Math.round(h * k)),
  };
}
export async function rasterCanvas(
  file: File,
  bytes: Uint8Array,
  signal: AbortSignal,
) {
  const source = file.slice(0, file.size, rasterType(bytes));
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(source);
  } catch {
    throw new CaptureFileError(
      "Браузер не открыл этот снимок. Попробуйте PNG или JPEG.",
    );
  }
  try {
    check(signal);
    checkSize(img.width, img.height);
    const canvas = Object.assign(
      document.createElement("canvas"),
      canvasSize(img.width, img.height),
    );
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    img.close();
  }
}
function contrast(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    sum += d[i];
  }
  const dark = (sum * 4) / d.length < 124;
  for (let i = 0; i < d.length; i += 4)
    d[i] =
      d[i + 1] =
      d[i + 2] =
        ((dark ? 255 - d[i] : d[i]) - 127) * 1.22 + 127;
  ctx.putImageData(img, 0, 0);
}
type NativeText = { rawValue?: string; boundingBox?: { x: number; y: number } };
type NativeDetector = new () => {
  detect: (source: HTMLCanvasElement) => Promise<NativeText[]>;
};
// Some platforms only return rectangles. Empty values are never interpreted as numbers.
async function nativeRead(canvas: HTMLCanvasElement) {
  const Detector = (
    globalThis as typeof globalThis & { TextDetector?: NativeDetector }
  ).TextDetector;
  if (!Detector) return;
  try {
    const rows = await new Detector().detect(canvas);
    return rows
      .sort(
        (a, b) =>
          (a.boundingBox?.y ?? 0) - (b.boundingBox?.y ?? 0) ||
          (a.boundingBox?.x ?? 0) - (b.boundingBox?.x ?? 0),
      )
      .map((row) => row.rawValue)
      .filter(Boolean)
      .join("\n");
  } catch {
    return;
  }
}

// Single worker for the selected batch. No document, language or image is posted to a service.
export class ReaderSession {
  private engine?: OcrWorker;
  private unavailable?: CaptureFileError;
  private progress: Progress = () => {};
  private busy?: (error: Error) => void;
  constructor(private signal: AbortSignal) {
    signal.addEventListener("abort", this.close, { once: true });
  }
  close = () => {
    this.signal.removeEventListener("abort", this.close);
    this.busy?.(abort());
    this.busy = undefined;
    if (this.engine) void this.engine.terminate().catch(() => {});
    this.engine = undefined;
  };
  private async bounded<T>(pending: Promise<T>, limit = 45000) {
    check(this.signal);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const interrupted = new Promise<never>((_, reject) => {
      this.busy = reject;
      timer = setTimeout(
        () =>
          reject(
            new CaptureFileError(
              "Распознавание заняло слишком много времени. Обрежьте снимок и повторите.",
            ),
          ),
        limit,
      );
    });
    try {
      return await Promise.race([pending, interrupted]);
    } finally {
      clearTimeout(timer);
      this.busy = undefined;
    }
  }
  private async getEngine() {
    if (this.engine) return this.engine;
    if (this.unavailable) throw this.unavailable;
    try {
      await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    } catch {
      // Do not retry a blocked capability on every image in a batch.
      this.unavailable = new CaptureFileError(
        "Автоматическое распознавание недоступно. На iPhone скопируйте строки через «Сканер текста» в «Фото» и вставьте их ниже.",
      );
      throw this.unavailable;
    }
    this.progress("Загрузка локального OCR");
    try {
      const { createWorker } = await import("tesseract.js");
      const dir = new URL(".", sameOrigin(rus)).href;
      if (new URL(".", sameOrigin(eng)).href !== dir)
        throw new CaptureFileError(
          "Для OCR запустите собранную версию приложения.",
        );
      check(this.signal);
      const fast = WebAssembly.validate(
        new Uint8Array([
          0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10,
          10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
        ]),
      );
      const creation = createWorker("rus+eng", 1, {
        workerPath: sameOrigin(worker).href,
        corePath:
          sameOrigin(fast ? simdCore : core).origin +
          sameOrigin(fast ? simdCore : core).pathname,
        langPath: dir,
        workerBlobURL: false,
        cacheMethod: "none",
        logger: (m) => {
          if (m.status === "recognizing text")
            this.progress(
              "Распознавание · " + Math.round(100 * m.progress) + "%",
            );
        },
        errorHandler: () =>
          this.busy?.(
            new CaptureFileError("Не удалось распознать изображение."),
          ),
      });
      let ocr: OcrWorker;
      try {
        ocr = await this.bounded(creation);
      } catch (e) {
        void creation.then((w) => w.terminate()).catch(() => {});
        throw e;
      }
      if (this.signal.aborted) {
        void ocr.terminate();
        throw abort();
      }
      this.engine = ocr;
      return ocr;
    } catch (e) {
      check(this.signal);
      if (e instanceof CaptureFileError) throw e;
      throw new CaptureFileError(
        "Локальное распознавание недоступно. Проверьте доступность ресурсов приложения или вставьте текст.",
      );
    }
  }
  private async readCanvas(canvas: HTMLCanvasElement) {
    try {
      check(this.signal);
      contrast(canvas);
      // Browser-native recognition first. A detector returning only rectangles
      // is not a transcript. Do not mix duplicate transcripts from two engines.
      const native = await this.bounded(nativeRead(canvas), 15000);
      check(this.signal);
      if (native?.trim() && /[0-9]/.test(native))
        return checkedLength(cleanText(native));
      const engine = await this.getEngine();
      check(this.signal);
      try {
        const result = await this.bounded(engine.recognize(canvas));
        return checkedLength(cleanText(result.data.text));
      } catch (e) {
        void engine.terminate().catch(() => {});
        this.engine = undefined;
        throw e;
      }
    } finally {
      this.busy = undefined;
      canvas.width = canvas.height = 1;
    }
  }
  async photo(file: File, b: Uint8Array, progress: Progress) {
    this.progress = progress;
    return this.readCanvas(await rasterCanvas(file, b, this.signal));
  }
  async pdf(b: Uint8Array, progress: Progress) {
    this.progress = progress;
    if (String.fromCharCode(...b.subarray(0, 5)) !== "%PDF-")
      throw new CaptureFileError("Неверный формат PDF.");
    const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
    lib.GlobalWorkerOptions.workerSrc = sameOrigin(pdfWorker).href;
    check(this.signal);
    const loading = lib.getDocument({
      data: b,
      verbosity: 0,
      stopAtErrors: true,
      maxImageSize: 25000000,
      canvasMaxAreaInBytes: 12000000,
      disableAutoFetch: true,
      disableStream: true,
      disableRange: true,
      useWorkerFetch: false,
      enableXfa: false,
      useWasm: false,
    });
    const stop = () => {
      void loading.destroy().catch(() => {});
    };
    this.signal.addEventListener("abort", stop, { once: true });
    let ocr = false;
    const chunks: string[] = [];
    try {
      const pdf = await this.bounded(loading.promise);
      if (pdf.numPages > 30)
        throw new CaptureFileError(
          "Разделите PDF на части не более 30 страниц.",
        );
      for (let i = 1; i <= pdf.numPages; i++) {
        check(this.signal);
        progress("Страница " + i + " из " + pdf.numPages);
        const page = await this.bounded(pdf.getPage(i));
        try {
          const content = await this.bounded(page.getTextContent());
          let out = "",
            lastY: number | undefined,
            right = 0;
          for (const item of content.items) {
            if (!("str" in item)) continue;
            // PDF.js may model a column gap as a separate blank text item.
            // Advancing right through that gap collapses adjacent amounts.
            if (!item.str.trim()) {
              if (item.hasEOL && out && !out.endsWith("\n")) out += "\n";
              continue;
            }
            const [, , , , x, y] = item.transform;
            if (lastY !== undefined && Math.abs(lastY - y) > 3) out += "\n";
            else if (out && !out.endsWith("\n"))
              out += x - right > 10 ? "\t" : " ";
            out += item.str;
            if (item.hasEOL) out += "\n";
            right = x + item.width;
            lastY = y;
            if (out.length > MAX_CHARS)
              throw new CaptureFileError("Разделите PDF на части.");
          }
          let text = cleanText(
            out.replace(/ +\t/g, "\t").replace(/\n+/g, "\n"),
          );
          if (!/[0-9]{2}/.test(text) && text.length < 16) {
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(
              2.2,
              2600 / Math.max(base.width, base.height),
              Math.sqrt(2350000 / (base.width * base.height)),
            );
            if (!Number.isFinite(scale) || scale <= 0)
              throw new CaptureFileError("Неверный размер страницы PDF.");
            const viewport = page.getViewport({ scale });
            const canvas = Object.assign(document.createElement("canvas"), {
              width: Math.ceil(viewport.width),
              height: Math.ceil(viewport.height),
            });
            try {
              await this.bounded(
                page.render({
                  canvas,
                  viewport,
                  annotationMode: lib.AnnotationMode.DISABLE,
                }).promise,
              );
              text = await this.readCanvas(canvas);
              ocr = true;
            } finally {
              canvas.width = canvas.height = 1;
            }
          }
          chunks.push(text);
          if (chunks.join("\n").length > MAX_CHARS)
            throw new CaptureFileError("Разделите PDF на части.");
        } finally {
          page.cleanup();
        }
      }
      return { text: checkedLength(chunks.join("\n")), ocr };
    } catch (e) {
      check(this.signal);
      if (e instanceof CaptureFileError) throw e;
      throw new CaptureFileError(
        "Не удалось извлечь текст. Используйте PDF без пароля или вставьте содержимое вручную.",
      );
    } finally {
      this.signal.removeEventListener("abort", stop);
      await loading.destroy().catch(() => {});
    }
  }
}
