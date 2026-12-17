export const delays = [0, 1, 5, 15, 30];
export function minutes() {
  const value = localStorage.getItem("capital-idle");
  return delays.find((n) => String(n) === value) ?? 5;
}
// Zero means immediate background lock. Still enforce foreground inactivity.
export function idleGuard(lock: () => void) {
  let since = Date.now(),
    tick = performance.now(),
    away = false,
    timer = 0;
  function check() {
    const elapsed = Math.max(Date.now() - since, performance.now() - tick);
    const left = (minutes() || 5) * 60000 - elapsed;
    if (Date.now() < since || left <= 0 || (away && !minutes())) {
      clearTimeout(timer);
      lock();
      since = Date.now();
      tick = performance.now();
      return false;
    }
    clearTimeout(timer);
    timer = window.setTimeout(check, left);
    return true;
  }
  function activity(e?: Event) {
    if (away || document.hidden || (e && !e.isTrusted)) return;
    if (check()) {
      since = Date.now();
      tick = performance.now();
      check();
    }
  }
  check();
  return {
    check,
    activity,
    leave() {
      away = true;
      check();
    },
    resume() {
      check();
      away = false;
      check();
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}
