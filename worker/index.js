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
  grants = new Map();
  async claim(token, id) {
    const secret = this.env.OWNER_PASSWORD;
    const key = await sessionKey(secret, "v2:" + token);
    const index = Array.from(new Uint8Array(key)).join(".");
    const grant = this.grants.get(index);
    this.grants.delete(index);
    if (
      !grant ||
      grant.id !== id ||
      grant.until <= Date.now() ||
      !this.policy.check(key, "read", Date.now())
    )
      return null;
    return sessionKey(secret, "device-wrap-v1:" + id);
  }
  async login(password, ip, device, bind) {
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
    if (bind) {
      this.policy.check(key, "logout", Date.now());
      return { binding: await sessionKey(secret, "device-wrap-v1:" + bind) };
    }
    if (device) {
      for (const [index, g] of this.grants)
        if (g.until <= Date.now()) this.grants.delete(index);
      if (this.grants.size < 64)
        this.grants.set(Array.from(new Uint8Array(key)).join("."), {
          id: device,
          until: Date.now() + 30000,
        });
    }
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
    `<!doctype html><html lang="ru"><meta charset="utf-8">
 <meta name="viewport" content="width=device-width, initial-scale=1">
 <title>Вход · CAPITAL OS</title>
 <style>body{color-scheme:dark;margin:0;background:radial-gradient(ellipse at 80% -20%,#204cce,transparent 65%),#090f23;color:#f6f6fa;font:16px system-ui;display:grid;place-items:center;min-height:100svh}form{width:min(80vw,340px);background:#101b35;padding:24px;border-radius:26px;box-shadow:0 16px 52px #0003}h1{letter-spacing:-1px}p{color:#bfc2d4}span{color:#97eeff}input,button{display:block;width:100%;box-sizing:border-box;font:inherit;border-radius:12px;padding:14px;margin:10px 0 18px;border:1px solid #44475a;background:#20212a}button{background:#97eeff;color:#101116;font-weight:600;cursor:pointer}h1{word-spacing:.16em}body{background:#eef2f8;color-scheme:light}form{background:radial-gradient(ellipse at 87% -27%,#459bff,#204cce 29%,transparent 68%),#0c1730;box-shadow:0 12px 40px #09173524;border-radius:26px}input{background:#fff;color:#101b35}p{color:#d7e5ff}button{border:none;border-radius:17px}</style>
 <form action="/auth/login" method="post">
 <h1>CAPITAL OS<span>.</span></h1><p>Закрытое тестирование</p>
 <label>Пароль владельца<input type="password" name="password" autocomplete="current-password" maxlength="256" required></label>
 ${message ? '<p role="alert">' + message + "</p>" : ""}
 <button>Войти</button></form></html>`,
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
function getToken(request, cookieName = cookie) {
  const matches = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(cookieName + "="));
  const value = matches[0]?.slice(cookieName.length + 1);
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
  const device = getToken(request, "__Host-capital-device");
  const binary = { "Content-Type": "application/octet-stream" };
  if (url.pathname === "/auth/device") {
    if (
      request.method !== "POST" ||
      request.headers.get("Origin") !== url.origin
    )
      return reply(403);
    const token = getToken(request);
    if (!device || !token || request.headers.get("X-Capital-Device") !== device)
      return reply(204);
    const data = await owner.claim(token, device);
    return data ? reply(200, data, binary) : reply(204);
  }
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
    const bind = request.headers.get("X-Capital-Bind");
    if (bind !== null) {
      const current = getToken(request);
      if (
        !/^[a-f0-9]{64}$/.test(bind) ||
        !current ||
        !(await owner.check(current))
      )
        return reply(403);
    }
    const { token, retry, binding } = await owner.login(
      form.get("password"),
      request.headers.get("CF-Connecting-IP") || "unknown",
      device,
      bind,
    );
    if (retry)
      return loginPage(429, "Слишком много попыток. Повторите через минуту.", {
        "Retry-After": String(retry),
      });
    if (binding) return reply(200, binding, binary);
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
