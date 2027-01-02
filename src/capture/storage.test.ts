import { describe, it, expect } from "vitest";
import { blank, project, type Journal } from "../core/journal";
import { today } from "../core/time";
import {
  Keys,
  id,
  recoveryCode,
  inspect,
  envelopeSize,
  maxBytes,
  EnvelopeLimit,
} from "../storage/cipher";
import { unseal } from "../storage/sync";
import { frame, photoURL, widgets } from "../signature/preferences";
import { commitRows, makeRows, stage, clean, undo } from "./model";
import { parseCapture, type Candidate } from "./parseCapture";

// A 2×2 blue JPEG generated from an empty browser canvas. No user photographs.
const photo =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAkGBwgHBgkIBwgKCgkLDRYPDQwMDRsUFRAWIB0iIiAdHx8kKDQsJCYxJx8fLT0tMTU3Ojo6Iys/RD84QzQ5Ojf/2wBDAQoKCg0MDRoPDxo3JR8lNzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzf/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCQAWgN/9k=";
const day = today();
const password = "synthetic storage fixture · no credentials";
const opDoc = () => {
  const text = "Продукты 3200, транспорт 500. Получил премию 4900 рублей.";
  return {
    text,
    source: "Текст или диктовка",
    candidates: parseCapture(text, day),
  };
};
async function fixture() {
  const initial = blank();
  const open: Candidate = {
    kind: "account",
    title: "Синтетический счёт",
    amount: 8000.45,
    date: day,
    currency: "RUB",
    fields: {},
    issues: [],
    snippet: "temporary source",
  };
  const j = await commitRows(
    initial,
    await makeRows(initial, [
      { source: "Текст", text: "opening", candidates: [open] },
    ]),
  );
  const key = j.items[0].key;
  j.goals = [
    {
      id: "goal",
      name: "Тестовая цель",
      target: 2500000,
      due: day,
      linked: key,
      saved: 0,
    },
  ];
  j.signature = {
    theme: "dark",
    enabled: true,
    illustrations: true,
    motion: 0,
    look: "depth",
    lite: true,
    covers: { goal: {scene:"travel", x:23, y:81, zoom:1.9, dim:34, usePhoto:true} },
    order: [...widgets].reverse(),
    off: [widgets[1]],
    reserve: key,
    backgrounds: { light: "arctic-blue", dark: "custom" },
    photos: { dark: { ...frame, src: photo, zoom: 1.75, brightness: 88 } },
    goals: { goal: photo },
  };
  const batch = await makeRows(j, [opDoc()]);
  const posted = await commitRows(
    j,
    batch.map((r) => ({ ...r, accept: true })),
  );
  const incomplete = "Остаток кредита миллион двести.";
  const draft = await makeRows(posted, [
    {
      source: "Текст",
      text: incomplete,
      candidates: parseCapture(incomplete, day),
    },
  ]);
  const profile: Journal = {
    ...posted,
    capture: { ...posted.capture!, preferred: key, draft: draft.map(clean) },
  };
  return { profile, prior: j };
}
describe("CAPITAL Capture · original protected journal format", () => {
  it("reopens a posted batch, private preferences, goal photo and a pending draft using new keys", async () => {
    const { profile } = await fixture();
    const device = id(),
      code = recoveryCode(),
      first = await Keys.create(password, code);
    const box = await first.save(profile, 1, device);
    first.lock();
    expect(box.chunks?.length).toBeGreaterThan(0);
    inspect(box);
    const raw = JSON.stringify(box);
    for (const marker of [
      profile.items[0].name,
      profile.goals[0].name,
      photo,
      "Продукты",
      "Тестовая цель",
      "Остаток кредита",
      "arctic-blue",
    ])
      expect(raw).not.toContain(marker);
    const copy = JSON.parse(raw);
    const keys = await Keys.unlock(copy, password);
    try {
      const restored = await unseal(keys, copy);
      expect(restored).toEqual(JSON.parse(JSON.stringify(profile)));
      expect(project(restored)).toMatchObject({
        income: 490000,
        expenses: 370000,
        wealth: 920045,
      });
      expect(restored.signature).toEqual(profile.signature);
      expect(restored.signature?.order).toEqual([...widgets].reverse());
      expect(photoURL(restored.signature?.goals?.goal)).toBe(photo);
      expect(photoURL(restored.signature?.photos?.dark.src)).toBe(photo);
      expect(restored.capture?.draft?.[0]).toMatchObject({
        kind: "loan",
        snippet: "",
        original: "",
      });
      expect(restored.capture?.draft?.[0].amount).toBeUndefined();
      expect(() => stage(restored, restored.capture!.draft!)).toThrow();
      const replay = await makeRows(restored, [opDoc()]);
      expect(replay.every((r) => r.skip && r.duplicate)).toBe(true);
    } finally {
      keys.lock();
    }
  }, 20000);
  it("validates an exported backup by recovery code and persists a guarded undo across another restart", async () => {
    const { profile, prior } = await fixture();
    const code = recoveryCode(),
      keys = await Keys.create(password, code);
    const original = await keys.save(profile, 1, id());
    const file = JSON.parse(await keys.backup(original));
    keys.lock();
    const recovered = await Keys.unlock(file.box, code, true);
    try {
      await recovered.checkBackup(file);
      const restored = await unseal(recovered, file.box);
      expect(project(restored).wealth).toBe(920045);
      const changed = structuredClone(restored);
      changed.goals[0].target += 100;
      await expect(undo(changed)).rejects.toThrow();
      const reverted = await undo(restored);
      expect(reverted.items).toEqual(prior.items);
      expect(reverted.ops).toEqual(prior.ops);
      expect(reverted.signature).toEqual(profile.signature);
      expect(reverted.capture?.draft).toEqual(restored.capture?.draft);
      const next = await recovered.save(reverted, 2, id());
      const session = await Keys.unlock(next, password);
      try {
        const reopened = await unseal(session, next);
        expect(project(reopened).wealth).toBe(800045);
        expect(reopened.capture?.entries[0].reversed).toBeTruthy();
        expect(reopened.signature?.goals?.goal).toBe(photo);
      } finally {
        session.lock();
      }
    } finally {
      recovered.lock();
    }
  }, 20000);
  it("keeps the previous revision recoverable, paginates large attachments and refuses oversized v1 output", async () => {
    const { profile } = await fixture();
    const code = recoveryCode(),
      keys = await Keys.create(password, code);
    try {
      const device = id(),
        box = await keys.save(profile, 1, device);
      expect(envelopeSize(box)).toBeLessThan(maxBytes);
      const heavy = structuredClone(profile);
      // Synthetic, size-only attachment payloads just under the app's per-image cap.
      for (let i = 0; i < 16; i++) {
        const name = "bulk-" + i;
        heavy.goals.push({ ...profile.goals[0], linked: "", id: name, name });
        heavy.signature!.goals![name] =
          "data:image/jpeg;base64," + "A".repeat(46996);
      }
      await expect(keys.save(heavy, 2, device, "v1")).rejects.toBeInstanceOf(
        EnvelopeLimit,
      );
      const newer = await keys.save(heavy, 2, device);
      expect(envelopeSize(newer)).toBeLessThan(maxBytes);
      expect(await unseal(keys, newer)).toEqual(
        JSON.parse(JSON.stringify(heavy)),
      );
      const file = JSON.parse(await keys.backup(box));
      await keys.checkBackup(file);
      const restored = await unseal(keys, file.box);
      expect(project(restored).wealth).toBe(920045);
      expect(restored.goals).toHaveLength(1);
      expect(restored.capture?.entries).toHaveLength(2);
    } finally {
      keys.lock();
    }
  }, 20000);
});
