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

export async function accountProof(password: string, marker: string, recovery = false) {
  const utf = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", utf.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", iterations: 600000,
    salt: utf.encode((recovery ? "CAPITAL-OS/recovery/v1/" : "CAPITAL-OS/account/v1/") + marker),
  }, key, 256);
  const proof = Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, "0")).join("");
  return { marker, proof, recovery };
}

export async function registerAccount(value: Awaited<ReturnType<typeof accountProof>>, guard: () => void) {
  guard();
  const res = await fetch(value.recovery ? "/auth/register-recovery" : "/auth/register-account", {
    method: "POST", cache: "no-store", redirect: "error",
    headers: { "X-Capital-Proof": value.proof, "X-Capital-Marker": value.marker },
    signal: AbortSignal.timeout(10000),
  });
  guard();
  if (res.status !== 204) throw Error();
}
