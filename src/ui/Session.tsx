import { useEffect, useState } from "react";

async function closeSession() {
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

export function useSession() {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let expiry: number | undefined;
    const channel =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("capital-auth")
        : null;
    if (channel) channel.onmessage = () => void closeSession();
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
    async function check() {
      if (document.hidden) return;
      try {
        const response = await fetch("/auth/session", { cache: "no-store" });
        if (response.status === 401 || response.status === 503) {
          await closeSession();
          return;
        }
        if (response.status === 204) schedule(response);
      } catch {
        // Only read the cache deadline for the UI, never a session credential.
        const shell = await caches.match("/index.html", { ignoreSearch: true });
        if (shell) schedule(shell);
      }
    }
    void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener("pageshow", check);
    return () => {
      clearTimeout(expiry);
      channel?.close();
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", check);
    };
  }, []);
  return active;
}
export function Logout() {
  const [failed, setFailed] = useState(false);
  async function logout() {
    try {
      const response = await fetch("/auth/logout", {
        method: "POST",
        cache: "no-store",
      });
      if (response.status !== 204) throw Error();
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("capital-auth");
        channel.postMessage("logout");
        channel.close();
      }
      await closeSession();
    } catch {
      setFailed(true);
    }
  }
  return (
    <article>
      <button className="row link" onClick={logout}>
        Выйти из аккаунта
      </button>
      {failed && (
        <p role="alert">
          Выход не подтверждён. Проверьте подключение и повторите.
        </p>
      )}
    </article>
  );
}
