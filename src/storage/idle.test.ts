import { it, expect, vi, afterEach } from "vitest";
import { idleGuard, seconds } from "./idle";
function harness() {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
  });
  vi.stubGlobal("window", { setTimeout: () => 1 });
  vi.stubGlobal("document", { hidden: false });
  let t = 100000;
  vi.spyOn(Date, "now").mockImplementation(() => t);
  vi.spyOn(performance, "now").mockImplementation(() => 0);
  const lock = vi.fn(),
    guard = idleGuard(lock);
  return {
    guard,
    lock,
    data,
    advance: (n: number) => {
      t += n * 1000;
    },
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
for (const n of [5, 15, 29, 30, 31])
  it("suspended JS, background " + n, () => {
    const { guard, advance, lock } = harness();
    guard.leave();
    advance(n);
    guard.resume();
    expect(lock).toHaveBeenCalledTimes(n >= 30 ? 1 : 0);
  });
for (const n of [44, 45, 46])
  it("idle " + n, () => {
    const { guard, advance, lock } = harness();
    advance(n);
    guard.activity();
    expect(lock).toHaveBeenCalledTimes(n >= 45 ? 1 : 0);
  });
it("duplicate blur and repeated short returns cannot extend either deadline", () => {
  const { guard, advance, lock } = harness();
  guard.leave();
  advance(15);
  guard.leave();
  advance(15);
  guard.resume();
  expect(lock).toHaveBeenCalledTimes(1);
  guard.activity();
  advance(25);
  guard.leave();
  advance(10);
  guard.resume();
  guard.leave();
  advance(10);
  guard.resume();
  expect(lock).toHaveBeenCalledTimes(2);
});
it("legacy minutes mapped independently, shorter policy applies immediately", () => {
  const { guard, advance, lock, data } = harness();
  for (const [old, i, b] of [
    [0, 300, 0],
    [1, 60, 60],
    [5, 300, 300],
    [15, 900, 300],
    [30, 1800, 300],
  ]) {
    data.set("capital-idle", String(old));
    expect([seconds("idle"), seconds("background")]).toEqual([i, b]);
  }
  guard.leave();
  advance(20);
  data.set("capital-seconds-background", "15");
  guard.check();
  expect(lock).toHaveBeenCalledOnce();
  expect(seconds("idle")).toBe(1800);
});

for (const [idle, background] of [
  [45, 30],
  [30, 60],
  [120, 60],
  [300, 120],
  [300, 300],
  [300, 0],
]) {
  for (const duration of [10, 30, 60, 120]) {
    it(`return after ${duration}s uses earliest deadline (idle ${idle}, background ${background})`, () => {
      const { guard, advance, lock, data } = harness();
      data.set("capital-seconds-idle", String(idle));
      data.set("capital-seconds-background", String(background));
      guard.leave();
      advance(duration / 2);
      guard.leave();
      advance(duration / 2);
      guard.resume();
      guard.resume();
      if (duration < Math.min(idle, background))
        expect(lock).not.toHaveBeenCalled();
      else {
        expect(lock).toHaveBeenCalledTimes(1);
        expect(lock).toHaveBeenCalledWith(
          idle < background ? "idle" : "background",
        );
      }
    });
  }
}
