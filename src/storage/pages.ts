/**
 * Journal serialization v2, before the existing segment-v1 seal and after its
 * authenticated read. No changes to worker packet, key derivation or limits.
 * Pages are ordered logically within each stream. Physical positions remain
 * stable on append so existing immutable segments can be reused by reference.
 */
import { deflateSync, inflateSync } from "fflate";
import type { Journal } from "../core/journal";
export class EnvelopeLimit extends Error {}
type Lane =
  | "head"
  | "attachments"
  | "goalPhotos"
  | "capture"
  | "ops"
  | "history"
  | "legacy"
  | "draft";
type Page = [lane: Lane, slot: number, bytes: number, more: boolean];
// Early v2 journals have no counts. New indices seal the expected lengths
// alongside the stream map. Journals with different semantics must bump the
// version in the head so older readers fail closed.
function counts(j: Journal) {
  return [
    j.items.length,
    j.ops.length,
    j.history.length,
    j.goals.length,
    j.limits.length,
    j.legacy?.entries.length ?? 0,
    j.capture?.entries.length ?? 0,
    j.capture?.draft?.length ?? 0,
    Object.keys(j.signature?.goals ?? {}).length,
    Object.keys(j.signature?.photos ?? {}).length,
    j.questRewards?.length ?? 0,
    j.questRevisions?.length ?? 0,
  ];
}
export type PageManifest = { segments: 2; pages: Page[]; counts?: number[] };

function storedValue(this: unknown, key: string, value: unknown) {
  // JSON.stringify normally coerces these to null or drops the field.
  // Optional object properties may be absent. Array elements may not.
  if (
    (typeof value === "number" && !Number.isFinite(value)) ||
    typeof value === "function" ||
    typeof value === "symbol" ||
    (value === undefined && Array.isArray(this))
  )
    throw Error("Непредставимое поле журнала: " + key);
  return value;
}
const plainBudget = 256 * 1024 * 1024;
const encodedLimit = 180000;
const maxDecoded = 524288;
const unitLimit = 8 * 1024 * 1024;
const utf = new TextEncoder();
const laneNames = [
  "head",
  "attachments",
  "goalPhotos",
  "capture",
  "ops",
  "history",
  "legacy",
  "draft",
];
type Bytes = Uint8Array<ArrayBuffer>;
type Emit = (
  slot: number,
  key: string,
  hash: string,
  packed?: Bytes,
) => Promise<void>;
type Cached = { key?: string; plainHash: string };

function* records(j: Journal): Generator<[Lane, unknown]> {
  // v4 is a wire marker only. A 3-only reader cannot safely edit a
  // cross-period payment, custom instrument or annual/carrying limit.
  // The domain journal and the authenticated outer envelope are unchanged.
  const requires4=(o:Journal["ops"][number])=>o.event || o.investment ||
    o.interval===6 || o.payroll?.starts || o.planId?.match(/~\d{4}-\d{2}-\d{2}$/);
  const extended=j.ops.some(requires4) || j.history.some(requires4) ||
    j.limits.some(l=>l.carry || l.annual) ||
    j.items.some(i=>i.customInstrument || i.valuation || i.type==="Беспроцентный заём");
  const head = { ...j, version:extended?4:j.version, ops: [], history: [] };
  if (j.legacy) head.legacy = { ...j.legacy, entries: [] };
  if (j.signature) {
    head.signature = { ...j.signature };
    delete head.signature.photos;
    delete head.signature.goals;
  }
  if (j.capture) {
    head.capture = { ...j.capture, entries: [] };
    if (j.capture.draft) head.capture.draft = [];
  }
  yield ["head", head];
  if (j.signature?.photos || j.signature?.goals) {
    const { photos, goals } = j.signature;
    const entries = Object.entries(goals ?? {});
    // A long-running profile can exceed the decode budget of a single record
    // through thumbnails alone. Keep each group small and append-only.
    yield [
      "attachments",
      { photos, goals: goals && Object.fromEntries(entries.slice(0, 4)) },
    ];
    for (let start = 4; start < entries.length; start += 4)
      yield ["goalPhotos", entries.slice(start, start + 4)];
  }
  for (const [lane, list] of [
    ["ops", j.ops],
    ["history", j.history],
    ["legacy", j.legacy?.entries],
    ["draft", j.capture?.draft],
  ] as const) {
    if (list)
      for (let start = 0; start < list.length; start += 512)
        yield [lane, list.slice(start, start + 512)];
  }
  // The application prepends imports. Store the oldest first. Group entries,
  // without restating the full batch header on every single imported row.
  if (j.capture) {
    const list = j.capture.entries;
    let bucket: typeof list = [],
      rows = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const n = Math.max(1, list[i].rows.length);
      if (rows && rows + n > 512) {
        yield ["capture", bucket];
        rows = 0;
        bucket = [];
      }
      bucket.push(list[i]);
      rows += n;
    }
    if (bucket.length) yield ["capture", bucket];
  }
}
export async function pack(
  j: Journal,
  cache: Map<number, Cached>,
  hash: (raw: Bytes) => Promise<string>,
  emit: Emit,
): Promise<PageManifest | null> {
  const pages: Page[] = [],
    ord = new Map<string, number>(),
    slots = new Map<string, number>();
  for (const [i, c] of cache) if (c.key) slots.set(c.key, i);
  let length = 0,
    next = slots.size ? cache.size : 0;
  async function push(lane: Lane, raw: Bytes, more: boolean): Promise<void> {
    if (pages.length >= 1024) throw new EnvelopeLimit();
    const i = ord.get(lane) ?? 0,
      key = lane + ":" + i,
      old = slots.get(key);
    const digest = await hash(raw);
    let zipped: Bytes | undefined;
    if (old === undefined || cache.get(old)?.plainHash !== digest) {
      zipped = deflateSync(raw, { level: 1 });
      if (zipped.length > encodedLimit) {
        zipped.fill(0);
        const mid = raw.length >> 1;
        await push(lane, raw.subarray(0, mid), true);
        return push(lane, raw.subarray(mid), more);
      }
    }
    const slot = old ?? next++;
    ord.set(lane, i + 1);
    try {
      await emit(slot, key, digest, zipped);
    } finally {
      zipped?.fill(0);
    }
    pages.push([lane, slot, raw.length, more]);
  }
  for (const [field, record] of records(j)) {
    const raw = utf.encode(JSON.stringify(record, storedValue));
    try {
      if (raw.length > unitLimit || (length += raw.length) > plainBudget)
        throw new EnvelopeLimit();
      for (let pos = 0; pos < raw.length; pos += maxDecoded) {
        const end = pos + maxDecoded;
        await push(field, raw.subarray(pos, end), end < raw.length);
      }
    } finally {
      raw.fill(0);
    }
  }
  // Compaction can move slots. Never reuse a sealed segment at a different
  // index. Repack once, without prior slot hints, when streams shrink.
  return next === pages.length
    ? { segments: 2, pages, counts: counts(j) }
    : null;
}

