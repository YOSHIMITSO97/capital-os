import { personalVault } from "../storage/vault";
import { recordPhase } from "./lifecycleTrace";

// One coordinator for labels, hidden inputs opened by click(), camera, file
// pickers and paste menus. Never reads the clipboard, file names or file data.
export function nativePrompt(
  root: HTMLElement,
  cover: HTMLElement,
  returned: () => void,
) {
  type Prompt = HTMLInputElement | "paste";
  let offered: Prompt | undefined;
  let active: Prompt | undefined;
  let deferred: HTMLInputElement | undefined;
  let expires = 0;
  let away = false;
  let replaying = false;

  function forget() {
    clearTimeout(expires);
    offered = active = undefined;
    delete cover.dataset.system;
    if (deferred) deferred.value = "";
    deferred = undefined;
  }
  const unsubscribe = personalVault.subscribe(forget);

  function prepare(e: Event) {
    const target = e.target;
    if (!(target instanceof Element) || !root.contains(target) || root.inert)
      return;
    const field =
      target instanceof HTMLInputElement
        ? target
        : target.closest("label")?.control;
    clearTimeout(expires);
    offered =
      field instanceof HTMLInputElement &&
      field.type === "file" &&
      !field.disabled
        ? field
        : target.closest("[data-system-paste]") ||
            (e.type === "contextmenu" &&
              target.closest("input,textarea,[contenteditable]"))
          ? "paste"
          : undefined;
    if (e.type === "click" && offered === field && field)
      recordPhase("file • click");
    if (e.type === "click" && offered === "paste") recordPhase("paste • open");
    if (!offered) return;
    // A click without a picker must not decorate an unrelated blur later.
    expires = window.setTimeout(() => {
      offered = undefined;
    }, 1500);
  }

  function conceal(blur: boolean) {
    if (!blur || document.hidden) away = true;
    active ??= offered;
    offered = undefined;
    if (active && !away)
      cover.dataset.system = active === "paste" ? "paste" : "file";
    else delete cover.dataset.system;
  }

  function complete(e: Event) {
    if (replaying) return;
    const target = e.target;
    const file =
      target instanceof HTMLInputElement && target.type === "file"
        ? target
        : undefined;
    if (!file && e.type !== "paste" && e.type !== "capital-paste-complete")
      return;
    if (file && !root.contains(file)) return;
    if (file)
      recordPhase(e.type === "cancel" ? "file • cancel" : "file • change");
    else recordPhase("paste • complete");
    if (file && e.type === "change" && (document.hidden || !cover.hidden)) {
      // The chooser may deliver the selection before focus/visibilitychange.
      // Delay React's onChange until the normal session check has committed.
      e.stopImmediatePropagation();
      deferred = file;
    }
    const source = file ?? "paste";
    if (source !== active && source !== offered) return;
    offered = active = undefined;
    if (!away && !document.hidden && !cover.hidden) returned();
  }

  function verified(allowed: boolean) {
    recordPhase("privacy • restored");
    const file = deferred;
    deferred = undefined;
    away = false;
    forget();
    if (!file) return;
    if (allowed && root.contains(file) && !file.disabled) {
      replaying = true;
      try {
        file.dispatchEvent(new Event("change", { bubbles: true }));
      } finally {
        replaying = false;
      }
    } else file.value = "";
  }

  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  for (const name of ["pointerdown", "click", "contextmenu"])
    document.addEventListener(name, prepare, options);
  for (const name of ["change", "cancel", "paste"])
    document.addEventListener(name, complete, options);
  window.addEventListener("capital-paste-complete", complete, options);
  return {
    conceal,
    verified,
    dispose() {
      events.abort();
      unsubscribe();
      forget();
    },
  };
}
