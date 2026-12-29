export const options = {
  idle: [30, 45, 60, 120, 300, 900, 1800],
  background: [0, 15, 30, 45, 60, 120, 300],
};
export type Policy = keyof typeof options;
export function seconds(kind: Policy) {
  const value = localStorage.getItem("capital-seconds-" + kind);
  const old = localStorage.getItem("capital-idle");
  const legacy = [0, 1, 5, 15, 30].find((n) => String(n) === old);
  const fallback =
    kind === "idle"
      ? legacy === undefined
        ? 45
        : (legacy || 5) * 60
      : legacy === undefined
        ? 30
        : Math.min(300, legacy * 60);
  return options[kind].find((n) => String(n) === value) ?? fallback;
}
const stamp = () => ({ wall: Date.now(), tick: performance.now() });
export function idleGuard(lock: (reason: Policy) => void) {
  let last = stamp(),
    away: ReturnType<typeof stamp> | undefined,
    timer = 0,
    expired = false;
  function check() {
    clearTimeout(timer);
    const now = stamp();
    function left(start: typeof last, kind: Policy) {
      if (now.wall < start.wall) return 0;
      return (
        seconds(kind) * 1000 -
        Math.max(now.wall - start.wall, now.tick - start.tick)
      );
    }
    const idle = left(last, "idle");
    const background = away ? left(away, "background") : Infinity;
    const remaining = Math.min(idle, background);
    if (remaining <= 0) {
      if (!expired) lock(background <= idle ? "background" : "idle");
      expired = true;
      return false;
    }
    timer = window.setTimeout(check, remaining);
    return true;
  }
  function activity(e?: Event) {
    if (away || document.hidden || (e && !e.isTrusted)) return;
    check();
    last = stamp();
    expired = false;
    check();
  }
  check();
  return {
    check,
    activity,
    leave() {
      away ??= stamp();
      check();
    },
    resume() {
      check();
      away = undefined;
      check();
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}
