// Standalone entry point for the empty personal-beta namespace ONLY.
// The production module and its login, recovery, storage and session policy remain intact.
import app, {
  OwnerSessions as Sessions,
  opaque,
  sessionKey,
  reply,
  setCookie,
} from "../worker/index.js";
import { isOwnerOrigin } from "../worker/origin.js";
import { lifetime } from "../worker/policy.js";
export { FinanceReplica } from "../worker/replica.js";

const origin = "https://capital-os-personal-beta.danyatalipov97.workers.dev";
const hex = /^[a-f0-9]{64}$/;
export class OwnerSessions extends Sessions {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS beta_activation (id INTEGER PRIMARY KEY CHECK(id=1), consumed INTEGER NOT NULL)",
    );
  }
  canEnroll() {
    return !!(
      this.env.OWNER_PASSWORD?.length >= 32 &&
      hex.test(this.env.BETA_INVITE_DIGEST || "") &&
      Number(this.env.BETA_INVITE_UNTIL) > Date.now() &&
      !this.sql
        .exec(
          "SELECT 1 FROM beta_activation UNION ALL SELECT 1 FROM account_login UNION ALL SELECT 1 FROM recovery_login LIMIT 1",
        )
        .toArray().length
    );
  }
  async enroll(code, ip) {
    if (!this.canEnroll()) return {};
    const secret = this.env.OWNER_PASSWORD;
    const source = await sessionKey(secret, "source:" + ip);
    const slot = this.policy.reserve(source, Date.now());
    if (slot.retry) return { retry: slot.retry };
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(code),
    );
    const expected = Uint8Array.from(
      this.env.BETA_INVITE_DIGEST.match(/../g),
      (p) => parseInt(p, 16),
    );
    if (!crypto.subtle.timingSafeEqual(hash, expected)) return {};
    const token = opaque();
    const key = await sessionKey(secret, "v2:" + token);
    return this.ctx.storage.transactionSync(() => {
      if (!this.canEnroll()) return {};
      this.sql.exec("INSERT INTO beta_activation VALUES (1,?)", Date.now());
      this.policy.issue(slot, key, Date.now());
      return { token };
    });
  }
}
function activation(status = 401) {
  return reply(
    status,
    `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
 <title>CAPITAL OS · Personal Beta</title><style>
 :root{font:16px -apple-system,system-ui,sans-serif;color:#10294c;background:linear-gradient(145deg,#c7e5ff,#f3f8ff);min-height:100%}body{margin:0;padding:16px}main{max-width:400px;margin:12vh auto 0;background:#ffffffed;border-radius:26px;padding:24px;box-shadow:0 16px 42px #16468b1a}
 h1{font-size:26px;letter-spacing:-.7px}small{color:#1854b9;font-weight:700;letter-spacing:.08em}p{line-height:1.45;color:#415576;font-size:15px}label{font-weight:550}input,button{box-sizing:border-box;font:inherit;width:100%;border-radius:14px;padding:14px;margin:10px 0;border:1px solid #a9bed9}button{background:#1458c8;color:white;border:0;font-weight:650}strong{color:#9e371d}</style>
 <main><small>CAPITAL OS · 0.5.5</small><h1>Первый вход владельца</h1>
 <p>Personal Beta · Отдельное хранилище. До завершения проверки используйте только учебные данные.</p>
 ${status === 403 ? "<p><strong>Код недействителен или уже использован.</strong></p><p>Если профиль уже создан, вернитесь к приложению на этом устройстве. <a href='/'>Открыть журнал</a></p>" : ""}
 <form action="/beta/activate" method="post" autocomplete="off"><label>Одноразовый код приглашения<input name="code" type="password" maxlength="64" required autocomplete="off" autocapitalize="off" spellcheck="false"></label><button>Открыть Personal Beta</button></form>
 <p>Сразу после входа выберите «Создать». Сохраните ключ восстановления отдельно и дождитесь синхронизации, прежде чем закрывать Safari.</p></main></html>`,
    { "Content-Type": "text/html; charset=utf-8" },
  );
}
async function route(req, env, ctx) {
  const u = new URL(req.url);
  if (u.origin !== origin || !isOwnerOrigin(req)) return reply(403);
  if (u.pathname !== "/beta/activate") {
    const res = await app.fetch(req, env, ctx);
    if (res.status !== 401 || u.pathname !== "/" || req.method !== "GET")
      return res;
    if (
      (await env.OWNER.getByName("owner").canEnroll()) &&
      !(await env.FINANCE.getByName("owner").loginMarker())
    )
      return activation();
    return res;
  }
  if (
    req.method !== "POST" ||
    req.headers.get("Origin") !== origin ||
    u.search ||
    !/^application\/x-www-form-urlencoded(?:;|$)/i.test(
      req.headers.get("Content-Type") || "",
    )
  )
    return reply(403);
  const length = Number(req.headers.get("Content-Length"));
  if (!length || length > 256) return reply(400);
  const code = new URLSearchParams(await req.text()).get("code")?.trim() || "";
  if (!hex.test(code) || (await env.FINANCE.getByName("owner").loginMarker()))
    return activation(403);
  const result = await env.OWNER.getByName("owner").enroll(
    code,
    req.headers.get("CF-Connecting-IP") || "unknown",
  );
  if (result.retry)
    return reply(429, "Повторите через минуту.", {
      "Retry-After": String(result.retry),
    });
  if (!result.token) return activation(403);
  return reply(303, null, {
    Location: "/",
    "Set-Cookie": setCookie(result.token, lifetime),
  });
}
export default {
  async fetch(request, env, ctx) {
    let res;
    try {
      res = await route(request, env, ctx);
    } catch {
      res = reply(503, "Доступ закрыт");
    }
    res.headers.set("Strict-Transport-Security", "max-age=300");
    res.headers.set("X-Frame-Options", "DENY");
    res.headers.set(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=()",
    );
    res.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
    return res;
  },
};
