import { test, expect } from "vitest";
import { evaluateQuests, reviseQuest, type Quest } from "./quests";

const now = new Date("2027-01-01T21:00:00Z");
const goal: Quest = {
  id: "a", owner: "u", kind: "side", area: "career", period: "year",
  kpi: "Задачи", unit: "шт", direction: "up", baseline: 0, target: 10,
  actual: 5, measuredOn: "2027-01-01", deadline: "2027-01-01",
  zone: "Europe/Moscow", milestones: [5, 8], priority: 2, dependencies: [],
};
const run = (...items: Quest[]) => evaluateQuests("u", items, now);
const second = { ...goal, id: "b", priority: 1 };

test("independent priorities, thresholds and local midnight", () => {
  const [b, a] = run(goal, { ...second, zone: "UTC" });
  expect(b.id).toBe("b");
  expect(b.overdue).toBe(false);
  expect(a.overdue).toBe(true);
  expect(a.progress).toBe(0.5);
  expect(a.nextMilestone).toBe(8);
});

test("declining KPI and overshoot", () => {
  const down: Quest = { ...goal, direction: "down", baseline: 10, target: 0, milestones: [8, 3] };
  expect(run(down)[0].nextMilestone).toBe(3);
  expect(run({ ...down, actual: -1 })[0].progress).toBe(1);
  expect(run({ ...down, actual: 12 })[0].progress).toBe(0);
});

test("blocking propagates and clears", () => {
  const b = { ...second, dependencies: ["a"], actual: 10 };
  const c = { ...b, id: "c", dependencies: ["b"] };
  expect(run(goal, b, c)[1].blockedBy[0]).toBe("b");
  expect(run({ ...goal, actual: 10 }, b, c).every(x => x.completed && !x.overdue)).toBe(true);
});

test("foreign, missing and cyclic links", () => {
  expect(() => run(goal, { ...second, owner: "v" })).toThrow();
  expect(() => run({ ...goal, dependencies: ["b"] })).toThrow();
  expect(() => run({ ...goal, dependencies: ["b"] }, { ...second, dependencies: ["a"] })).toThrow();
  expect(() => run(goal, { ...second, parent: "a" })).toThrow();
  expect(run(goal, { ...second, parent: "a", period: "quarter", actual: 10 })[0].completed).toBe(true);
});

test("invalid dates and scales", () => {
  expect(() => run({ ...goal, deadline: "2027-02-29" })).toThrow();
  expect(() => run({ ...goal, target: 0 })).toThrow();
  expect(() => run({ ...goal, actual: Infinity })).toThrow();
});

test("retries, competing edits and previous values", () => {
  const edit = { command: "one", goal, base: 0 };
  const first = reviseQuest("u", [], edit, now);
  const updated = { ...goal, priority: 1 };
  const next = reviseQuest("u", first, { command: "two", goal: updated, base: 1 }, now);
  expect(next[0].goal.priority).toBe(2);
  expect(next[1].goal.priority).toBe(1);
  expect(reviseQuest("u", next, edit, now)).toBe(next);
  expect(() => reviseQuest("u", next, { ...edit, goal: updated }, now)).toThrow();
  expect(() => reviseQuest("u", next, { ...edit, command: "three", base: 1 }, now)).toThrow();
});

test("rejects unknown areas in imported goals and edits", () => {
  const invalid = { ...goal, area: "unknown" } as unknown as Quest;
  expect(() => run(invalid)).toThrow("Invalid area");
  expect(() => reviseQuest("u", [], {command: "bad", goal: invalid, base: 0}, now))
    .toThrow("Invalid area");
});

test("command retry across JSON round trip preserves optional parent semantics", () => {
  const edit = { command: "one", goal: { ...goal, parent: undefined }, base: 0 };
  const saved = reviseQuest("u", [], edit, now);
  const restored = JSON.parse(JSON.stringify(saved));
  expect(reviseQuest("u", restored, edit, now)).toBe(restored);
  expect(reviseQuest("u", saved, { ...edit, goal }, now)).toBe(saved);
  expect(() => reviseQuest("u", saved, { ...edit, goal: { ...goal, parent: "p" } }, now))
    .toThrow("Command conflict");
});

