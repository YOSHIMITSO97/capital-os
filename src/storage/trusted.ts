import { openDB } from "idb";
import { Keys, type Box } from "./cipher";
type Binding = {
  vault: string;
  master: string;
  id: string;
  wrapped: Awaited<ReturnType<Keys["wrapDevice"]>>;
};
const cookie = "__Host-capital-device";
async function store(binding?: Binding | null) {
  const db = await openDB("capital-trusted", 1, {
    upgrade(db) {
      db.createObjectStore("bindings");
    },
  });
  try {
    if (binding === undefined)
      return (await db.get("bindings", "current")) as Binding | undefined;
    if (binding) await db.put("bindings", binding, "current");
    else await db.delete("bindings", "current");
  } finally {
    db.close();
  }
}
export async function bindingFor(box: Box) {
  const b = await store();
  return b && b.vault === box.vault && b.master === box.master.salt
    ? b
    : undefined;
}
async function key(response: Response, id: string) {
  if (response.status !== 200)
    throw Error(
      response.status === 429
        ? "Повторите через минуту"
        : "Войдите заново или используйте мастер-фразу",
    );
  const raw = new Uint8Array(await response.arrayBuffer());
  try {
    if (raw.length !== 32) throw Error();
    const material = await crypto.subtle.importKey(
      "raw",
      raw,
      "PBKDF2",
      false,
      ["deriveKey"],
    );
    return await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        iterations: 600000,
        salt: new TextEncoder().encode(id),
      },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    raw.fill(0);
  }
}
export async function trust(
  box: Box,
  keys: Keys,
  password: string,
  guard: () => void,
) {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  const k = await key(
    await fetch("/auth/login", {
      method: "POST",
      headers: { "X-Capital-Bind": id },
      body: new URLSearchParams({ password }),
      redirect: "error",
      cache: "no-store",
    }),
    id,
  );
  guard();
  const wrapped = await keys.wrapDevice(k);
  (await Keys.fromDevice(box, k, wrapped)).lock();
  guard();
  await store({ id, vault: box.vault, master: box.master.salt, wrapped });
  guard();
  document.cookie =
    cookie + "=" + id + "; Max-Age=31536000; Path=/; Secure; SameSite=Strict";
  return { id, vault: box.vault, master: box.master.salt, wrapped };
}
export async function untrust() {
  document.cookie = cookie + "=; Max-Age=0; Path=/; Secure; SameSite=Strict";
  await store(null);
}
export async function claim(box: Box, b: Binding) {
  const r = await fetch("/auth/device", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: { "X-Capital-Device": b.id },
  });
  if (r.status === 204) return;
  return Keys.fromDevice(box, await key(r, b.id), b.wrapped);
}
