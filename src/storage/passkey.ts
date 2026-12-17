import { openDB } from "idb";
import { Keys, type Box } from "./cipher";
import { lease } from "./vault";
type Guard = ReturnType<typeof lease>;
type Registration = {
  id: ArrayBuffer;
  salt: Uint8Array<ArrayBuffer>;
  master: string;
  wrapped: Awaited<ReturnType<Keys["wrapDevice"]>>;
};
const rand = () => crypto.getRandomValues(new Uint8Array(32));
async function device() {
  return openDB("capital-device", 1, {
    upgrade(db) {
      db.createObjectStore("prf");
    },
  });
}
export async function registration() {
  const db = await device();
  try {
    return (await db.get("prf", "local")) as Registration | undefined;
  } finally {
    db.close();
  }
}
export async function forget() {
  const db = await device();
  try {
    await db.delete("prf", "local");
  } finally {
    db.close();
  }
}
async function evaluate(id: ArrayBuffer, salt: Uint8Array<ArrayBuffer>) {
  const result = await navigator.credentials.get({
    publicKey: {
      challenge: rand(),
      allowCredentials: [{ type: "public-key", id, transports: ["internal"] }],
      userVerification: "required",
      timeout: 60000,
      extensions: { prf: { eval: { first: salt } } },
    },
  });
  if (
    !(result instanceof PublicKeyCredential) ||
    !(result.response instanceof AuthenticatorAssertionResponse) ||
    !(new Uint8Array(result.response.authenticatorData)[32] & 4)
  )
    throw Error();
  const secret = result.getClientExtensionResults().prf?.results?.first;
  if (!secret || !(secret instanceof ArrayBuffer) || secret.byteLength !== 32)
    throw Error();
  try {
    return await crypto.subtle.importKey("raw", secret, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
  } finally {
    new Uint8Array(secret).fill(0);
  }
}
export async function register(box: Box, phrase: string, guard: Guard) {
  const proof = await Keys.unlock(box, phrase);
  try {
    guard();
    const result = await navigator.credentials.create({
      publicKey: {
        rp: { name: "CAPITAL OS" },
        user: { id: rand(), name: "local", displayName: "Личное хранилище" },
        challenge: rand(),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: {
          authenticatorAttachment: "platform",
          userVerification: "required",
          residentKey: "required",
        },
        extensions: { prf: {} },
        timeout: 60000,
      },
    });
    guard();
    if (
      !(result instanceof PublicKeyCredential) ||
      !result.getClientExtensionResults().prf?.enabled
    )
      throw Error();
    const id = result.rawId,
      salt = rand(),
      key = await evaluate(id, salt);
    guard();
    const wrapped = await proof.wrapDevice(key);
    const test = await Keys.fromDevice(box, key, wrapped);
    test.lock();
    const db = await device();
    try {
      guard();
      await db.put(
        "prf",
        { wrapped, id, salt, master: box.master.salt },
        "local",
      );
    } finally {
      db.close();
    }
  } finally {
    proof.lock();
  }
}
export async function quick(box: Box, r: Registration, guard: Guard) {
  if (r.master !== box.master.salt) throw Error();
  const key = await evaluate(r.id, r.salt);
  guard();
  const now = await registration();
  guard();
  if (now?.wrapped.iv !== r.wrapped.iv) throw Error();
  return Keys.fromDevice(box, key, r.wrapped);
}
