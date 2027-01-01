import { describe, expect, it } from "vitest";
import { blank, project, type Journal } from "../core/journal";
import { today } from "../core/time";
import {
  clean,
  commitReady,
  commitRows,
  makeRows,
  partitionRows,
  reviewLinks,
  undo,
  type Row,
} from "./model";
import { parseCapture } from "./parseCapture";

function input(text: string) {
  return {
    text,
    source: "Текст или диктовка",
    candidates: parseCapture(text, today()),
  };
}
function reopen(j: Journal): Journal {
  return JSON.parse(JSON.stringify(j));
}

describe("Capture · reversal and independent pending work", () => {
  it("detaches a pending expense from a reversed account and requires a fresh review after relinking", async () => {
    const source = input("Наличные 122 ₽\nОбед 733 ₽\nПремия 100 ₽");
    const j = blank();
    const saved = await commitReady(j, await makeRows(j, [source]));
    const linked = saved.capture!.draft![0];
    const account = saved.items[0].key;
    expect(linked).toMatchObject({ amount: 733, from: account });
    saved.capture!.preferred = account;
    const before = reopen(saved);
    const reverted = reopen(await undo(saved));
    expect(reopen(saved)).toEqual(before);
    expect(reverted.capture!.preferred).toBeUndefined();
    const [row] = reverted.capture!.draft!;
    expect(row).toMatchObject({
      id: linked.id,
      amount: 733,
      from: "",
      accept: false,
    });
    expect(partitionRows(reverted, [row]).reasons[row.id]).toBe(
      "Выберите счёт",
    );
    expect(project(reverted).wealth).toBe(0);
    const retried = await makeRows(reverted, [source], reverted.capture!.draft);
    expect(retried.filter((r) => r.amount === 733 && !r.skip)).toHaveLength(1);
    const replacement = retried.find((r) => r.kind === "account")!;
    expect(replacement.id).not.toBe(account);
    expect(retried[0].from).toBe(replacement.id);
    // Even when the replacement has enough funds, the old approval is stale.
    replacement.amount = 1000;
    expect(partitionRows(reverted, retried).review).toEqual(
      retried.slice(0, 2),
    );
    const posted = await commitReady(
      reverted,
      retried.map((r) => ({ ...r, accept: true })),
    );
    expect(posted.ops.filter((o) => o.amount === 73300)).toHaveLength(1);
    expect(project(posted).wealth).toBe(36700);
    const repeated = await makeRows(reopen(posted), [source]);
    expect(partitionRows(posted, repeated).ready).toHaveLength(0);
  });

  it("retains a saved draft omitted by a different local batch, including on partial confirmation", async () => {
    const j = blank();
    const [old] = await makeRows(j, [input("Обед 733 ₽")]);
    j.capture = { entries: [], draft: [clean(old)] };
    const separate = await makeRows(j, [input("Наличные 1200 ₽")]);
    const [pending] = await makeRows(j, [input("Ужин 140 ₽")]);
    const all = await commitRows(j, separate);
    expect(all.capture?.draft).toEqual(j.capture.draft);
    const some = await commitReady(j, [...separate, pending]);
    expect(some.capture?.draft?.map((r) => r.id).sort()).toEqual(
      [old.id, pending.id].sort(),
    );
    expect(some.ops).toHaveLength(0);
    const reopened = reopen(some);
    const corrected = reopened.capture!.draft!.map((r) => ({
      ...r,
      from: some.items[0].key,
    }));
    const done = await commitReady(reopened, corrected);
    expect(done.capture!.draft).toBeUndefined();
    expect(project(done).expenses).toBe(87300);
  });

  it("clears only removed targets and destinations, without converting a correction into a new account", async () => {
    const j = blank();
    const first = await commitReady(
      j,
      await makeRows(j, [input("Наличные 1200 ₽")]),
    );
    const [base] = await makeRows(first, [input("Наличные 500 ₽")]);
    const second = { ...base, title: "Кошелёк", target: "", accept: true };
    const saved = await commitReady(first, [second]);
    const from = first.items[0].key;
    const [row] = await makeRows(saved, [input("Обед 150 ₽")]);
    const transfer: Row = {
      ...row,
      kind: "transfer",
      from,
      to: second.id,
      accept: true,
    };
    const correction: Row = {
      ...row,
      kind: "account",
      id: "correction",
      target: second.id,
      accept: true,
    };
    saved.capture!.preferred = from;
    saved.capture!.draft = [transfer, correction].map(clean);
    const reverted = await undo(reopen(saved));
    expect(reverted.capture!.preferred).toBe(from);
    const [updated, detached] = reverted.capture!.draft!;
    expect(updated).toMatchObject({ from, to: "", accept: false });
    expect(detached).toMatchObject({ target: "", accept: false });
    expect(partitionRows(reverted, [updated, detached]).ready).toEqual([]);
  });

  it("blocks undo when later preferences depend on the imported account or goal", async () => {
    const j = blank();
    const [row] = await makeRows(j, [input("Наличные 1200 ₽")]);
    const goal: Row = {
      ...row,
      id: "new-goal",
      ref: "new-goal",
      kind: "goal",
      title: "Цель",
      fields: { goalDate: today() },
      accept: true,
    };
    const saved = await commitReady(j, [row, goal]);
    await expect(
      undo({ ...saved, signature: { reserve: row.id } }),
    ).rejects.toThrow(/резерв/);
    await expect(
      undo({ ...saved, signature: { goals: { [goal.id]: "synthetic" } } }),
    ).rejects.toThrow(/фото/);
    await expect(undo({...saved, signature: {covers: {
      [goal.id]: {scene:"car",x:45,y:52,zoom:1,dim:23,usePhoto:false},
    }}})).rejects.toThrow(/оформление/);
    const unlinked = await undo({ ...saved, signature: { theme: "dark" } });
    expect(unlinked.signature?.theme).toBe("dark");
  });

  it("rechecks a restored local edit without overwriting the unsaved amount or its pending account", async () => {
    const j = blank();
    const [opening, expense] = await makeRows(j, [
      input("Наличные 122 ₽\nОбед 733 ₽"),
    ]);
    const draft = [opening, { ...expense, amount: 80, accept: true }];
    expect(reviewLinks(j, draft)).toBe(draft);
    const reverted = await undo(await commitReady(j, [opening]));
    const [local] = reviewLinks(reverted, [draft[1]]);
    expect(local).toMatchObject({
      amount: 80,
      from: "",
      accept: false,
      manual: true,
    });
    expect(draft[1].from).toBe(opening.id);
  });

  it("never carries approval over a financial field removed by the existing redaction rules", async () => {
    const j = blank();
    const [row] = await makeRows(j, [input("Наличные 1200 ₽")]);
    const edit = { ...row, fields: { available: "1000000000" }, accept: true };
    expect(partitionRows(j, [edit]).ready).toHaveLength(0);
    const stored = clean(edit);
    expect(JSON.stringify(stored)).not.toContain("1000000000");
    expect(stored.accept).toBe(false);
    expect(stored.issues[0]).toMatch(/реквизит/);
    expect(clean(stored).issues).toEqual(stored.issues);
    expect(partitionRows(j, [stored]).ready).toHaveLength(0);
    await expect(commitRows(j, [stored])).rejects.toThrow();
  });

  it("enforces 500 at the write boundary after resuming a large batch and adding an account", async () => {
    const j = blank();
    const [opening, row] = await makeRows(j, [
      input("Наличные 100000 ₽\nОбед 1 ₽"),
    ]);
    const lines = Array.from({ length: 500 }, (_, i) => ({
      ...row,
      id: "row" + i,
      ref: "expense" + i,
    }));
    await expect(commitRows(j, [opening, ...lines])).rejects.toThrow(/500/);
    expect(j).toEqual(blank());
    const result = await commitReady(j, [opening, ...lines]);
    expect(result.capture?.entries[0].rows).toHaveLength(500);
    expect(result.capture?.draft).toHaveLength(1);
    const finished = await commitReady(result, result.capture!.draft!);
    expect(finished.ops).toHaveLength(500);
    expect(project(finished).expenses).toBe(50000);
  });
});
