import { DurableObject } from "cloudflare:workers";
import { isOwnerOrigin } from "./origin.js";

const cookie = "__Host-capital";
const lifetime = 8 * 60 * 60;
const windowMs = 60_000;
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
    this.db = ctx.storage.sql;
    this.db.exec("CREATE TABLE IF NOT EXISTS attempts (at INTEGER NOT NULL)");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS sessions (key BLOB PRIMARY KEY, expires INTEGER NOT NULL)",
    );
  }
  async login(password) {
    // One global sliding window. Reserve a slot synchronously before any await.
    const now = Date.now();
    const { count, first } = this.db
      .exec(
        "SELECT COUNT(*) AS count, MIN(at) AS first FROM attempts WHERE at > ?",
        now - windowMs,
      )
      .one();
    if (count >= 5)
      return { retry: Math.ceil((first + windowMs - now) / 1000) };
    this.db.exec("DELETE FROM attempts WHERE at <= ?", now - windowMs);
    this.db.exec("INSERT INTO attempts VALUES (?)", now);
    const secret = this.env.OWNER_PASSWORD;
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
    const key = await sessionKey(secret, token);
    this.db.exec("DELETE FROM sessions WHERE expires <= ?", now);
    this.db.exec(
      "INSERT INTO sessions VALUES (?, ?)",
      key,
      now + lifetime * 1000,
    );
    return { token };
  }
  async check(token, revoke) {
    const key = await sessionKey(this.env.OWNER_PASSWORD, token);
    if (revoke) {
      this.db.exec("DELETE FROM sessions WHERE key = ?", key);
      return 0;
    }
    return (
      this.db
        .exec(
          "SELECT expires FROM sessions WHERE key = ? AND expires > ?",
          key,
          Date.now(),
        )
        .toArray()[0]?.expires ?? 0
    );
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
 <style>body{color-scheme:dark;margin:0;background:#101116;color:#f6f6fa;font:16px system-ui;display:grid;place-items:center;min-height:100svh}form{width:min(82vw,340px)}h1{letter-spacing:-1px}p{color:#bfc2d4}span{color:#acb3ff}input,button{display:block;width:100%;box-sizing:border-box;font:inherit;border-radius:12px;padding:14px;margin:10px 0 18px;border:1px solid #44475a;background:#20212a}button{background:#acb3ff;color:#101116;font-weight:600;cursor:pointer}</style>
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
  if (login && request.method === "GET") return loginPage();
  if (request.method === "POST" && (login || logout)) {
    if (request.headers.get("Origin") !== url.origin) return reply(403);
    if (logout) {
      const token = getToken(request);
      if (token) await owner.check(token, true);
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
    const { token, retry } = await owner.login(form.get("password"));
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
  if (!["GET", "HEAD"].includes(request.method) || login || logout)
    return reply(405);
  const token = getToken(request);
  const expires = token ? await owner.check(token, false) : 0;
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
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  );
  result.headers.set("Referrer-Policy", "same-origin");
  result.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  return result;
}
export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch {
      return reply(503, "Доступ закрыт");
    }
  },
};
