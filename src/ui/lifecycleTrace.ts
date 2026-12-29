import { personalVault } from "../storage/vault";

// Optional, per-tab diagnostic. No DOM events, targets or application objects
// enter this buffer. Only fixed labels and elapsed time since explicit opt-in.
const labels = [
  "blur",
  "focus",
  "pagehide",
  "pageshow",
  "visibilitychange • hidden",
  "visibilitychange • visible",
  "file • click",
  "file • change",
  "file • cancel",
  "paste • open",
  "paste • complete",
  "privacy • restored",
] as const;
type Label = (typeof labels)[number];
type Entry = { label: Label; ms: number };
let entries: readonly Entry[] | null = null;
let started = 0;
let dispose: (() => void) | undefined;
const listeners = new Set<() => void>();
function update(next: typeof entries) {
  entries = next;
  for (const listener of listeners) listener();
}

export function recordPhase(label: Label) {
  if (!entries || !labels.includes(label)) return;
  const ms = Math.round(performance.now() - started);
  if (ms >= 300000) return stopTrace();
  update([...entries.slice(-19), { label, ms }]);
}

export function stopTrace() {
  dispose?.();
  dispose = undefined;
  started = 0;
  update(null);
}

export function startTrace() {
  if (entries) return;
  const events = new AbortController();
  const options = { signal: events.signal };
  for (const name of ["blur", "focus", "pagehide", "pageshow"] as const)
    window.addEventListener(name, () => recordPhase(name), options);
  document.addEventListener(
    "visibilitychange",
    () =>
      recordPhase(
        document.hidden
          ? "visibilitychange • hidden"
          : "visibilitychange • visible",
      ),
    options,
  );
  const unsubscribe = personalVault.subscribe(stopTrace);
  const timer = window.setTimeout(stopTrace, 300000);
  dispose = () => {
    clearTimeout(timer);
    unsubscribe();
    events.abort();
  };
  started = performance.now();
  update([]);
}

export const snapshotTrace = () => entries;
export function observeTrace(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
