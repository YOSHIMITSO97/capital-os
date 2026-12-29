import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { personalVault } from "../storage/vault";
import {
  recordPhase,
  snapshotTrace,
  startTrace,
  stopTrace,
} from "./lifecycleTrace";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: true }));
});

afterEach(() => {
  stopTrace();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("opt-in captures only fixed labels, never event payload, file names or supplied text", () => {
  recordPhase("blur");
  expect(snapshotTrace()).toBeNull();
  startTrace();
  const event = new Event("blur");
  for (const key of ["target", "detail", "clipboardData", "files", "data"]) {
    Object.defineProperty(event, key, {
      get() {
        throw Error("Unexpected content access");
      },
    });
  }
  window.dispatchEvent(event);
  document.dispatchEvent(new Event("visibilitychange"));
  recordPhase("input.pdf" as "focus");
  expect(snapshotTrace()).toEqual([
    { ms: 0, label: "blur" },
    { ms: 0, label: "visibilitychange • hidden" },
  ]);
  for (let i = 0; i < 50; i++) recordPhase("focus");
  expect(snapshotTrace()).toHaveLength(20);
  stopTrace();
  window.dispatchEvent(new Event("focus"));
  expect(snapshotTrace()).toBeNull();
});
it("vault lock and timeout erase the ring and remove its listeners", () => {
  startTrace();
  recordPhase("focus");
  personalVault.lock();
  expect(snapshotTrace()).toBeNull();
  startTrace();
  window.dispatchEvent(new Event("focus"));
  expect(snapshotTrace()).toHaveLength(1);
  vi.advanceTimersByTime(300000);
  expect(snapshotTrace()).toBeNull();
});
