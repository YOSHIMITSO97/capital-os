import { afterEach, expect, it, vi } from "vitest";
import { blank, defaults } from "../core/journal";
import { Keys, id, manifest, recoveryCode, type Box } from "./cipher";
import { edited } from "./local";
import { synchronize, synced, unseal } from "./sync";

afterEach(() => {
  vi.unstubAllGlobals();
});

const guard = () => {};

// A loopback-free model of the Worker's 204/409/412 contract. All data is
// generated in memory. Publish never mutates the head on a failed CAS.
async function replica() {
  const keys = await Keys.create(id(), recoveryCode()),
    device = id();
  const day = "2023-01-02",
    book = blank();
  book.items.push({
    key: "a",
    kind: "account",
    type: "Вклад",
    name: "Счёт",
    opening: 10000,
    archived: false,
    date: day,
    term: 0,
    due: "",
    payment: 0,
    rate: 0,
  });
  book.ops.push({
    ...defaults,
    id: "1",
    date: day,
    kind: "expense",
    amount: 101,
    from: "a",
    to: "",
  });
  const base = await keys.save(book, 1, device);
  book.items[0].name = "Счёт B";
  const updated = await keys.save(book, 2, device);
  book.items[0].name = "Счёт C";
  const peer = await keys.save(book, 2, id());
  const pending = edited(synced(base), updated);
  const shared = updated.refs!.find((ref) => base.refs!.includes(ref))!;
  expect(shared).toBeTruthy();
  const chunks = new Map<string, unknown>();
  const preload = (box: Box) =>
    box.refs!.forEach((ref, i) => chunks.set(ref, box.chunks![i]));
  preload(base);
  const state = {
    head: manifest(base),
    headers: 0,
    uploads: [] as string[],
    raceAt: 0,
    loseReply: false,
    refuse: false,
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const ref = url.split("/api/vault/v1/")[1];
    if (init.method === "GET")
      return Response.json(ref ? chunks.get(ref) : state.head);
    expect(init.method).toBe("PUT");
    const data = JSON.parse(String(init.body));
    const reply = (status: number) => new Response(null, { status });
    if (ref) {
      state.uploads.push(ref);
      chunks.set(ref, data);
      return reply(204);
    }
    state.headers++;
    if (state.headers === state.raceAt) {
      preload(peer);
      state.head = manifest(peer);
    }
    if (data.base !== state.head.change || data.baseTag !== state.head.tag)
      return reply(409);
    if (state.refuse || data.box.refs.some((key: string) => !chunks.has(key)))
      return reply(412);
    state.head = data.box;
    if (state.loseReply) throw Error("lost reply");
    return reply(204);
  });
  return { state, keys, shared, pending, chunks, peer };
}

it("restores shared segments reported missing by the replica, keeping the original CAS", async () => {
  const { state, keys, shared, pending, chunks } = await replica();
  chunks.delete(shared);
  const result = await synchronize(pending, keys, guard);
  expect(state.headers).toBe(2);
  expect(state.uploads.filter((x) => x === shared)).toHaveLength(1);
  expect(result.next?.dirty).toBe(0);
  expect(state.head).toEqual(manifest(pending.box));
  const remote = {
    ...state.head,
    chunks: state.head.refs!.map((x) => chunks.get(x)),
  } as Box;
  expect((await unseal(keys, remote)).items[0].name).toBe("Счёт B");
});

it("keeps local work pending on repeated 412 and stops after one repair attempt", async () => {
  const { state, keys, pending } = await replica();
  state.refuse = true;
  await expect(synchronize(pending, keys, guard)).rejects.toThrow();
  expect(state.headers).toBe(2);
  expect(state.head.change).toBe(pending.base);
  expect(pending.dirty).toBe(1);
});

it.each([1, 2])(
  "a second writer winning publish attempt %i returns both journals",
  async (attempt) => {
    const { state, keys, pending, peer, shared, chunks } = await replica();
    if (attempt === 2) chunks.delete(shared);
    state.raceAt = attempt;
    const { next, conflict } = await synchronize(pending, keys, guard);
    expect(next).toBeUndefined();
    expect(state.headers).toBe(attempt);
    expect(conflict).toEqual(peer);
    expect((await unseal(keys, conflict!)).items[0].name).toBe("Счёт C");
    expect((await unseal(keys, pending.box)).items[0].name).toBe("Счёт B");
    expect(pending.dirty).toBe(1);
  },
);

it("a lost response after publishing a segmented head can be retried without another write", async () => {
  const { state, keys, pending } = await replica();
  state.loseReply = true;
  await expect(synchronize(pending, keys, guard)).rejects.toThrow("lost reply");
  expect(pending.dirty).toBe(1);
  const before = state.uploads.length;
  const { next } = await synchronize(pending, keys, guard);
  expect(next?.base).toBe(pending.box.change);
  expect(next?.dirty).toBe(0);
  expect(state.headers).toBe(1);
  expect(state.uploads).toHaveLength(before);
});
