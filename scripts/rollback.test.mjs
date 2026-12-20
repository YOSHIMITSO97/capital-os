import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  readdir,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { request } from "@playwright/test";
import { unstable_dev } from "wrangler";

// Pin both handler and origin guard, including the original two-column INSERT.
const legacy = "fca32d3e0f5b2138bd9178503bb396e6e50dcf88";
const text = (path) => readFile(path, "utf8");
test(
  "one workerd SQLite: original main → interrupted upgrade → v2 → main → v2",
  { timeout: 120000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "capital-rollback-"));
    const state = join(dir, "state");
    const password = randomBytes(32).toString("hex");
    await mkdir(join(dir, "worker"));
    await mkdir(join(dir, "scripts"));
    await writeFile(
      join(dir, "worker/replica.js"),
      await text("worker/replica.js"),
    );
    await writeFile(join(dir, "worker/entry.js"), await text("worker/entry.js"));
    const entry = join(dir, "scripts/local-worker.js");
    await writeFile(entry, await text("scripts/local-worker.js"));
    const config = join(dir, "scripts/wrangler.jsonc");
    const options = JSON.parse(await text("scripts/wrangler.local.jsonc"));
    options.assets.directory = resolve("dist");
    // Supply a stable version ID across local process restarts.
    delete options.version_metadata;
    await writeFile(config, JSON.stringify(options));
    let api, server, origin;
    async function stop() {
      await api?.dispose();
      await server?.stop();
      api = server = undefined;
    }
    t.after(async () => {
      await stop();
      await rm(dir, { recursive: true, force: true });
    });
    async function start(version, interrupt = false) {
      await stop();
      for (const name of ["index", "origin", "policy"]) {
        const path = "worker/" + name + ".js";
        if (version === "main" && name === "policy") continue;
        let code =
          version === "main"
            ? execFileSync("git", ["show", legacy + ":" + path], {
                encoding: "utf8",
              })
            : await text(path);
        if (interrupt && name === "policy") {
          // Throw inside the real transaction after its last write. Never ship this injection.
          const end = code.indexOf("export class SessionPolicy");
          const cut = code.lastIndexOf("}", end);
          assert.ok(cut > 0);
          code =
            code.slice(0, cut) +
            'throw Error("simulated interruption");\n' +
            code.slice(cut);
        }
        await writeFile(join(dir, path), code);
      }
      server = await unstable_dev(entry, {
        config,
        local: true,
        localProtocol: "https",
        ip: "127.0.0.1",
        port: 0,
        persist: true,
        persistTo: state,
        envFiles: [],
        vars: { OWNER_PASSWORD: password, WORKER_VERSION: { id: version } },
        logLevel: "error",
        experimental: {
          forceLocal: true,
          disableDevRegistry: true,
          disableExperimentalWarning: true,
          watch: false,
        },
      });
      origin = "https://127.0.0.1:" + server.port;
      api = await request.newContext({
        baseURL: origin,
        ignoreHTTPSErrors: true,
      });
    }
    let dbFile;
    async function inspect(fn) {
      await stop();
      const files = (await readdir(state, { recursive: true }))
        .filter((f) => f.endsWith(".sqlite") && f.includes("OwnerSessions"))
        .filter((file) => {
          const db = new DatabaseSync(join(state, file), { readOnly: true });
          try {
            return !!db
              .prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'")
              .get();
          } finally {
            db.close();
          }
        });
      assert.equal(files.length, 1);
      dbFile ??= files[0];
      assert.equal(files[0], dbFile);
      const db = new DatabaseSync(join(state, dbFile));
      try {
        fn(db);
      } finally {
        db.close();
      }
    }
    const login = async () => {
      const r = await api.post("/__fixture/session", {
        headers: { Origin: origin },
        form: { password },
        maxRedirects: 0,
      });
      assert.equal(r.status(), 303);
      const cookie = r.headers()["set-cookie"]?.split(";")[0];
      assert.ok(cookie?.startsWith("__Host-capital="));
      return cookie;
    };
    async function status(cookie, expected = 401) {
      const response = await api.get("/auth/session", {
        headers: { Cookie: cookie },
      });
      assert.equal(response.status(), expected);
    }
    async function logout(cookie, all = false) {
      const r = await api.post(all ? "/auth/logout-all" : "/auth/logout", {
        headers: { Origin: origin, Cookie: cookie },
      });
      assert.equal(r.status(), 204);
    }
    await start("main");
    const original = await login();
    await status(original, 204);
    await inspect((db) =>
      assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 1),
    );
    await start("v2", true);
    await status(original, 503);
    await inspect((db) => {
      assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 1);
      assert.equal(
        db
          .prepare(
            "SELECT count(*) n FROM sqlite_master WHERE name='sessions_v2'",
          )
          .get().n,
        0,
      );
    });
    await start("v2");
    const probe = await api.get("/auth/session");
    assert.equal(probe.status(), 401);
    assert.equal(probe.headers()["x-capital-session-schema"], "2");
    await status(original);
    const idle = await login();
    await status(idle, 204);
    await inspect((db) => {
      assert.equal(db.prepare("PRAGMA table_info(sessions)").all().length, 2);
      assert.equal(
        db.prepare("UPDATE sessions_v2 SET active=active-1800001").run()
          .changes,
        1,
      );
    });
    await start("v2");
    await status(idle);
    const single = await login();
    await logout(single);
    await status(single);
    const first = await login(),
      second = await login();
    await logout(first, true);
    await status(first);
    await status(second);
    const live = await login();
    await start("v2");
    await status(live, 204);
    const invalid = [original, idle, single, first, second, live];
    await start("main");
    for (const c of invalid) await status(c);
    await inspect((db) => {
      assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 0);
      assert.equal(db.prepare("SELECT count(*) n FROM sessions_v2").get().n, 1);
    });
    await start("main");
    const afterRollback = await login();
    await status(afterRollback, 204);
    await start("v2");
    for (const c of [...invalid, afterRollback]) await status(c);
    const again = await login();
    await status(again, 204);
    // A read-only legacy activation leaves no sessions but recreates attempts.
    await start("main");
    await status(again);
    await start("v2");
    await status(again);
    const last = await login();
    // No requests during the rollback window. No marker in SQLite.
    await start("main");
    await start("fresh-release");
    await status(last);
    await status(await login(), 204);
  },
);
