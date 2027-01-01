import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// Only first-column IDs define records. References in examples or other
// columns must not make a missing contract look present.
const base = resolve("docs/foundation");
function read(file: string) {
  return readFileSync(resolve(base, file + ".md"), "utf8");
}
function rows(file: string) {
  return read(file)
    .split(/\r?\n/)
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}
function registry(file: string) {
  return rows(file).filter(([id]) => /^[A-Z]+-?\d+$/.test(id));
}
function series(prefix: string, count: number, width = 2) {
  return Array.from(
    { length: count },
    (_, i) => prefix + String(i + 1).padStart(width, "0"),
  );
}
const standards = [
  ...series("UI-", 8, 3),
  ...series("UX-", 3, 3),
  ...series("FIN-", 5, 3),
  "QA-001",
];
const features = series("C", 61);
const requirements = [
  ...standards,
  ...series("R", 57, 3),
  ...features,
  ...series("F", 13),
  ...series("D", 20),
];
const regressions = [...series("BUG-", 12), ...series("AUD-", 24)];
const req = registry("REQUIREMENTS");
const controls = registry("STANDARDS");
const contracts = registry("FEATURES");
const issues = registry("REGRESSIONS");
const ids = (records: string[][]) => records.map(([id]) => id);

it("preserves the original 168 contracts, 17 standards and 61 functions once each", () => {
  expect(ids(req).sort()).toEqual([...requirements].sort());
  expect(ids(controls).sort()).toEqual([...standards].sort());
  expect(ids(contracts)).toEqual(features);
  const names = new Map(req.map(([id, name]) => [id, name]));
  for (const [id, name] of [...controls, ...contracts]) {
    expect(names.get(id), id).toBe(name);
  }
  for (const row of req) {
    expect(row, row[0]).toHaveLength(row[0].startsWith("R") ? 6 : 4);
    expect(row.every(Boolean), row[0]).toBe(true);
  }
});

it("keeps historical status distinct from current verification in the feature registry", () => {
  const meaning: Record<string, string> = {
    I: "IMPLEMENTED",
    V: "VERIFIED",
    P: "PARTIALLY IMPLEMENTED",
    M: "MISSING",
    A: "REQUIRES API",
    R: "REQUIRES REFACTORING",
    B: "BLOCKED",
  };
  const matrix = rows("../capture/MATRIX").filter(
    (row) => row.length === 10 && Object.values(meaning).includes(row[8]),
  );
  expect(matrix).toHaveLength(features.length);
  contracts.forEach((row, i) => {
    const [id, name, main, beta, evidence, check] = row;
    expect(row, id).toHaveLength(6);
    expect([name, main, meaning[beta]], id).toEqual([
      matrix[i][0],
      matrix[i][1],
      matrix[i][8],
    ]);
    expect(evidence, id).toMatch(/^\[.+?\]\(\.\.\/\.\.\/(?:src|e2e)\/.+\)$/);
    expect(check, id).toBeTruthy();
  });
});

it("keeps regression history and requires explicit links to known controls", () => {
  expect(ids(issues)).toEqual(
    expect.arrayContaining([...regressions, ...series("EF-", 19)]),
  );
  const issueIds = new Set(ids(issues));
  expect(issueIds.size).toBe(issues.length);
  const known = new Set([
    ...requirements,
    ...ids(issues),
    ...series("MATH-", 36),
  ]);
  for (const row of [
    ...issues,
    ...controls,
    ...req.filter(([id]) => /^[RFD]\d/.test(id)),
  ]) {
    const [id] = row;
    expect(row, id).toHaveLength(
      issueIds.has(id) ? 5 : id.startsWith("R") ? 6 : 4,
    );
    expect(row.every(Boolean), id).toBe(true);
    for (const target of row.at(-1)!.split(/,\s*/)) {
      expect(known.has(target) && target !== id, id + " → " + target).toBe(
        true,
      );
    }
  }
});

it("resolves all local evidence links in the registries", () => {
  for (const file of [
    "REQUIREMENTS",
    "STANDARDS",
    "FEATURES",
    "REGRESSIONS",
    "FINANCE",
  ]) {
    for (const [, target] of read(file).matchAll(
      /\]\(([^)#]+)(?:#[^)]*)?\)/g,
    )) {
      if (/^https?:/.test(target)) continue;
      const path = resolve(base, target);
      expect(
        statSync(path, { throwIfNoEntry: false })?.isFile(),
        file + " → " + target,
      ).toBe(true);
    }
  }
});

it("maps each of the 36 financial checks to an identified test and scope", () => {
  const cases = registry("FINANCE");
  expect(ids(cases)).toEqual(series("MATH-", 36));
  for (const row of cases) {
    const [id, status, result, link] = row;
    expect(row, id).toHaveLength(4);
    expect(["Ядро", "Частично", "Эталон"]).toContain(status);
    expect(result.length).toBeGreaterThan(20);
    const file = link.match(/\]\((\.\.\/\.\.\/src\/core\/\w+\.test\.ts)\)$/);
    expect(file, id).toBeTruthy();
    const code = readFileSync(resolve(base, file![1]), "utf8");
    expect(
      code
        .split("\n")
        .some((line) => line.includes('"MATH-') && line.includes(id)),
      id,
    ).toBe(true);
  }
});
