import {entryPage, entryScript, entryStyle} from "./entry.js";
import { validPacket, wrap } from "./replica.js";
export { FinanceReplica } from "./replica.js";
import { DurableObject } from "cloudflare:workers";
import { isOwnerOrigin } from "./origin.js";
import { SessionPolicy, lifetime } from "./policy.js";

const cookie = "__Host-capital";
const browserCookie = "__Host-capital-shell";
const pairingAge = 90 * 86400;
const opaque = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  n => n.toString(16).padStart(2, "0")).join("");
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
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS browser_resume (name TEXT PRIMARY KEY, hash BLOB NOT NULL, expires INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS account_login (id INTEGER PRIMARY KEY CHECK(id=1), marker TEXT NOT NULL, verifier BLOB NOT NULL)");
    this.policy = new SessionPolicy(ctx.storage, env.WORKER_VERSION?.id);
  }
  // An anonymous session probe also exercises the transactional constructor.
  ready() {
    return true;
  }
  // This cookie grants static files only. A second, random credential
  // is sealed locally by the vault and never stored in a cookie.
  async browserKey(id) {
    return "browser:" + Array.from(new Uint8Array(
      await sessionKey(this.env.OWNER_PASSWORD, "shell:" + id))).join(".");
  }
  async shell(id) {
    const row = this.sql.exec("SELECT hash, expires AS expiry FROM browser_resume WHERE name=?", await this.browserKey(id)).toArray()[0];
    return !!row && row.expiry > Date.now();
  }
  async pair(token, previous, proof) {
    const id = opaque();
    const name = await this.browserKey(id);
    const old = previous && await this.browserKey(previous);
    const hash = await sessionKey(this.env.OWNER_PASSWORD, "resume:" + id + ":" + proof);
    const key = await sessionKey(this.env.OWNER_PASSWORD, "v2:" + token);
    if (!this.policy.check(key, "read", Date.now())) return null;
    this.sql.exec("DELETE FROM browser_resume WHERE expires<=? OR name=?", Date.now(), old || "");
    this.sql.exec("INSERT INTO browser_resume VALUES(?,?,?)", name, hash, Date.now() + pairingAge * 1000);
    return id;
  }
  async resume(id, proof, ip) {
    const secret = this.env.OWNER_PASSWORD;
    const token = opaque();
    const key = await sessionKey(secret, "v2:" + token);
    const hash = await sessionKey(secret, "resume:" + id + ":" + proof);
    const source = await sessionKey(secret, "source:" + ip);
    const row = this.sql.exec("SELECT hash, expires AS expiry FROM browser_resume WHERE name=?", await this.browserKey(id)).toArray()[0];
    const slot = this.policy.reserve(source, Date.now());
    if (slot.retry || !row || row.expiry <= Date.now() ||
        !crypto.subtle.timingSafeEqual(row.hash, hash)) return null;
    this.policy.issue(slot, key, Date.now());
    return token;
  }
  async disconnect(id) {
    this.sql.exec("DELETE FROM browser_resume WHERE name=?", await this.browserKey(id));
  }
  hasAccount(marker) {
    return !!this.sql.exec("SELECT 1 FROM account_login WHERE id=1 AND marker=?", marker).toArray()[0];
  }
  async registerAccount(token, marker, proof) {
    const secret = this.env.OWNER_PASSWORD;
    const key = await sessionKey(secret, "v2:" + token);
    const verifier = await sessionKey(secret, "account-v1:" + marker + ":" + proof);
    if (!this.policy.check(key, "read", Date.now())) return false;
    this.sql.exec("INSERT INTO account_login VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET marker=excluded.marker, verifier=excluded.verifier WHERE account_login.marker<>excluded.marker", marker, verifier);
    const row = this.sql.exec("SELECT verifier FROM account_login WHERE id=1").one();
    return crypto.subtle.timingSafeEqual(row.verifier, verifier);
  }
  async accountLogin(proof, marker, ip) {
    const secret = this.env.OWNER_PASSWORD;
    const source = await sessionKey(secret, "source:" + ip);
    const candidate = await sessionKey(secret, "account-v1:" + marker + ":" + proof);
    const token = opaque();
    const key = await sessionKey(secret, "v2:" + token);
    const slot = this.policy.reserve(source, Date.now());
    if (slot.retry) return { retry: slot.retry };
    const row = this.sql.exec("SELECT verifier FROM account_login WHERE marker=?", marker).toArray()[0];
    if (!row || !crypto.subtle.timingSafeEqual(row.verifier, candidate)) return {};
    this.policy.issue(slot, key, Date.now());
    return { token };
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
    const valid = this.policy.check(key, action, Date.now());
    if (valid && action === "all") {
      this.sql.exec("DELETE FROM browser_resume");
    }
    return valid;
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
 <style>${entryStyle}</style>
 <form action="/auth/login" method="post">
 <h1>CAPITAL OS<span>.</span></h1><p>Восстановление облачного доступа</p>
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
  async function signIn(status = 200) {
    const marker = await env.FINANCE.getByName("owner").loginMarker();
    const ready = marker && await owner.hasAccount(marker);
    return entryPage(ready ? marker : null, status);
  }
  const login = url.pathname === "/auth/login";
  const logout = url.pathname === "/auth/logout";
  const all = url.pathname === "/auth/logout-all";
  const activity = url.pathname === "/auth/activity";
  if (url.pathname === "/auth/entry.js" && request.method === "GET")
    return reply(200, entryScript, { "Content-Type": "text/javascript; charset=utf-8" });
  if (url.pathname === "/auth/account" || url.pathname === "/auth/register-account") {
    if (request.method !== "POST" || request.headers.get("Origin") !== url.origin) return reply(403);
    const proof = request.headers.get("X-Capital-Proof");
    const marker = request.headers.get("X-Capital-Marker");
    if (!proof || !/^[a-f0-9]{64}$/.test(proof) || !marker || !/^[A-Za-z0-9+/]{22}==$/.test(marker)) return reply(400);
    const replica = env.FINANCE.getByName("owner");
    if (url.pathname === "/auth/register-account") {
      const current = getToken(request);
      if (!current || !(await owner.check(current))) return reply(401);
      if ((await replica.loginMarker()) !== marker) return reply(409);
      return reply(await owner.registerAccount(current, marker, proof) ? 204 : 403);
    }
    if (!(await owner.hasAccount(marker))) return reply(409);
    const result = await owner.accountLogin(proof, marker, request.headers.get("CF-Connecting-IP") || "unknown");
    if (result.retry) return reply(429, null, { "Retry-After": String(result.retry) });
    if (!result.token || (await replica.loginMarker()) !== marker) return reply(401);
    return reply(204, null, { "Set-Cookie": setCookie(result.token, lifetime) });
  }
  const browser = getToken(request, browserCookie);
  if (url.pathname === "/auth/device") return reply(410);
  if (url.pathname === "/auth/pair" || url.pathname === "/auth/resume") {
    if (request.method !== "POST" || request.headers.get("Origin") !== url.origin)
      return reply(403);
    const proof = request.headers.get("X-Capital-Proof");
    if (!proof || !/^[a-f0-9]{64}$/.test(proof)) return reply(400);
    if (url.pathname === "/auth/pair") {
      const current = getToken(request);
      const id = current && await owner.pair(current, browser, proof);
      return id ? reply(204, null, {
        "Set-Cookie": setCookie(id, pairingAge).replace(cookie + "=", browserCookie + "="),
      }) : reply(401);
    }
    const session = browser && await owner.resume(browser, proof,
      request.headers.get("CF-Connecting-IP") || "unknown");
    return session ? reply(204, null, { "Set-Cookie": setCookie(session, lifetime) }) : reply(401);
  }
  if (login && request.method === "GET") {
    // Older home-screen shortcuts may point directly to the activation page.
    if (!url.searchParams.has("activate")) {
      if (browser && await owner.shell(browser))
        return reply(303, null, { Location: "/" });
    }
    if (url.searchParams.has("activate")) return loginPage();
    return signIn();
  }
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
      if (browser && !all) await owner.disconnect(browser);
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
    if (request.headers.has("X-Capital-Bind")) return reply(410);
    const { token, retry } = await owner.login(
      form.get("password"), request.headers.get("CF-Connecting-IP") || "unknown",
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
  const expires = token ? await owner.check(token) : 0;
  const paired = !expires && browser && await owner.shell(browser);
  if (!expires && url.pathname === "/auth/session") {
    if (paired) return reply(204, null, { "X-Capital-Locked": "1" });
    if (!(await owner.ready())) return reply(503);
    return reply(401, null, { "X-Capital-Session-Schema": "2" });
  }
  if (!expires && !paired)
    return request.method === "GET" && url.pathname === "/"
      ? signIn(401)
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
