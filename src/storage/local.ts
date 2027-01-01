import { fileKind } from "./fileFormat";
import { project, type Journal } from "../core/journal";
import { today } from "../core/time";
import { openDB } from "idb";
import { Keys, chunkId, id, inspect, manifest, fileLimit, type Box } from "./cipher";
import { summarize, type Book } from "../core/ledger";
import { lease } from "./vault";

export type Slot = {
  box: Box;
  base: string | null;
  baseHash?: string;
  baseTag: string | null;
  dirty: number;
  synced: number;
  backup: number;
  stamp: string;
};
export type Legacy = { revision: number; book: Book };
const stores = ["books", "recovery", "sealed", "chunks"];
async function connect() {
  const db = await openDB("capital-personal", 4, {
    upgrade(db) {
      for (const name of stores)
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    },
    blocking() {
      db.close();
    },
  });
  return db;
}
export async function local() {
  const db = await connect();
  try {
    const tx = db.transaction(stores);
    const secure = tx.objectStore("sealed");
    const current: Slot | undefined = await secure.get("current");
    const prior: Box[] = (await secure.get("prior")) ?? [];
    const objects = tx.objectStore("chunks");
    const cache = new Map<string, Promise<any>>();
    await Promise.all(
      [current?.box, ...prior].map(async (b) => {
        if (b?.refs)
          b.chunks = await Promise.all(
            b.refs.map((ref) => {
              if (!cache.has(ref)) cache.set(ref, objects.get(ref));
              return cache.get(ref)!;
            }),
          );
      }),
    );
    const device: string = (await secure.get("device")) ?? id();
    const legacy =
      (await tx.objectStore("books").count()) +
      (await tx.objectStore("recovery").count());
    await tx.done;
    return { current, prior, device, legacy };
  } finally {
    db.close();
  }
}
export async function legacyBooks() {
  const db = await connect();
  try {
    const tx = db.transaction(stores);
    const old: Legacy[] = [];
    for (const [name, key] of [
      ["books", "current"],
      ["recovery", "previous"],
    ]) {
      const store = tx.objectStore(name);
      const record = await store.get(key);
      if ((await store.count()) !== (record ? 1 : 0))
        throw Error("Неизвестный формат старой базы");
      if (record) {
        summarize(record.book);
        old.push(record);
      }
    }
    await tx.done;
    return old;
  } finally {
    db.close();
  }
}
export function edited(old: Slot | undefined, box: Box): Slot {
  if (old && (box.vault !== old.box.vault || box.revision <= old.box.revision))
    throw Error("Старая или чужая ревизия");
  return {
    box,
    base: old?.base ?? null,
    baseHash: old?.baseHash,
    baseTag: old?.baseTag ?? null,
    dirty: (old?.dirty ?? 0) + 1,
    synced: old?.synced ?? 0,
    backup: old?.backup ?? 0,
    stamp: id(),
  };
}
// Pin the entire last acknowledged packet even across DEK rotation.
export async function fingerprint(box: Box) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(manifest(box))),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}
// Bound temporary hashing buffers and IndexedDB clones on large profiles.
const batchSize = 8;
async function checkedChunks(box: Box, prior?: Box) {
  const parts = new Map<string, NonNullable<Box["chunks"]>[number]>();
  for (const source of [prior, box]) {
    if (!source) continue;
    inspect(source);
    for (const [i, ref] of (source.refs ?? []).entries()) {
      const part = source.chunks?.[i];
      if (!part) throw Error("Отсутствуют сегменты");
      parts.set(ref, part);
    }
  }
  const entries = [...parts];
  for (let i = 0; i < entries.length; i += batchSize) {
    await Promise.all(
      entries.slice(i, i + batchSize).map(async ([ref, part]) => {
        if ((await chunkId(part)) !== ref) throw Error("Повреждён сегмент");
      }),
    );
  }
  return entries;
}
// Compare the tab's read stamp inside the same transaction as the write.
// Never perform cryptography while an IndexedDB transaction is active.
export async function commit(
  previous: Slot | undefined,
  next: Slot,
  device: string,
  guard: ReturnType<typeof lease>,
  migration?: { old: Legacy[]; previous?: Box },
) {
  guard();
  const parts = await checkedChunks(next.box, migration?.previous);
  if (
    next.dirty &&
    previous &&
    !previous.dirty &&
    next.base === previous.box.change
  ) {
    next.baseHash = await fingerprint(previous.box);
    guard();
  }
  const db = await connect();
  const tx = db.transaction(stores, "readwrite");
  try {
    const secure = tx.objectStore("sealed");
    const live = await secure.get("current");
    if (live?.stamp !== previous?.stamp)
      throw Error("Изменения в другой вкладке");
    const prior: Box[] = (await secure.get("prior")) ?? [];
    const books = tx.objectStore("books"),
      recovery = tx.objectStore("recovery");
    const n = (await books.count()) + (await recovery.count());
    if (n) {
      const actual = [
        await books.get("current"),
        await recovery.get("previous"),
      ].filter(Boolean);
      if (
        live ||
        !migration ||
        n !== actual.length ||
        JSON.stringify(migration.old) !== JSON.stringify(actual) ||
        (n > 1 && !migration.previous)
      )
        throw Error("Миграция прервана");
      if (migration.previous) prior.unshift(migration.previous);
      await books.delete("current");
      await recovery.delete("previous");
    }
    if (migration && !n) throw Error("Версия изменилась");
    if (live && live.box.change !== next.box.change) prior.unshift(live.box);
    guard();
    await secure.put(device, "device");
    const chunks = tx.objectStore("chunks");
    const kept = prior.slice(0, 5).map(manifest);
    const used = new Set([...kept, next.box].flatMap((b) => b.refs ?? []));
    const known = new Set(await chunks.getAllKeys());
    await Promise.all(
      [...known]
        .filter((k) => !used.has(String(k)))
        .map((k) => chunks.delete(k)),
    );
    const missing = new Set([...used].filter((ref) => !known.has(ref)));
    // A surviving key does not prove that the local segment is intact.
    // Repair a damaged shared part from the checked source in the same
    // transaction as the manifest, without rewriting unchanged segments.
    for (let i = 0; i < parts.length; i += batchSize) {
      await Promise.all(
        parts.slice(i, i + batchSize).map(async ([ref, part]) => {
          if (
            missing.delete(ref) ||
            JSON.stringify(await chunks.get(ref)) !== JSON.stringify(part)
          )
            await chunks.put(part, ref);
        }),
      );
    }
    if (missing.size) throw Error("Отсутствуют сегменты");
    await secure.put(kept, "prior");
    await secure.put({ ...next, box: manifest(next.box) }, "current");
    guard();
    await tx.done;
    if (previous?.box.change !== next.box.change) {
      try {
        localStorage.setItem("capital-local-change", next.stamp);
      } catch {
        /* CAS still prevents cross-tab overwrites */
      }
    }
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await tx.done.catch(() => {});
    throw e;
  } finally {
    db.close();
  }
}
export async function readBackup(file: Blob, input: string, recovery: boolean) {
  if (file.size > fileLimit) throw Error("Слишком большой файл");
  const data = JSON.parse(await file.text());
  const kind = fileKind(data);
  const box: Box = kind === "snapshot" ? data.snapshot : data.box;
  const keys = await Keys.unlock(box, input, recovery);
  try {
    // Verify every page and the financial projection before offering a
    // replacement, including an emergency snapshot with no backup proof.
    const journal: Journal = kind === "snapshot" ? await keys.open(box) : await keys.checkBackup(data);
    project(journal);
    return { keys, box, journal, date: kind === "snapshot" ? box.date : data.date as string };
  } catch (e) {
    keys.lock();
    throw e;
  }
}
export function download(data: string, box: Box) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([data], { type: "application/octet-stream" }),
  );
  link.download = "CAPITAL-" + today() + "-r" + box.revision + ".capital";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export async function enroll() {
  const db = await openDB("capital-enrollment", 1, {
    upgrade(db) {
      db.createObjectStore("flags");
    },
  });
  try {
    await db.put("flags", true, "ready");
  } finally {
    db.close();
  }
}
