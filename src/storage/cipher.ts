import { fileKind, fileVersion } from "./fileFormat";
import { pack, unpack, EnvelopeLimit } from "./pages";
import type { Journal } from "../core/journal";
export { EnvelopeLimit };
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

export const fileLimit = 128 * 1024 * 1024;
export function manifest({ chunks, ...head }: Box): Box {
  return head;
}
export const envelopeSize = (box: Box) => JSON.stringify(manifest(box)).length;
export async function hash(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await web.digest("SHA-256", bytes)), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export async function chunkId(w: Wrap) {
  return hash(utf.encode(JSON.stringify(w)));
}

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
  refs?: string[];
  chunks?: Wrap[];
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
    Object.keys(manifest(box)).sort().join() !==
      "change,date,device,format,master,payload," +
        (box.refs ? "refs," : "") +
        "rescue,revision,sealed,tag,vault" ||
    (box.refs !== undefined &&
      (!Array.isArray(box.refs) ||
        !box.refs.length ||
        box.refs.length > 1024 ||
        box.refs.some(
          (x) => typeof x !== "string" || !/^[a-f0-9]{64}$/.test(x),
        ) ||
        new Set(box.refs).size !== box.refs.length)) ||
    (box.chunks !== undefined &&
      (!Array.isArray(box.chunks) || box.chunks.length !== box.refs?.length)) ||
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
  private cache = new Map<
    number,
    { key?: string; plainHash: string; ciphertext: Wrap; ref: string }
  >();
  private raw?: Uint8Array<ArrayBuffer>;
  private constructor(
    raw: Uint8Array<ArrayBuffer>,
    private header: Header,
  ) {
    this.raw = raw;
  }
  lock() {
    this.cache.clear();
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
  async protectResume(value: string) {
    return seal(utf.encode(value), salt => derive(this.key(), salt, "browser-resume-v1"),
      aad(this.header.vault, "browser-resume-v1"));
  }
  async openResume(value: Wrap) {
    const data = await read(value, salt => derive(this.key(), salt, "browser-resume-v1"),
      aad(this.header.vault, "browser-resume-v1"));
    try {
      return new TextDecoder().decode(data);
    } finally {
      data.fill(0);
    }
  }
  async wrapDevice(key: CryptoKey) {
    const iv = bytes(12);
    const data = await web.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: aad(
          "device-prf",
          this.header.vault,
          this.header.master.salt,
        ),
      },
      key,
      this.key(),
    );
    this.key();
    return { iv: encode(iv), data };
  }
  static async fromDevice(
    box: Box,
    key: CryptoKey,
    wrapped: { iv: string; data: ArrayBuffer },
  ) {
    inspect(box);
    const { format, vault, master, rescue } = box;
    const raw = await web.decrypt(
      {
        name: "AES-GCM",
        iv: decode(wrapped.iv, 12),
        additionalData: aad("device-prf", vault, master.salt),
      },
      key,
      wrapped.data,
    );
    const keys = new Keys(new Uint8Array(raw), {
      format,
      vault,
      master,
      rescue,
    });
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
    const { tag, ...fields } = manifest(box);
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
      const decoder = new TextDecoder("utf8", { fatal: true });
      const result = JSON.parse(decoder.decode(plain));
      if (!box.refs) return result;
      if (!box.chunks) throw Error();
      const next = new Map<
        number,
        { key?: string; plainHash: string; ciphertext: Wrap; ref: string }
      >();
      let size = 0;
      const load = async (i: number) => {
        const ciphertext = box.chunks![i],
          ref = box.refs![i];
        if (
          !ciphertext ||
          JSON.stringify(ciphertext).length > 250000 ||
          (size += JSON.stringify(ciphertext).length) > fileLimit ||
          (await chunkId(ciphertext)) !== ref
        )
          throw Error();
        return read(
          ciphertext,
          (s) => derive(this.key(), s, "segment-v1"),
          aad(box.vault, "segment-v1", i),
        );
      };
      if (result.segments === 2) {
        const journal = await unpack(
          result,
          box.refs.length,
          load,
          async (i, key, raw) => {
            next.set(i, {
              key,
              plainHash: await hash(raw),
              ciphertext: box.chunks![i],
              ref: box.refs![i],
            });
          },
        );
        this.key();
        this.cache = next;
        return journal;
      }
      if (result.segments !== 1) throw Error();
      const journal = result.meta;
      journal.ops = [];
      journal.history = [];
      for (const [i, ref] of box.refs.entries()) {
        const ciphertext = box.chunks[i],
          raw = await load(i);
        try {
          const [field, rows] = JSON.parse(decoder.decode(raw));
          if (
            !["ops", "history", "legacy"].includes(field) ||
            !Array.isArray(rows) ||
            rows.length > 512
          )
            throw Error();
          if (field === "legacy") journal.legacy.entries.push(...rows);
          else journal[field].push(...rows);
          next.set(i, { plainHash: await hash(raw), ciphertext, ref });
        } finally {
          raw.fill(0);
        }
      }
      this.key();
      this.cache = next;
      return journal;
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
    refs?: string[],
    chunks?: Wrap[],
  ) {
    const fields = {
      ...header,
      revision,
      device,
      change: id(),
      date: new Date().toISOString(),
      payload,
      sealed,
      ...(refs ? { refs } : {}),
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
    const box = { ...fields, tag, ...(chunks ? { chunks } : {}) };
    inspect(box);
    return box;
  }
  // Explicit v1 packing is only for legacy fixture rehearsals. Never select
  // a reader generation by journal size or presence of optional features.
  async save(
    journal: unknown,
    revision: number,
    device: string,
    layout: "auto" | "v1" | "local-edit" = "auto",
  ) {
    const refs: string[] = [],
      chunks: Wrap[] = [];
    const next = new Map<
      number,
      { key?: string; plainHash: string; ciphertext: Wrap; ref: string }
    >();
    let total = 0;
    const append = async (field: string, rows: unknown[]): Promise<void> => {
      const raw = utf.encode(JSON.stringify([field, rows]));
      try {
        if (raw.length > 180000) {
          if (rows.length < 2) throw new EnvelopeLimit();
          const mid = rows.length >> 1;
          await append(field, rows.slice(0, mid));
          return append(field, rows.slice(mid));
        }
        const i = refs.length,
          plainHash = await hash(raw);
        let hit = this.cache.get(i);
        if (hit?.key || hit?.plainHash !== plainHash) {
          const ciphertext = await seal(
            raw,
            (s) => derive(this.key(), s, "segment-v1"),
            aad(this.header.vault, "segment-v1", i),
          );
          hit = { plainHash, ciphertext, ref: await chunkId(ciphertext) };
        }
        this.key();
        next.set(i, hit);
        refs.push(hit.ref);
        chunks.push(hit.ciphertext);
        total += hit.ciphertext.data.length;
        if (total > fileLimit - 2000000 || i >= 1024) throw new EnvelopeLimit();
      } finally {
        raw.fill(0);
      }
    };
    const source = journal as Journal | undefined;
    if (source && typeof source === "object" && "version" in source && source.version !== 3)
      throw Error("Неизвестная версия журнала");
    // All journal writes, even a single opening balance without operations,
    // use the pages understood by Personal Beta. Older main refuses this
    // layout instead of ignoring initial interest or other contract fields.
    if (layout === "auto" && source?.version === 3) {
      const emit = async (
        i: number,
        key: string,
        plainHash: string,
        raw?: Uint8Array<ArrayBuffer>,
      ) => {
        let hit = this.cache.get(i);
        if (raw) {
          const ciphertext = await seal(
            raw,
            (s) => derive(this.key(), s, "segment-v1"),
            aad(this.header.vault, "segment-v1", i),
          );
          hit = { key, plainHash, ciphertext, ref: await chunkId(ciphertext) };
        }
        if (!hit || hit.key !== key || hit.plainHash !== plainHash)
          throw Error();
        this.key();
        next.set(i, hit);
        refs[i] = hit.ref;
        chunks[i] = hit.ciphertext;
        total += hit.ciphertext.data.length;
        if (total > fileLimit - 2000000) throw new EnvelopeLimit();
      };
      let index = await pack(source, this.cache, hash, emit);
      if (!index) {
        next.clear();
        refs.length = chunks.length = total = 0;
        index = await pack(source, new Map(), hash, emit);
        if (!index) throw Error();
      }
      journal = index;
    } else if (
      journal &&
      typeof journal === "object" &&
      "ops" in journal &&
      "history" in journal &&
      Array.isArray(journal.ops) &&
      Array.isArray(journal.history) &&
      journal.ops.length + journal.history.length
    ) {
      const { ops, history, ...meta } = journal;
      for (const [field, rows] of Object.entries({ ops, history }))
        for (let i = 0; i < rows.length; i += 512)
          await append(field, rows.slice(i, i + 512));
      if (
        "legacy" in meta &&
        meta.legacy &&
        typeof meta.legacy === "object" &&
        "entries" in meta.legacy &&
        Array.isArray(meta.legacy.entries)
      ) {
        const entries = meta.legacy.entries;
        for (let i = 0; i < entries.length; i += 512)
          await append("legacy", entries.slice(i, i + 512));
        meta.legacy = { ...meta.legacy, entries: [] };
      }
      journal = { segments: 1, meta };
    }
    const data = utf.encode(JSON.stringify(journal));
    try {
      const sealed = await seal(
        data,
        (s) => derive(this.key(), s, "journal"),
        aad(this.header.vault, revision),
      );
      const box = await this.sign(
        sealed,
        revision,
        revision,
        device,
        this.header,
        refs.length ? refs : undefined,
        refs.length ? chunks : undefined,
      );
      this.key();
      if (layout !== "local-edit") this.cache = next;
      return box;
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
    return this.sign(
      box.sealed,
      box.payload,
      box.revision + 1,
      device,
      {
        ...this.header,
        master,
      },
      box.refs,
      box.chunks,
    );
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
    return JSON.stringify({ fileVersion, date, box, proof });
  }
  async checkBackup(file: { date: string; box: Box; proof: string }) {
    if (fileKind(file) !== "backup") throw Error();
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
    return this.open(file.box);
  }
}
