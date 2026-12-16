// Fixed suite. A new suite requires a new format, never KDF parameters from an import.
const web = crypto.subtle,
  utf = new TextEncoder();
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const encode = (input: Uint8Array) => {
  let s = "";
  for (let i = 0; i < input.length; i += 8192)
    s += String.fromCharCode(...input.subarray(i, i + 8192));
  return btoa(s);
};
function decode(s: string, length?: number) {
  const binary = atob(s),
    raw = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) raw[i] = binary.charCodeAt(i);
  if (encode(raw) !== s || (length && raw.length !== length))
    throw Error("Некорректный формат");
  return raw;
}
export const recoveryCode = () => encode(bytes(32));
export const id = () => crypto.randomUUID();
export const maxBytes = 800000;
export class EnvelopeLimit extends Error {}
export const envelopeSize = (box: Box) => JSON.stringify(box).length;
type Wrap = { salt: string; iv: string; data: string };
type Header = { format: 1; vault: string; master: Wrap; rescue: Wrap };
export type Box = Header & {
  revision: number;
  device: string;
  change: string;
  date: string;
  payload: number;
  sealed: Wrap;
  tag: string;
};
const aad = (...parts: unknown[]) =>
  utf.encode(JSON.stringify(["CAPITAL-OS", 1, ...parts]));
