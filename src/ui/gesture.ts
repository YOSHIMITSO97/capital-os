// One automatic attempt per revision. A click is dispatched *after* pointerup.
// Never take the writer between the press and activation of the control.
export function afterGesture(attempt: () => void) {
  const keys = new Set<string>(),
    pointers = new Set<number>();
  const listeners = new AbortController();
  const options = { capture: true, passive: true, signal: listeners.signal };
  // If the original deadline falls during typing or rapid interactions,
  // wait a short quiet interval. Cap the extra delay for continuous input.
  const limit = performance.now() + 4300;
  // Once overdue, an activation still needs the entire release → click
  // window. The maximum wait for typing must never shorten that window.
  const activationDelay = 300;
  let last = -Infinity;
  let timer: number,
    due = false;
  const schedule = () => {
    last = performance.now();
    if (!due || keys.size || pointers.size) return;
    clearTimeout(timer);
    timer = window.setTimeout(fire, activationDelay);
  };
  const clean = () => {
    clearTimeout(timer);
    listeners.abort();
  };
  const fire = () => {
    if (listeners.signal.aborted) return;
    due = true;
    if (keys.size || pointers.size) return;
    const now = performance.now();
    const remaining = Math.min(limit - now, last + 750 - now);
    if (remaining > 1) {
      timer = window.setTimeout(fire, Math.ceil(remaining));
      return;
    }
    clean();
    attempt();
  };
  window.addEventListener(
    "pointerdown",
    (e) => pointers.add(e.pointerId),
    options,
  );
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    schedule();
  };
  window.addEventListener("pointerup", up, options);
  window.addEventListener(
    "input",
    () => {
      last = performance.now();
    },
    options,
  );
  window.addEventListener("pointercancel", up, options);
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === " " || e.key === "Enter") keys.add(e.key);
    },
    options,
  );
  window.addEventListener(
    "keyup",
    (e) => {
      keys.delete(e.key);
      schedule();
    },
    options,
  );
  window.addEventListener(
    "blur",
    (e) => {
      if (e.target !== window) return;
      keys.clear();
      pointers.clear();
      schedule();
    },
    options,
  );
  timer = window.setTimeout(fire, 1800);
  return clean;
}
