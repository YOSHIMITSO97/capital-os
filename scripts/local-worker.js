// Test entry point only. Adapt loopback to an in-process request to the
// production handler. No outbound request to workers.dev is made.
import worker, { OwnerSessions as Base } from "../worker/index.js";
import { ownerOrigin } from "../worker/origin.js";
// Loopback-only test harness. No fixture route exists in worker/index.js.
export class OwnerSessions extends Base {
  async fixtureSession(value) {
    const marker = "test-only";
    if (!this.hasAccount(marker)) {
      const utf = new TextEncoder();
      const secret = this.env.OWNER_PASSWORD;
      const key = await crypto.subtle.importKey("raw", utf.encode(secret),
        {name:"HMAC",hash:"SHA-256"},false,["sign"]);
      const verifier = await crypto.subtle.sign("HMAC",key,
        utf.encode("account-v1:" + marker + ":" + secret));
      this.sql.exec("INSERT OR IGNORE INTO account_login VALUES(1,?,?)",marker,verifier);
    }
    return this.accountLogin(value, marker, "loopback");
  }
}
export { FinanceReplica } from "../worker/replica.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol !== "https:" || url.hostname !== "127.0.0.1") {
      return worker.fetch(request, env);
    }
    const headers = new Headers(request.headers);
    const host = headers.get("Host");
    if (!host || host === url.host)
      headers.set("Host", new URL(ownerOrigin).host);
    if (headers.get("Origin") === url.origin)
      headers.set("Origin", ownerOrigin);
    else if (headers.has("Origin")) headers.set("Origin", "null");
    if (env.TEST_LEGACY_ACCOUNT === "1" && url.pathname === "/auth/register-account" &&
        headers.get("Cookie")?.includes("legacy_fixture=1")) {
      return new Response(null, {status:503});
    }
    if (url.pathname === "/__fixture/session" && request.method === "POST") {
      if (headers.get("Origin") !== ownerOrigin || headers.get("Host") !== new URL(ownerOrigin).host)
        return new Response(null,{status:403});
      if (env.WORKER_VERSION?.id === "main") {
        url.pathname="/auth/login";
      } else {
        const value = new URLSearchParams(await request.text()).get("password");
        const {token,retry}=await env.OWNER.getByName("owner").fixtureSession(value);
        if (retry) return new Response(null,{status:429,headers:{"Retry-After":String(retry)}});
        if (!token) return new Response(null,{status:401});
        const response = await worker.fetch(new Request(ownerOrigin+"/auth/session",{headers}),env);
        const h = new Headers(response.headers);
        h.set("Location","/");
        h.set("Set-Cookie","__Host-capital="+token+"; Max-Age=28800; Path=/; Secure; HttpOnly; SameSite=Strict");
        return new Response(null,{status:303,headers:h});
      }
    }
    const target = new URL(ownerOrigin);
    target.pathname = url.pathname;
    target.search = url.search;
    return worker.fetch(
      new Request(target, {
        method: request.method,
        headers,
        body: request.body,
      }),
      env,
    );
  },
};