const aes = { name: "AES-GCM", length: 256 };
async function derive(
  secret: Uint8Array<ArrayBuffer>,
  salt: string,
  purpose: string,
) {
  const key = await web.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  const mac = purpose === "header";
  return web.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: decode(salt, 16),
      info: aad(purpose),
    },
    key,
    mac ? { name: "HMAC", hash: "SHA-256" } : aes,
    false,
    mac ? ["sign", "verify"] : ["encrypt", "decrypt"],
  );
}
async function kek(value: string, salt: string, recovery: boolean) {
  if (recovery) return derive(decode(value, 32), salt, "rescue");
  if (value.length > 512 || value.trim().length < 12)
    throw Error("Нужна фраза от 12 символов");
  const key = await web.importKey("raw", utf.encode(value), "PBKDF2", false, [
    "deriveKey",
  ]);
  return web.deriveKey(
    {
      name: "PBKDF2",
      iterations: 600000,
      hash: "SHA-256",
      salt: decode(salt, 16),
    },
    key,
    aes,
    false,
    ["encrypt", "decrypt"],
  );
}
type KeyFactory = (salt: string) => Promise<CryptoKey>;
async function seal(
  data: Uint8Array<ArrayBuffer>,
  key: KeyFactory,
  additionalData: Uint8Array<ArrayBuffer>,
): Promise<Wrap> {
  const salt = encode(bytes(16)),
    iv = bytes(12);
  return {
    salt,
    iv: encode(iv),
    data: encode(
      new Uint8Array(
        await web.encrypt(
          { name: "AES-GCM", iv, additionalData },
          await key(salt),
          data,
        ),
      ),
    ),
  };
}
async function read(
  w: Wrap,
  key: KeyFactory,
  additionalData: Uint8Array<ArrayBuffer>,
) {
  return new Uint8Array(
    await web.decrypt(
      { name: "AES-GCM", iv: decode(w.iv, 12), additionalData },
      await key(w.salt),
      decode(w.data),
    ),
  );
}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function inspect(box: Box) {
  if (box && envelopeSize(box) > maxBytes) throw new EnvelopeLimit();
  if (
    !box ||
    box.format !== 1 ||
    Object.keys(box).sort().join() !==
      "change,date,device,format,master,payload,rescue,revision,sealed,tag,vault" ||
    ![box.vault, box.change, box.device].every(
      (x) => typeof x === "string" && uuid.test(x),
    ) ||
    !Number.isSafeInteger(box.revision) ||
    !Number.isSafeInteger(box.payload) ||
    box.payload < 1 ||
    box.revision < box.payload ||
    new Date(box.date).toISOString() !== box.date
  )
    throw Error("Неверная версия или размер хранилища");
  for (const w of [box.master, box.rescue, box.sealed]) {
    if (Object.keys(w).sort().join() !== "data,iv,salt") throw Error();
    decode(w.salt, 16);
    decode(w.iv, 12);
    decode(w.data, w === box.sealed ? undefined : 48);
  }
  decode(box.tag, 32);
}
export class Keys {
  private raw?: Uint8Array<ArrayBuffer>;
  private constructor(
    raw: Uint8Array<ArrayBuffer>,
    private header: Header,
  ) {
    this.raw = raw;
  }
  lock() {
    this.raw?.fill(0);
    this.raw = undefined;
  }
  private key() {
    if (!this.raw) throw Error("Заблокировано");
    return this.raw;
  }
  static async create(password: string, code: string, vault: string = id()) {
    const raw = bytes(32);
    try {
      const master = await seal(
        raw,
        (s) => kek(password, s, false),
        aad(vault, "master"),
      );
      const rescue = await seal(
        raw,
        (s) => kek(code, s, true),
        aad(vault, "rescue"),
      );
      return new Keys(raw, { format: 1, vault, master, rescue });
    } catch (e) {
      raw.fill(0);
      throw e;
    }
  }
  static async unlock(box: Box, input: string, recovery = false) {
    inspect(box);
    const { vault, master, rescue, format } = box;
    const role = recovery ? "rescue" : "master";
    const raw = await read(
      box[role],
      (s) => kek(input, s, recovery),
      aad(vault, role),
    );
    const keys = new Keys(raw, { vault, master, rescue, format });
    try {
      await keys.verify(box);
      return keys;
    } catch (e) {
      keys.lock();
      throw e;
    }
  }
  private mac(box: Box) {
    return derive(this.key(), box.sealed.salt, "header");
  }
  async verify(box: Box) {
    inspect(box);
    const { tag, ...fields } = box;
    if (
      box.vault !== this.header.vault ||
      !(await web.verify("HMAC", await this.mac(box), decode(tag), aad(fields)))
    )
      throw Error("Копия повреждена");
    this.key();
  }
  async open(box: Box) {
    await this.verify(box);
    const plain = await read(
      box.sealed,
      (s) => derive(this.key(), s, "journal"),
      aad(box.vault, box.payload),
    );
    try {
      this.key();
      return JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(plain));
    } finally {
      plain.fill(0);
    }
  }
  private async sign(
    sealed: Wrap,
    payload: number,
    revision: number,
    device: string,
    header = this.header,
  ) {
    const fields = {
      ...header,
      revision,
      device,
      change: id(),
      date: new Date().toISOString(),
      payload,
      sealed,
    };
    const tag = encode(
      new Uint8Array(
        await web.sign(
          "HMAC",
          await this.mac({ ...fields, tag: "" }),
          aad(fields),
        ),
      ),
    );
    this.key();
    const box = { ...fields, tag };
    inspect(box);
    return box;
  }
  async save(journal: unknown, revision: number, device: string) {
    const data = utf.encode(JSON.stringify(journal));
    try {
      const sealed = await seal(
        data,
        (s) => derive(this.key(), s, "journal"),
        aad(this.header.vault, revision),
      );
      return await this.sign(sealed, revision, revision, device);
    } finally {
      data.fill(0);
    }
  }
  async changePassword(box: Box, password: string, device: string) {
    await this.verify(box);
    const master = await seal(
      this.key(),
      (s) => kek(password, s, false),
      aad(box.vault, "master"),
    );
    return this.sign(box.sealed, box.payload, box.revision + 1, device, {
      ...this.header,
      master,
    });
  }
  async backup(box: Box) {
    await this.verify(box);
    const date = new Date().toISOString();
    const proof = encode(
      new Uint8Array(
        await web.sign(
          "HMAC",
          await this.mac(box),
          aad("backup", date, box.tag),
        ),
      ),
    );
    this.key();
    return JSON.stringify({ date, box, proof });
  }
  async checkBackup(file: { date: string; box: Box; proof: string }) {
    await this.verify(file.box);
    if (
      new Date(file.date).toISOString() !== file.date ||
      !(await web.verify(
        "HMAC",
        await this.mac(file.box),
        decode(file.proof, 32),
        aad("backup", file.date, file.box.tag),
      ))
    )
      throw Error("Файл повреждён");
    this.key();
  }
}
