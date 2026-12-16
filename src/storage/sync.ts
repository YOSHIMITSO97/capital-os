import { id, inspect, type Box, type Keys } from "./cipher";
import { fingerprint, type Slot } from "./local";
import { personalVault, type lease } from "./vault";
import { project, type Journal } from "../core/journal";
export type Guard = ReturnType<typeof lease>;
async function request(guard: Guard, body?: string) {
  guard();
  const response = await fetch("/api/vault", {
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
  if (!response.ok && response.status !== 409) throw Error("Сервер недоступен");
  return response;
}
export async function remote(guard: Guard): Promise<Box | null> {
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
  const other = await remote(guard);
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
  const result = await request(
    guard,
    JSON.stringify({ base: slot.base, baseTag: slot.baseTag, box: slot.box }),
  );
  if (result.status === 409) {
    const conflict = await remote(guard);
    if (conflict) return { conflict };
  }
  if (result.status !== 204) throw Error();
  return { next: synced(slot.box, slot.backup) };
}
