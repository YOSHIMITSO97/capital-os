import { idleGuard } from "../storage/idle";
import { useLayoutEffect, useState, useRef } from "react";
import { personalVault } from "../storage/vault";
import { nativePrompt } from "./nativePrompt";

async function closeSession() {
  localStorage.setItem("capital-denied", "1");
  personalVault.lock();
  document.getElementById("root")?.replaceChildren();
  const notice = document.createElement("div");
  notice.className = "cover";
  notice.textContent = "Для входа подключитесь к сети.";
  document.body.append(notice);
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
let sending: Promise<void> | undefined;
async function revoke(scope: Scope) {
  personalVault.lock();
  return (sending ??= sendLogout(scope).finally(() => {
    sending = undefined;
  }));
}
async function sendLogout(scope: Scope) {
  localStorage.setItem("capital-denied", "1");
  if (localStorage.getItem(pendingKey) === "all") scope = "all";
  localStorage.setItem(pendingKey, scope);
  const response = await fetch(
    scope === "all" ? "/auth/logout-all" : "/auth/logout",
    { method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000) },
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
}

const labels = {
  paired: "В сети",
  online: "В сети",
  checking: "Подключение…",
  offline: "Офлайн",
  limited: "Ограниченный режим",
  unavailable: "Сервер недоступен",
  login: "Требуется вход",
  forbidden: "Доступ запрещён",
};
type Status = keyof typeof labels;
const denial = (code: number): Status | undefined =>
  code === 401
    ? "login"
    : code === 403
      ? "forbidden"
      : code === 503
        ? "unavailable"
        : undefined;

export function useSession() {
  const [view, setView] = useState<{ status: Status; pending: boolean }>({
    status: "checking",
    pending: false,
  });
  const [restored, notify] = useState(false);
  const retry = useRef<() => void>(() => {});
  const logout = useRef<(scope: Scope) => void>(() => {});
  const suspended = useRef(false);
  const prompt = useRef<ReturnType<typeof nativePrompt> | null>(null);
  const scroll = useRef<{ top: number; epoch: number } | null>(null);
  // Only uncover after React commits the new (possibly restricted) tree.
  useLayoutEffect(() => {
    if (suspended.current || document.hidden || view.status === "checking")
      return;
    const cover = document.getElementById("privacy")!;
    if (cover.hidden) return;
    document.getElementById("root")!.inert = false;
    cover.hidden = true;
    const allowed =
      !view.pending &&
      (view.status === "online" || view.status === "offline" || view.status === "limited");
    const saved = scroll.current;
    scroll.current = null;
    if (allowed && saved?.epoch === personalVault.epoch())
      window.scrollTo({ top: saved.top, behavior: "instant" });
    prompt.current?.verified(allowed);
  }, [view]);

  useLayoutEffect(() => {
    let expiry: number | undefined,
      toast: number | undefined,
      retryTimer: number | undefined;
    let lastSent = -Infinity;
    let authenticated = false,
      recovering = false,
      disposed = false,
      closing = false;
    let generation = 0;
    let request: AbortController | undefined;
    const root = document.getElementById("root")!;
    const cover = document.getElementById("privacy")!;
    const back = cover.querySelector("button")!;
    const idle = idleGuard((reason) => personalVault.lock(reason));
    const picker = nativePrompt(root, cover, () => {
      if (suspended.current) foreground();
    });
    prompt.current = picker;
    function lock(destroy = true) {
      generation++;
      request?.abort();
      clearTimeout(expiry);
      clearTimeout(retryTimer);
      authenticated = false;
      if (destroy) personalVault.lock();
    }
    function conceal(event?: Event) {
      if (cover.hidden && !suspended.current)
        scroll.current = { top: window.scrollY, epoch: personalVault.epoch() };
      suspended.current = true;
      picker.conceal(event?.type === "blur");
      cover.hidden = false;
      root.inert = true;
      idle.leave();
      lock(false);
    }
    function finish() {
      closing = true;
      conceal();
      void closeSession();
    }
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("capital-auth")
        : null;
    if (channel) channel.onmessage = finish;
    function show(status: Status, pending = false) {
      if (disposed || closing || suspended.current || document.hidden) return;
      if (status === "login" || status === "forbidden")
        localStorage.setItem("capital-denied", "1");
      if (status === "online" || status === "paired") localStorage.removeItem("capital-denied");
      if (status !== "online") {
        authenticated = false;
        if (pending || status === "login" || status === "forbidden")
          personalVault.lock();
        notify(false);
        if (status !== "checking") recovering = true;
      } else if (recovering) {
        recovering = false;
        notify(true);
        clearTimeout(toast);
        toast = window.setTimeout(() => notify(false), 3000);
      }
      if (status !== "checking") idle.check();
      setView({ status, pending });
    }
    let restricted = false;
    function restrict(
      allowRetry: boolean,
      pending = false,
      transportFailure = false,
    ) {
      // Only a previously restricted, locally unlocked session may survive
      // another immediate transport failure. A pending response is ambiguous.
      if (!restricted || !transportFailure || pending) personalVault.lock("verification");
      restricted = true;
      show(navigator.onLine ? "limited" : "offline", pending);
      // One probe for silent VPN recovery. Further attempts need an event or user action.
      if (allowRetry && navigator.onLine)
        retryTimer = window.setTimeout(() => void check(false, false), 15000);
    }
    async function check(touch = false, allowRetry = true) {
      if (disposed || closing || suspended.current || document.hidden) return;
      if (!touch) lock(false);
      const ticket = ++generation;
      const pending = localStorage.getItem(pendingKey);
      if (!touch || pending) show("checking", !!pending);
      if (pending) {
        try {
          await revoke(pending === "all" ? "all" : "current");
        } catch {
          if (ticket === generation) restrict(allowRetry, true);
        }
        return;
      }
      const controller = (request = new AbortController());
      const deadline = performance.now() + 4000;
      let late = false;
      const soft = window.setTimeout(() => {
        if (ticket !== generation) return;
        late = true;
        restrict(allowRetry);
      }, 4000);
      const hard = window.setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch(
          touch ? "/auth/activity" : "/auth/session",
          {
            method: touch ? "POST" : "GET",
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
          },
        );
        if (
          !disposed &&
          [401, 403].includes(response.status) &&
          (document.hidden || suspended.current)
        ) {
          localStorage.setItem("capital-denied", "1");
          personalVault.lock("session");
        }
        if (
          ticket !== generation ||
          document.hidden ||
          localStorage.getItem(pendingKey)
        )
          return;
        if (!late && !pending && response.status === 204 &&
            response.headers.get("X-Capital-Locked") === "1") {
          personalVault.lock("session");
          show("paired");
          return;
        }
        const denied = denial(response.status);
        if (denied) {
          lock();
          show(denied);
          return;
        }
        // A late refusal can tighten access. A late success cannot grant it.
        if (late) return;
        if (performance.now() >= deadline) {
          restrict(allowRetry);
          return;
        }
        const until = Number(response.headers.get("X-Capital-Until"));
        if (
          response.status !== 204 ||
          !Number.isSafeInteger(until) ||
          until <= Date.now()
        ) {
          restrict(allowRetry);
          return;
        }
        restricted = false;
        authenticated = true;
        show("online");
        clearTimeout(expiry);
        expiry = window.setTimeout(() => {
          void check();
        }, until - Date.now());
      } catch {
        if (ticket === generation && !late) restrict(allowRetry, false, true);
      } finally {
        clearTimeout(soft);
        clearTimeout(hard);
        if (request === controller) request = undefined;
      }
    }
    function foreground() {
      if (document.hidden) return conceal();
      if (suspended.current) idle.resume();
      else {
        idle.check();
        // A picker completion, visibilitychange and focus can all arrive for
        // one return. Do not abort the pending foreground verification.
        if (!cover.hidden && request) return;
      }
      suspended.current = false;
      resume();
    }
    function resume() {
      void check();
    }
    retry.current = resume;
    logout.current = (scope) => {
      if (localStorage.getItem(pendingKey) !== "all")
        localStorage.setItem(pendingKey, scope);
      resume();
    };
    function activity(event: Event) {
      idle.activity(event);
      if (
        !authenticated ||
        request ||
        !event.isTrusted ||
        document.hidden ||
        performance.now() - lastSent < 30000
      )
        return;
      lastSent = performance.now();
      void check(true);
    }
    window.addEventListener("idle-change", idle.check);
    function storage(event: StorageEvent) {
      if (
        event.key === "capital-idle" ||
        event.key?.startsWith("capital-seconds-")
      )
        idle.check();
      if (event.key === "capital-denied" && event.newValue) {
        lock();
        show("login");
        return;
      }
      if (event.key !== pendingKey) return;
      if (!event.newValue) return finish();
      lock();
      restrict(false, true);
    }
    if (document.hidden) conceal();
    else resume();
    const events = [
      "pointerdown",
      "keydown",
      "wheel",
      "touchmove",
      "click",
      "input",
    ];
    for (const name of events)
      window.addEventListener(name, activity, { passive: true });
    document.addEventListener("visibilitychange", foreground);
    function rejected() {
      localStorage.setItem("capital-denied", "1");
      lock();
      show("login");
    }
    function message(e: MessageEvent) {
      if (e.data === "capital-denied") rejected();
    }
    navigator.serviceWorker?.addEventListener("message", message);
    window.addEventListener("capital-denied", rejected);
    function network() {
      personalVault.lock("network");
      resume();
    }
    window.addEventListener("capital-resumed", resume);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    window.addEventListener("pagehide", conceal);
    window.addEventListener("blur", conceal);
    window.addEventListener("focus", foreground);
    back.addEventListener("click", foreground);
    window.addEventListener("pageshow", foreground);
    window.addEventListener("storage", storage);
    navigator.serviceWorker?.addEventListener("controllerchange", resume);
    return () => {
      disposed = true;
      picker.dispose();
      prompt.current = null;
      idle.dispose();
      window.removeEventListener("idle-change", idle.check);
      lock();
      clearTimeout(toast);
      channel?.close();
      for (const name of events) window.removeEventListener(name, activity);
      document.removeEventListener("visibilitychange", foreground);
      navigator.serviceWorker?.removeEventListener("message", message);
      window.removeEventListener("capital-denied", rejected);
      window.removeEventListener("capital-resumed", resume);
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("blur", conceal);
      window.removeEventListener("focus", foreground);
      back.removeEventListener("click", foreground);
      window.removeEventListener("pageshow", foreground);
      window.removeEventListener("storage", storage);
      navigator.serviceWorker?.removeEventListener("controllerchange", resume);
    };
  }, []);
  const { status, pending } = view;
  const active = status === "online";
  const indicator = (
    <div className={"connection " + status} role="status">
      <span aria-hidden="true">
        {active ? "●" : status === "checking" ? "◌" : "◈"}
      </span>{" "}
      {labels[status]}
      {restored && active && <span> · Соединение восстановлено</span>}
    </div>
  );
  const banner = (
    <article className="notice">
      {status === "checking" ? (
        <p>Проверяем доступ…</p>
      ) : (
        <>
          <h2>
            {status === "forbidden"
              ? "Доступ запрещён"
              : status === "login"
                ? "Войдите снова"
                : "Ограниченный режим"}
          </h2>
          {pending && (
            <p role="alert">
              Выход не подтверждён. При восстановлении связи повторим запрос.
            </p>
          )}
          {status === "login" ? (
            <a href="/auth/login">Войти в аккаунт</a>
          ) : (
            <>
              <p>
                {status === "forbidden"
                  ? "Сервер отказал в доступе."
                  : "Не удалось подключиться к серверу. Проверьте интернет-соединение или настройки VPN."}
              </p>
              <p>Для доступа к локальным данным нужна разблокировка.</p>
              <button onClick={() => retry.current()}>
                Повторить подключение
              </button>
            </>
          )}
        </>
      )}
    </article>
  );
  return {
    paired: status === "paired" && !pending,
    checking: status === "checking" && !pending,
    active,
    offline:
      !pending &&
      ["limited", "offline", "unavailable"].includes(status) &&
      !localStorage.getItem("capital-denied"),
    indicator,
    banner,
    logout: (scope: Scope) => logout.current(scope),
    canExit: !pending && !["checking", "login", "paired", "forbidden"].includes(status),
  };
}

export function Logout({ logout }: { logout: (scope: Scope) => void }) {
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
    </article>
  );
}
