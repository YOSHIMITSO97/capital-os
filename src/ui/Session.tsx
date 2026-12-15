import { useEffect, useState } from "react";
import { personalVault } from "../storage/vault";

async function closeSession() {
  personalVault.lock();
  document.body.replaceChildren();
  try {
    const registrations =
      (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(
      registrations
        .filter((r) => r.scope === location.origin + "/")
        .map((r) => r.unregister()),
    );
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith("capital-staging-"))
        .map((key) => caches.delete(key)),
    );
  } finally {
    location.replace("/auth/login");
  }
}

const pendingKey = "capital-pending-logout";
type Scope = "current" | "all";
let sending = false;
async function revoke(scope: Scope) {
  personalVault.lock();
  if (sending) return;
  sending = true;
  try {
    if (localStorage.getItem(pendingKey) === "all") scope = "all";
    localStorage.setItem(pendingKey, scope);
    const response = await fetch(
      scope === "all" ? "/auth/logout-all" : "/auth/logout",
      { method: "POST", cache: "no-store" },
    );
    if (response.status !== 204) {
      if (scope === "all" && response.status === 401) {
        localStorage.removeItem(pendingKey);
        alert(
          "Сессия истекла. Войдите снова и повторите выход на всех устройствах.",
        );
        await closeSession();
        return;
      }
      throw Error();
    }
    localStorage.removeItem(pendingKey);
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("capital-auth");
      channel.postMessage("logout");
      channel.close();
    }
    await closeSession();
  } finally {
    sending = false;
  }
}

export function useSession() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let expiry: number | undefined;
    let lastSent = -Infinity;
    let authenticated = false;
    let generation = 0;
    const root = document.getElementById("root")!;
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("capital-auth")
        : null;
    if (channel) channel.onmessage = () => void closeSession();
    function lock() {
      generation++;
      authenticated = false;
      personalVault.lock();
    }
    function conceal() {
      root.hidden = true;
      lock();
    }
    function schedule(response: Response) {
      const until = Number(response.headers.get("X-Capital-Until"));
      if (!Number.isFinite(until) || until <= 0) return;
      setActive(true);
      clearTimeout(expiry);
      expiry = window.setTimeout(
        () => void closeSession(),
        Math.max(0, until - Date.now()),
      );
    }
    async function check(touch = false) {
      if (document.hidden) return conceal();
      const pending = localStorage.getItem(pendingKey);
      if (pending) {
        lock();
        root.hidden = false;
        setActive(true);
        if (navigator.onLine)
          await revoke(pending === "all" ? "all" : "current").catch(() => {});
        return;
      }
      const ticket = ++generation;
      let response: Response;
      try {
        response = await fetch(touch ? "/auth/activity" : "/auth/session", {
          method: touch ? "POST" : "GET",
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        if (ticket !== generation) return;
        lock();
        root.hidden = false; // only the demo can resume offline
        const offline = generation;
        const shell = await caches.match("/index.html", { ignoreSearch: true });
        if (shell && offline === generation) schedule(shell);
        return;
      }
      if (ticket !== generation) return;
      if (response.status === 204) {
        authenticated = true;
        schedule(response);
      } else if (response.status !== 200 || location.protocol === "https:") {
        await closeSession();
        return;
      }
      root.hidden = false;
    }
    function resume() {
      void check();
    }
    function controllerChanged() {
      lock();
      resume();
    }
    function activity(event: Event) {
      if (
        !authenticated ||
        !event.isTrusted ||
        document.hidden ||
        performance.now() - lastSent < 30000
      )
        return;
      lastSent = performance.now();
      void check(true);
    }
    function storage(event: StorageEvent) {
      if (event.key !== pendingKey) return;
      if (event.newValue) lock();
      else void closeSession();
    }
    resume();
    const events = ["pointerdown", "keydown", "wheel", "touchmove"];
    for (const name of events)
      window.addEventListener(name, activity, { passive: true });
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", lock);
    window.addEventListener("pagehide", conceal);
    window.addEventListener("pageshow", resume);
    window.addEventListener("storage", storage);
    navigator.serviceWorker?.addEventListener(
      "controllerchange",
      controllerChanged,
    );
    return () => {
      lock();
      clearTimeout(expiry);
      channel?.close();
      for (const name of events) window.removeEventListener(name, activity);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", lock);
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("storage", storage);
      navigator.serviceWorker?.removeEventListener(
        "controllerchange",
        controllerChanged,
      );
    };
  }, []);
  return active;
}
export function Logout() {
  const [failed, setFailed] = useState(!!localStorage.getItem(pendingKey));
  function logout(scope: Scope) {
    void revoke(scope).catch(() => setFailed(true));
  }
  return (
    <article>
      <button className="row link" onClick={() => logout("current")}>
        Выйти из аккаунта
      </button>
      <button
        className="row link"
        onClick={() => {
          if (confirm("Завершить все активные сессии, включая эту?"))
            logout("all");
        }}
      >
        Выйти на всех устройствах
      </button>
      {failed && (
        <p role="alert">
          Выход не подтверждён. При восстановлении связи повторим запрос.
        </p>
      )}
    </article>
  );
}
