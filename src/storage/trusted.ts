import { openDB } from "idb";
import type { Keys } from "./cipher";

// Independent of exported backups and the financial journal.
export async function connect(keys: Keys, resume: boolean, guard: () => void) {
  const db = await openDB("capital-resume", 1, {
    upgrade(db) { db.createObjectStore("auth"); },
  });
  try {
    const proof = resume
      ? await keys.openResume(await db.get("auth", "sealed"))
      : Array.from(crypto.getRandomValues(new Uint8Array(32)),
          n => n.toString(16).padStart(2, "0")).join("");
    const sealed = resume ? undefined : await keys.protectResume(proof);
    guard();
    const res = await fetch(resume ? "/auth/resume" : "/auth/pair", {
      method: "POST", cache: "no-store", redirect: "error",
      headers: { "X-Capital-Proof": proof }, signal: AbortSignal.timeout(8000),
    });
    if (res.status !== 204) throw Error("Активация недоступна");
    guard();
    if (sealed) await db.put("auth", sealed, "sealed");
    guard();
  } finally {
    db.close();
  }
}