export async function unpack(
  index: PageManifest,
  count: number,
  read: (slot: number) => Promise<Bytes>,
  remember: (slot: number, key: string, raw: Bytes) => Promise<void>,
) {
  if (
    index.segments !== 2 ||
    !Array.isArray(index.pages) ||
    index.pages.length !== count ||
    Object.keys(index).some((k) => !["segments", "pages", "counts"].includes(k))
  )
    throw Error("Повреждён индекс страниц");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const seen = new Set<number>(),
    ord = new Map<string, number>();
  let total = 0,
    size = 0,
    lanePart: Lane | undefined,
    str = "",
    result: Journal | undefined,
    photos = false;
  for (const [lane, slot, n, more] of index.pages) {
    if (
      !laneNames.includes(lane) ||
      !Number.isSafeInteger(slot) ||
      slot < 0 ||
      slot >= count ||
      seen.has(slot) ||
      !Number.isSafeInteger(n) ||
      n < 1 ||
      n > maxDecoded ||
      typeof more !== "boolean" ||
      (lanePart && lanePart !== lane) ||
      (size += n) > unitLimit ||
      (total += n) > plainBudget
    )
      throw Error("Некорректная страница");
    seen.add(slot);
    const i = ord.get(lane) ?? 0;
    ord.set(lane, i + 1);
    const zipped = await read(slot);
    const output = new Uint8Array(n + 1);
    try {
      const data = inflateSync(zipped, { out: output });
      if (data.length !== n) throw Error("Ошибка размера страницы");
      await remember(slot, lane + ":" + i, output.subarray(0, n));
      str += decoder.decode(data, { stream: more });
    } finally {
      output.fill(0);
      zipped.fill(0);
    }
    if (more) {
      lanePart = lane;
      continue;
    }
    const record = JSON.parse(str);
    str = "";
    size = 0;
    lanePart = undefined;
    if (lane === "head") {
      if (
        result ||
        (record?.version !== 3 && record?.version !== 4) ||
        !Array.isArray(record.ops) ||
        !Array.isArray(record.history) ||
        record.ops.length ||
        record.history.length ||
        record.signature?.goals !== undefined ||
        record.signature?.photos !== undefined ||
        (record.capture &&
          (!Array.isArray(record.capture.entries) ||
            record.capture.entries.length ||
            (record.capture.draft !== undefined &&
              (!Array.isArray(record.capture.draft) ||
                record.capture.draft.length)))) ||
        (record.legacy &&
          (!Array.isArray(record.legacy.entries) ||
            record.legacy.entries.length))
      )
        throw Error("Некорректный заголовок");
      result = {...record, version:3} as Journal;
    } else if (!result) throw Error("Нет заголовка журнала");
    else if (lane === "attachments") {
      if (
        photos ||
        !result.signature ||
        !record ||
        Object.keys(record).some((k) => !["photos", "goals"].includes(k))
      )
        throw Error();
      Object.assign(result.signature, record);
      photos = true;
    } else if (lane === "goalPhotos") {
      const goals = result.signature?.goals;
      if (!photos || !goals || !Array.isArray(record) || record.length > 4)
        throw Error("Нет раздела фотографий");
      for (const pair of record) {
        if (
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          typeof pair[0] !== "string" ||
          typeof pair[1] !== "string" ||
          Object.hasOwn(goals, pair[0])
        )
          throw Error("Ошибка фотографии");
        Object.defineProperty(goals, pair[0], {
          value: pair[1],
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    } else {
      if (!Array.isArray(record) || record.length > 512)
        throw Error("Ошибка списка записей");
      const target =
        lane === "legacy"
          ? result.legacy?.entries
          : lane === "capture"
            ? result.capture?.entries
            : lane === "draft"
              ? result.capture?.draft
              : result[lane];
      if (!Array.isArray(target)) throw Error();
      (target as unknown[]).push(...record);
    }
  }
  if (!result || lanePart) throw Error("Неполный журнал");
  if (
    index.counts !== undefined &&
    JSON.stringify(index.counts) !== JSON.stringify(counts(result))
  )
    throw Error("Расхождение количества записей при восстановлении");
  result.capture?.entries.reverse();
  return result;
}
