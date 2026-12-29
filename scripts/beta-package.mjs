import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
// Only the isolated build gets the new fixed origin and the one-use bootstrap entry.
// No live bindings, no secrets, no deployment.
const prod = "https://capital-os-dev.danyatalipov97.workers.dev";
const beta = "https://capital-os-personal-beta.danyatalipov97.workers.dev";
await build({
  entryPoints: ["beta/worker.js"],
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "neutral",
  external: ["cloudflare:workers"],
  outfile: ".wrangler/beta/worker.js",
  plugins: [
    {
      name: "beta-fixed-origin",
      setup(b) {
        b.onLoad({ filter: /worker[\\/]origin\.js$/ }, async ({ path }) => {
          const code = await readFile(path, "utf8");
          assert.equal(code.split(prod).length, 2);
          return { contents: code.replace(prod, beta) };
        });
        b.onLoad({ filter: /worker[\\/]index\.js$/ }, async ({ path }) => ({
          contents:
            (await readFile(path, "utf8")) +
            "\nexport {opaque, sessionKey, reply, setCookie};\n",
        }));
      },
    },
  ],
});
const source = await readFile(".wrangler/beta/worker.js", "utf8");
assert.ok(
  source.includes(beta) &&
    !source.includes(prod) &&
    !source.includes("/test/seed"),
);
