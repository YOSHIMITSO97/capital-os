// Strictly local adapter for verifying the packaged module with the same CSP.
import worker from "../.wrangler/beta/worker.js";
export { OwnerSessions, FinanceReplica } from "../.wrangler/beta/worker.js";
const beta = "https://capital-os-personal-beta.danyatalipov97.workers.dev";
export default {
  fetch(request, env, ctx) {
    const u = new URL(request.url);
    if (u.protocol !== "https:" || u.hostname !== "127.0.0.1")
      return new Response(null, { status: 403 });
    const h = new Headers(request.headers);
    h.set("host", new URL(beta).host);
    if (h.get("origin") === u.origin) h.set("origin", beta);
    return worker.fetch(
      new Request(
        beta + u.pathname + u.search,
        new Request(request, { headers: h }),
      ),
      env,
      ctx,
    );
  },
};
