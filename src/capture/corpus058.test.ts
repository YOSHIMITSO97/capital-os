import { createHash } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { expect, it } from "vitest";
import { archive, documents } from "../../scripts/capture-corpus.mjs";
import { blank, project } from "../core/journal";
import { documentText } from "./localDocuments";
import { makeRows, stage, commitRows, undo } from "./model";
import { csvRows, gridOf, parseGrid } from "./statements";
import { parseCapture } from "./parseCapture";

const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

it("C46 · 30 разных документов, фиксированные контрольные суммы и итог в копейках", () => {
  const zip = archive();
  const files = unzipSync(zip);
  expect(sha(zip)).toBe(sha(archive()));
  const sums = strFromU8(files.SHA256SUMS).trim().split("\n");
  expect(sums).toHaveLength(32);
  // Pin the 30 input documents, allowing the owner's instructions to evolve.
  expect(sha(Buffer.from(sums.slice(0, 30).join("\n") + "\n"))).toBe(
    "ddfa5ec1eb013213b3f30e880a5ea96b7d0faf2839cc2c7e53fc25ed795faa19",
  );
  for (const pair of sums) {
    const [checksum, path] = pair.split("  ");
    expect(sha(files[path])).toBe(checksum);
  }
  const input = documents();
  expect(input).toHaveLength(30);
  expect(new Set(input.map((d) => sha(files[d.name]))).size).toBe(30);
  expect(new Set(input.map((d) => d.date)).size).toBe(30);
  expect(new Set(input.map((d) => d.title)).size).toBe(30);
  const expected = strFromU8(files["expected.tsv"]).trim().split("\n").slice(1);
  expect(expected).toHaveLength(30);
  let balance = 0;
  input.forEach(({ name, date, cents, bytes, title }, i) => {
    expect(sha(bytes)).toBe(sha(files[name]));
    const cells = expected[i].split("\t");
    expect([cells[0], cells[1], cells[3], Number(cells[5]), cells[7]]).toEqual([
      name,
      date,
      title,
      cents,
      "NOT TESTED",
    ]);
    balance += cents;
    expect(cells[6]).toBe((balance / 100).toFixed(2).replace(".", ","));
  });
  const totals = (kind: string) => {
    const entries = input.filter((d) => d.kind === kind);
    return [entries.length, entries.reduce((s, d) => s + d.cents, 0)];
  };
  expect([
    totals("account"),
    totals("income"),
    totals("expense"),
    balance,
  ]).toEqual([[1, 5000000], [8, 4990811], [21, -4072930], 5917881]);
});

it("C46, C54, C57, C58 · 22 текстовых файла, точность, повтор и отмена", async () => {
  // The full batch including XLSX and PDF is exercised with browser readers.
  const day = "2026-01-01";
  const input = documents().filter((d) => /\.(?:txt|csv|tsv)$/.test(d.name));
  const data = input.map((d) => {
    const text = documentText(d.bytes);
    const plain = d.name.endsWith(".txt");
    const candidates = plain
      ? parseCapture(text, day)
      : parseGrid(gridOf(csvRows(text))!, day);
    expect(candidates, d.name).toHaveLength(1);
    expect(candidates[0], d.name).toMatchObject({
      kind: d.kind,
      date: d.date,
      amount: Math.abs(d.cents) / 100,
      currency: "RUB",
    });
    if (!plain) expect(candidates[0].title, d.name).toBe(d.title);
    return {
      source: plain ? "Текст" : "CSV",
      text: plain ? text : candidates[0].snippet,
      candidates,
    };
  });
  const before = blank();
  const rows = await makeRows(before, data);
  expect(rows).toHaveLength(22);
  expect(rows.every((row) => !row.skip && !row.conflict)).toBe(true);
  expect(stage(before, rows).projection?.wealth).toBe(6026762);
  expect(before).toEqual(blank());
  const saved = await commitRows(
    before,
    rows.map((r) => ({ ...r, accept: true })),
  );
  expect(project(saved).wealth).toBe(6026762);
  expect(saved.items).toMatchObject([
    {
      kind: "account",
      name: input[0].title,
      opening: 5000000,
      date: input[0].date,
    },
  ]);
  expect(saved.ops).toHaveLength(21);
  for (const d of input.slice(1)) {
    const op = saved.ops.find((o) => o.date === d.date);
    expect(op, d.name).toMatchObject({
      kind: d.kind,
      amount: Math.abs(d.cents),
      plan: false,
      void: false,
      from: saved.items[0].key,
      to: "",
    });
  }
  const replay = await makeRows(saved, [...data].reverse());
  expect(replay.every((r) => r.skip && r.duplicate)).toBe(true);
  expect(() => stage(saved, replay)).toThrow("Нет выбранных записей");
  const reversed = await undo(saved);
  expect(reversed).toMatchObject({ items: [], ops: [] });
  const fresh = await makeRows(reversed, data);
  expect(fresh.every((r) => !r.skip && !r.duplicate)).toBe(true);
  const reinstated = await commitRows(
    reversed,
    fresh.map((r) => ({ ...r, accept: true })),
  );
  expect(reinstated.capture?.entries).toHaveLength(2);
  expect(project(reinstated).wealth).toBe(6026762);
});
