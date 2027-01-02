import { afterEach, expect, it, vi } from "vitest";
import { afterGesture } from "./gesture";

function fixture() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const window = Object.assign(new EventTarget(), { setTimeout });
  vi.stubGlobal("window", window);
  const start = vi.fn();
  const cancel = afterGesture(start);
  return {
    start,
    cancel,
    send: (type: string) =>
      window.dispatchEvent(Object.assign(new Event(type), { pointerId: 7 })),
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("an overdue push never starts between a long press and its delayed click", () => {
  const { start, send } = fixture();
  send("pointerdown");
  vi.advanceTimersByTime(5100);
  send("pointerup");
  vi.advanceTimersByTime(250);
  expect(start).not.toHaveBeenCalled();
  send("click");
  vi.advanceTimersByTime(600);
  expect(start).toHaveBeenCalledTimes(1);
});
it("a second revision cancels the pending task, even after release", () => {
  const { start, send, cancel } = fixture();
  send("pointerdown");
  vi.advanceTimersByTime(5200);
  send("pointerup");
  cancel();
  vi.advanceTimersByTime(2000);
  expect(start).not.toHaveBeenCalled();
});
it("continuous typing cannot starve the outgoing attempt", () => {
  const { start, send } = fixture();
  for (let i = 0; i < 50; i++) {
    send("input");
    vi.advanceTimersByTime(100);
  }
  expect(start).toHaveBeenCalledTimes(1);
});
