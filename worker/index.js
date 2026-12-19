import { validPacket, wrap } from "./replica.js";
export { FinanceReplica } from "./replica.js";
import { DurableObject } from "cloudflare:workers";
import { isOwnerOrigin } from "./origin.js";
import { SessionPolicy, lifetime } from "./policy.js";

const cookie = "__Host-capital";
const encoder = new TextEncoder();
const digest = (value) =>
  crypto.subtle.digest("SHA-256", encoder.encode(value));

// Keep only a keyed digest of the opaque, random session ID in storage.
// Replacing the sole owner secret automatically invalidates existing sessions.
async function sessionKey(secret, token) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(token));
}

export class OwnerSessions extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.policy = new SessionPolicy(ctx.storage, env.WORKER_VERSION?.id);
  }
  // An anonymous session probe also exercises the transactional constructor.
  ready() {
    return true;
  }
  async login(password, ip) {
    const secret = this.env.OWNER_PASSWORD;
    const source = await sessionKey(secret, "source:" + ip);
    const slot = this.policy.reserve(source, Date.now());
    if (slot.retry) return { retry: slot.retry };
    if (
      !crypto.subtle.timingSafeEqual(
        await digest(password),
        await digest(secret),
      )
    )
      return {};
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const key = await sessionKey(secret, "v2:" + token);
    this.policy.issue(slot, key, Date.now());
    return { token };
  }
  async check(token, action = "read") {
    const key = await sessionKey(this.env.OWNER_PASSWORD, "v2:" + token);
    return this.policy.check(key, action, Date.now());
  }
}

