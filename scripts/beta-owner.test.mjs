// node scripts/beta-package.mjs && node --test scripts/beta-owner.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { unstable_dev } from "wrangler";
import { request } from "@playwright/test";
const base = "https://capital-os-personal-beta.danyatalipov97.workers.dev";
const random = () => randomBytes(32).toString("hex");
async function setup(t, ttl) {
  const code = random();
  const server = await unstable_dev("scripts/beta-loopback.js", {
    config: "scripts/wrangler.local.jsonc",
    local: true,
    localProtocol: "https",
    ip: "127.0.0.1",
    port: 0,
    persist: false,
    envFiles: [],
    logLevel: "error",
    experimental: {
      disableDevRegistry: true,
      disableExperimentalWarning: true,
      forceLocal: true,
      watch: false,
    },
    vars: {
      OWNER_PASSWORD: random(),
      BETA_INVITE_DIGEST: createHash("sha256").update(code).digest("hex"),
      BETA_INVITE_UNTIL: String(Date.now() + ttl),
    },
  });
  t.after(() => server.stop());
  const local = "https://127.0.0.1:" + server.port;
  const mf = {
    async dispatchFetch(url, options = {}) {
      const api = await request.newContext({ ignoreHTTPSErrors: true });
      try {
        const response = await api.fetch(url.replace(base, local), {
          method: options.method,
          headers: options.headers,
          data: options.body,
          maxRedirects: 0,
        });
        return new Response(
          response.status() === 204 ? null : await response.body(),
          { status: response.status(), headers: response.headers() },
        );
      } finally {
        await api.dispose();
      }
    },
  };
  const get = (path, headers = {}) =>
    mf.dispatchFetch(base + path, { headers, redirect: "manual" });
  const post = (token, origin = local) =>
    mf.dispatchFetch(base + "/beta/activate", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "code=" + token,
      redirect: "manual",
    });
  return { mf, get, post, code };
}
test("Empty beta permits one initial owner session only", async (t) => {
  const { mf, get, post, code } = await setup(t, 120000);
  const first = await get("/");
  assert.equal(first.status, 401);
  assert.match(await first.text(), /Одноразовый/);
  assert.equal((await get("/api/vault")).status, 401);
  assert.equal((await get("/index.html")).status, 401);
  assert.equal((await post(code, "https://example.com")).status, 403);
  assert.equal((await post(random())).status, 403);
  const attempts = await Promise.all([post(code), post(code)]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [303, 403]);
  const cookie = attempts
    .find((r) => r.status === 303)
    .headers.get("set-cookie");
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
  const headers = { Cookie: cookie.split(";")[0] };
  assert.equal((await get("/auth/session", headers)).status, 204);
  assert.equal((await get("/api/vault", headers)).status, 204);
  const home = await get("/", headers);
  assert.match(await home.text(), /<!doctype html>/i);
  assert.doesNotMatch(
    home.headers.get("Content-Security-Policy"),
    /unsafe-eval/,
  );
  assert.equal((await post(code)).status, 403);
  assert.doesNotMatch(await (await get("/")).text(), /Одноразовый/);
});
test("Expired invitation cannot bootstrap a session", async (t) => {
  const { get, post, code } = await setup(t, -1);
  assert.equal((await post(code)).status, 403);
  assert.doesNotMatch(await (await get("/")).text(), /Одноразовый/);
});
