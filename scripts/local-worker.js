// Test entry point only. Adapt loopback to an in-process request to the
// production handler. No outbound request to workers.dev is made.
import worker, { OwnerSessions } from "../worker/index.js";
import { ownerOrigin } from "../worker/origin.js";
export { OwnerSessions };
export { FinanceReplica } from "../worker/replica.js";

export default {
  fetch(request, env) {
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
