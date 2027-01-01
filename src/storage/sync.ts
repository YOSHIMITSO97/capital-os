import {
  id,
  inspect,
  manifest,
  chunkId,
  fileLimit,
  type Box,
  type Keys,
} from "./cipher";
import { fingerprint, type Slot } from "./local";
import { personalVault, type lease } from "./vault";
import { project, type Journal } from "../core/journal";
export type Guard = ReturnType<typeof lease>;
async function request(guard: Guard, body?: string, ref?: string) {
  guard();
  const response = await fetch(ref ? "/api/vault/v1/" + ref : "/api/vault", {
    method: body ? "PUT" : "GET",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    ...(body ? { body, headers: { "Content-Type": "application/json" } } : {}),
  });
  if ([401, 403].includes(response.status)) {
    localStorage.setItem("capital-denied", "1");
    personalVault.lock();
    window.dispatchEvent(new Event("capital-denied"));
  }
  guard();
  const missingSegments = body && !ref && response.status === 412;
  if (!response.ok && response.status !== 409 && !missingSegments)
    throw Error("Сервер недоступен");
  return response;
}
async function pool(
  ids: string[],
  fn: (id: string, i: number) => Promise<void>,
) {
  let cursor = 0;
  const jobs = Array.from({ length: Math.min(ids.length, 4) }, async () => {
    try {
      while (cursor < ids.length) {
        const i = cursor++;
        await fn(ids[i], i);
      }
    } catch (e) {
      cursor = ids.length;
      throw e;
    }
  });
  await Promise.all(jobs);
}
export async function remote(guard: Guard, cache?: Box): Promise<Box | null> {
  const res = await request(guard);
  if (res.status === 204) return null;
  if (
    res.status !== 200 ||
    !res.headers.get("content-type")?.startsWith("application/json")
  )
    throw Error();
  const text = await res.text();
  guard();
  if (text.length > 800000) throw Error();
  const box = JSON.parse(text);
  inspect(box);
  if (box.chunks) throw Error();
  if (box.refs) {
    const chunks: NonNullable<Box["chunks"]> = [];
    let size = 0;
    await pool(box.refs, async (ref, i) => {
      guard();
      const idx = cache?.refs?.indexOf(ref) ?? -1;
      let part = cache?.chunks?.[idx];
      if (!part) {
        const res = await request(guard, undefined, ref);
        if (res.status !== 200) throw Error();
        part = await res.json();
      }
      if (
        !part ||
        (size += JSON.stringify(part).length) > fileLimit ||
        (await chunkId(part)) !== ref
      )
        throw Error();
      guard();
      chunks[i] = part;
    });
    box.chunks = chunks;
  }
  return box;
}
export const synced = (box: Box, backup = 0): Slot => ({
  box,
  base: box.change,
  baseTag: box.tag,
  stamp: id(),
  dirty: 0,
  synced: Date.now(),
  backup,
});
export async function unseal(keys: Keys, box: Box) {
  const journal: Journal = await keys.open(box);
  project(journal);
  return journal;
}
export async function synchronize(slot: Slot, keys: Keys, guard: Guard) {
  const other = await remote(guard, slot.box);
  guard();
  if (other) {
    if (other.vault !== slot.box.vault) return { conflict: other };
    if (other.change === slot.box.change) {
      await keys.verify(other);
      if (other.tag !== slot.box.tag) throw Error();
      return { next: synced(other, slot.backup) };
    }
    if (other.change === slot.base) {
      if (other.tag !== slot.baseTag) throw Error();
      if (slot.baseHash) {
        if ((await fingerprint(other)) !== slot.baseHash)
          throw Error("Повреждён серверный снимок");
      } else await keys.verify(other);
      guard();
    }
    if (other.change !== slot.base) {
      if (
        slot.dirty ||
        other.revision <= slot.box.revision ||
        JSON.stringify(other.master) !== JSON.stringify(slot.box.master)
      )
        return { conflict: other };
      const journal = await unseal(keys, other);
      guard();
      return { next: synced(other, slot.backup), journal };
    }
  } else if (slot.base) throw Error("Пропал серверный снимок");
  if (!slot.dirty) throw Error();
  const refs = slot.box.refs ?? [];
  const existing = new Set(other?.refs);
  const index = new Map(refs.map((ref, i) => [ref, i]));
  const upload = async (ref: string) => {
    const part = slot.box.chunks?.[index.get(ref)!];
    if (!part || (await chunkId(part)) !== ref) throw Error();
    if ((await request(guard, JSON.stringify(part), ref)).status !== 204)
      throw Error();
  };
  await pool(
    refs.filter((ref) => !existing.has(ref)),
    upload,
  );
  const packet = JSON.stringify({
    base: slot.base,
    baseTag: slot.baseTag,
    box: manifest(slot.box),
  });
  let result = await request(guard, packet);
  if (result.status === 412) {
    // The replica reports at least one referenced segment missing. A segment
    // reused from our cache may be absent despite its reference in the head.
    // Restage the skipped parts once. Never advance the expected base on retry.
    const skipped = refs.filter((ref) => existing.has(ref));
    if (skipped.length) {
      await pool(skipped, upload);
      result = await request(guard, packet);
    }
  }
  if (result.status === 409) {
    const conflict = await remote(guard);
    if (conflict) return { conflict };
  }
  if (result.status !== 204) throw Error();
  return { next: synced(slot.box, slot.backup) };
}