function reply(status, body = null, headers = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
      ...headers,
    },
  });
}
function loginPage(status = 200, message = "", headers = {}) {
  return reply(
    status,
    `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#101116">
  <title>Вход · CAPITAL OS</title>
  <style>
    *{box-sizing:border-box}
    html{color-scheme:dark;background:#101116}
    body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;
      padding:24px;padding-top:max(24px,env(safe-area-inset-top));padding-bottom:max(24px,env(safe-area-inset-bottom));
      background:radial-gradient(ellipse at 50% 0%,#25293b 0%,transparent 55%),#101116;
      color:#f6f6fa;font:16px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
    main{width:100%;max-width:400px}
    .brand{display:flex;align-items:center;gap:14px;margin:0 0 42px}
    .mark{display:grid;place-items:center;flex:none;width:44px;height:44px;border:1px solid #52566d;border-radius:13px;
      background:linear-gradient(145deg,#393d54,#222534);box-shadow:0 5px 16px #0003}
    .mark::before{content:"";width:20px;height:20px;border:4px solid #c5cbff;border-right-color:transparent;border-radius:50%;transform:rotate(-30deg)}
    .wordmark{font-size:20px;letter-spacing:-.7px;font-weight:650;line-height:1.15}
    .wordmark span{color:#acb3ff}
    .edition{display:block;color:#a8acbf;font-size:12px;letter-spacing:.04em;margin-top:4px}
    form{padding:30px;border:1px solid #363947;border-radius:24px;background:linear-gradient(150deg,#22242f,#191b23 75%);
      box-shadow:0 24px 70px #0005}
    h1{font-size:29px;letter-spacing:-1.1px;font-weight:620;line-height:1.15;margin:0 0 28px}
    label{display:block;color:#d4d7e5;font-size:13px;font-weight:550;margin-bottom:9px}
    input,button{display:block;width:100%;min-height:54px;font:inherit;border:1px solid transparent;border-radius:12px}
    input{padding:14px 15px;background:#11131a;border-color:#45495c;color:#f6f6fa;font-size:16px}
    input::placeholder{color:#868b9e}
    input:focus{border-color:#acb3ff;outline:2px solid #acb3ff55;outline-offset:2px}
    button{margin-top:22px;padding:13px 15px;background:#bdc4ff;color:#15172a;font-weight:700;cursor:pointer}
    button:hover{background:#d0d5ff}
    button:active{background:#a6aff5}
    button:focus-visible{outline:2px solid #d5d9ff;outline-offset:4px}
    .error{margin:14px 0 0;padding:12px 14px;border:1px solid #865154;border-radius:10px;
      background:#39262e;color:#ffc6c6;font-size:14px;line-height:1.45}
    @media(max-width:365px){body{padding-inline:16px}form{padding:24px 20px}.brand{margin-bottom:28px}h1{font-size:26px}}
    @media(max-height:500px){.brand{margin-bottom:20px}}
  </style>
</head>
<body>
  <main>
    <div class="brand">
      <span class="mark" aria-hidden="true"></span>
      <div><div class="wordmark">CAPITAL OS<span>.</span></div><span class="edition">Founder Edition</span></div>
    </div>
    <form action="/auth/login" method="post">
      <h1>Вход в аккаунт</h1>
      <label for="password">Пароль владельца</label>
      <input id="password" type="password" name="password" autocomplete="current-password" maxlength="256" placeholder="Введите пароль" required>
      ${message ? '<p class="error" role="alert">' + message + "</p>" : ""}
      <button type="submit">Войти</button>
    </form>
  </main>
</body>
</html>`,
    { "Content-Type": "text/html; charset=utf-8", ...headers },
  );
}
function setCookie(value, age) {
  return (
    cookie +
    "=" +
    value +
    "; Max-Age=" +
    age +
    "; Path=/; Secure; HttpOnly; SameSite=Strict"
  );
}
function getToken(request) {
  const matches = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(cookie + "="));
  const value = matches[0]?.slice(cookie.length + 1);
  return matches.length === 1 && /^[a-f0-9]{64}$/.test(value) ? value : null;
}
async function handle(request, env) {
  if (!isOwnerOrigin(request)) return reply(403);
  const url = new URL(request.url);
  if (
    typeof env.OWNER_PASSWORD !== "string" ||
    env.OWNER_PASSWORD.trim().length < 32 ||
    env.OWNER_PASSWORD.length > 256 ||
    !env.OWNER ||
    !env.ASSETS
  )
    return reply(503, "Доступ закрыт");
  const owner = env.OWNER.getByName("owner");
  const login = url.pathname === "/auth/login";
  const logout = url.pathname === "/auth/logout";
  const all = url.pathname === "/auth/logout-all";
  const activity = url.pathname === "/auth/activity";
  if (login && request.method === "GET") return loginPage();
  if (request.method === "POST" && (login || logout || all || activity)) {
    if (request.headers.get("Origin") !== url.origin) return reply(403);
    if (activity || all) {
      const token = getToken(request);
      const until =
        token && (await owner.check(token, all ? "all" : "activity"));
      if (!until) return reply(401);
      if (activity)
        return reply(204, null, { "X-Capital-Until": String(until) });
    }
    if (logout || all) {
      const token = getToken(request);
      if (token && !all) await owner.check(token, "logout");
      return reply(204, null, {
        "Set-Cookie": setCookie("", 0),
        "Clear-Site-Data": '"cache"',
      });
    }
    if (
      request.headers.get("Content-Type")?.split(";")[0] !==
      "application/x-www-form-urlencoded"
    )
      return reply(415);
    const length = Number(request.headers.get("Content-Length"));
    if (!Number.isInteger(length) || length < 1 || length > 4096)
      return reply(400);
    const form = new URLSearchParams(await request.text());
    if (form.getAll("password").length !== 1) return reply(400);
    const { token, retry } = await owner.login(
      form.get("password"),
      request.headers.get("CF-Connecting-IP") || "unknown",
    );
    if (retry)
      return loginPage(429, "Слишком много попыток. Повторите через минуту.", {
        "Retry-After": String(retry),
      });
    if (!token) return loginPage(401, "Не удалось войти");
    return reply(303, null, {
      "Set-Cookie": setCookie(token, lifetime),
      Location: "/",
    });
  }
  const chunk = /^\/api\/vault\/v1\/([a-f0-9]{64})$/.exec(url.pathname)?.[1];
  if (url.pathname === "/api/vault" || chunk) {
    if (!["GET", "PUT"].includes(request.method)) return reply(405);
    if (
      request.method === "PUT" &&
      request.headers.get("Origin") !== url.origin
    )
      return reply(403);
    const token = getToken(request);
    if (!token || !(await owner.check(token))) return reply(401);
    const replica = env.FINANCE.getByName("owner");
    if (request.method === "GET") {
      const data = chunk ? await replica.chunk(chunk) : await replica.latest();
      return data
        ? reply(200, data, { "Content-Type": "application/json" })
        : reply(204);
    }
    const size = Number(request.headers.get("Content-Length"));
    if (!Number.isInteger(size) || size <= 0 || size > 800256)
      return reply(413);
    if (request.headers.get("Content-Type") !== "application/json")
      return reply(415);
    const message = await request.json().catch(() => null);
    if (chunk) {
      if (size > 250000) return reply(413);
      if (
        !message?.data ||
        message.data.length < 24 ||
        !wrap(message, message.data.length)
      )
        return reply(400);
      const text = JSON.stringify(message);
      const hash = Array.from(new Uint8Array(await digest(text)), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join("");
      if (hash !== chunk) return reply(400);
      if (!(await owner.check(token))) return reply(401);
      return reply(await replica.stage(chunk, text));
    }
    if (!message || !validPacket(message.box)) return reply(400);
    const serialized = JSON.stringify(message.box);
    if (serialized.length > 800000) return reply(413);
    if (!(await owner.check(token))) return reply(401);
    return reply(
      await replica.publish(message.base, message.baseTag, serialized),
    );
  }
  if (url.pathname.startsWith("/api/")) return reply(404);
  if (
    !["GET", "HEAD"].includes(request.method) ||
    login ||
    logout ||
    all ||
    activity
  )
    return reply(405);
  const token = getToken(request);
  if (!token && url.pathname === "/auth/session") {
    if (!(await owner.ready())) return reply(503);
    return reply(401, null, { "X-Capital-Session-Schema": "2" });
  }
  const expires = token ? await owner.check(token) : 0;
  if (!expires)
    return request.method === "GET" && url.pathname === "/"
      ? loginPage(401)
      : reply(401);
  const headers = {
    "X-Capital-Until": String(expires),
    "Cache-Control": "private, no-store",
  };
  if (url.pathname === "/auth/session") return reply(204, null, headers);
  // Do not forward session credentials or conditional requests to the asset store.
  const asset = await env.ASSETS.fetch(
    new Request(url, { method: request.method }),
  );
  const result = new Response(asset.body, asset);
  for (const [name, value] of Object.entries(headers))
    result.headers.set(name, value);
  result.headers.set("X-Content-Type-Options", "nosniff");
  result.headers.set(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  );
  result.headers.set("Referrer-Policy", "same-origin");
  result.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return result;
}
export default {
  async fetch(request, env) {
    let response;
    try {
      response = await handle(request, env);
    } catch {
      response = reply(503, "Доступ закрыт");
    }
    const h = response.headers;
    h.set("Strict-Transport-Security", "max-age=300");
    h.set("X-Frame-Options", "DENY");
    h.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=()",
    );
    h.set("Cross-Origin-Resource-Policy", "same-origin");
    h.set("Cross-Origin-Opener-Policy", "same-origin");
    return response;
  },
};
