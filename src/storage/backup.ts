import { summarize, type Book } from "../core/ledger";
const encoder = new TextEncoder();
const signature = encoder.encode("CAPITAL-PERSONAL-1");
export const limit = 8 * 1024 * 1024;
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 12)
    throw Error("Пароль должен содержать не менее 12 символов");
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function encrypt(book: Book, password: string) {
  summarize(book);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: signature },
    await key(password, salt),
    encoder.encode(JSON.stringify(book)),
  );
  const blob = new Blob([signature, salt, iv, data], {
    type: "application/octet-stream",
  });
  if (blob.size > limit) throw Error("Копия превышает 8 МБ");
  return blob;
}
export async function decrypt(file: Blob, password: string): Promise<Book> {
  const n = signature.length;
  if (file.size > limit || file.size < n + 44)
    throw Error("Недопустимый размер файла");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!signature.every((v, i) => bytes[i] === v))
    throw Error("Неизвестный формат копии");
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes.slice(n + 16, n + 28),
        additionalData: signature,
      },
      await key(password, bytes.slice(n, n + 16)),
      bytes.slice(n + 28),
    );
    const book = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(plain),
    );
    summarize(book);
    return book;
  } catch {
    throw Error("Неверный пароль или повреждённая копия");
  }
}
