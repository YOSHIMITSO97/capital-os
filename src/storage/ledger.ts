import { openDB } from "idb";
import { empty, summarize, type Book } from "../core/ledger";
export type Snapshot = { revision: number; book: Book };
export function connect() {
  const db = openDB("capital-personal", 2, {
    upgrade(database, old) {
      if (old < 1) database.createObjectStore("books");
      if (old < 2) database.createObjectStore("recovery");
    },
    blocking() {
      void db.then((database) => database.close());
    },
  });
  return db;
}
export async function loadBook(): Promise<Snapshot> {
  const db = await connect();
  try {
    const snapshot = (await db.get("books", "current")) ?? {
      revision: 0,
      book: empty(),
    };
    summarize(snapshot.book);
    return snapshot;
  } finally {
    db.close();
  }
}
export async function commit(
  revision: number,
  book: Book,
  restore = false,
): Promise<Snapshot> {
  summarize(book);
  const db = await connect();
  try {
    const tx = db.transaction(["books", "recovery"], "readwrite");
    const store = tx.objectStore("books");
    const current = await store.get("current");
    if ((current?.revision ?? 0) !== revision)
      throw Error(
        "Данные изменились в другой вкладке. Перезагрузите страницу.",
      );
    const next = { revision: revision + 1, book };
    const writes: Promise<unknown>[] = [tx.done, store.put(next, "current")];
    if (restore && current)
      writes.push(tx.objectStore("recovery").put(current, "previous"));
    await Promise.all(writes);
    return next;
  } finally {
    db.close();
  }
}
