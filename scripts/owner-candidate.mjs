// Local packaging only. No Cloudflare calls, deploy commands or secret values.
// Run after the production build. Destination must be new and outside Git.
import assert from "node:assert/strict";
import {
  mkdir,
  writeFile,
  readFile,
  readdir,
  realpath,
  copyFile,
} from "node:fs/promises";
import { resolve, dirname, join, sep } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const output = process.argv[2];
assert(output, "Specify a new private directory outside the source tree");
const root = await realpath(".");
const target = resolve(output);
const parent = await realpath(dirname(target));
assert(parent !== root && !parent.startsWith(root + sep));
const sha =
  process.env.VERCEL_GIT_COMMIT_SHA ||
  execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert(/^[a-f0-9]{40}$/.test(sha));
const index = await readFile("dist/index.html", "utf8");
const boot = index.match(/src="\/(assets\/index-[\w-]+\.js)"/)?.[1];
assert(
  boot && (await readFile("dist/" + boot, "utf8")).includes(sha.slice(0, 7)),
  "Rebuild dist for the expected Git SHA",
);
const base = JSON.parse(await readFile("wrangler.personal-beta.jsonc", "utf8"));
const name = "capital-os-personal-beta-058";
assert(
  base.name === "capital-os-personal-beta" &&
    base.main === ".wrangler/beta/worker.js",
);
assert.deepEqual(base.durable_objects.bindings, [
  { name: "OWNER", class_name: "OwnerSessions" },
  { name: "FINANCE", class_name: "FinanceReplica" },
]);
assert(base.assets.run_worker_first && base.preview_urls === false);
await import("./beta-package.mjs");
const module = await readFile(base.main, "utf8");
const origin = module.match(
  /https:\/\/capital-os-personal-beta\.[a-z0-9-]+\.workers\.dev/,
)?.[0];
assert(
  origin && !module.includes(name + ".") && !module.includes("/test/seed"),
);
const fixed = origin.replace(base.name, name);
const candidate = module.replaceAll(origin, fixed);
assert(
  !candidate.includes(origin) && candidate.replaceAll(fixed, origin) === module,
);
const config = {
  name,
  main: "worker.mjs",
  compatibility_date: base.compatibility_date,
  workers_dev: true,
  preview_urls: false,
  version_metadata: base.version_metadata,
  assets: { directory: "./dist", binding: "ASSETS", run_worker_first: true },
  durable_objects: base.durable_objects,
  migrations: base.migrations,
};
await mkdir(target, { mode: 0o700 });
async function put(file, data) {
  await writeFile(join(target, file), data, { flag: "wx", mode: 0o600 });
}
await put("worker.mjs", candidate);
await put("wrangler.json", JSON.stringify(config, null, 2) + "\n");
await put("SOURCE_COMMIT", sha + "\n");
async function copy(dir) {
  await mkdir(join(target, dir));
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    assert(!entry.name.startsWith(".") && !entry.isSymbolicLink());
    const rel = join(dir, entry.name);
    if (entry.isDirectory()) await copy(rel);
    else {
      assert(entry.isFile() && !rel.endsWith(".map"));
      await copyFile(rel, join(target, rel));
    }
  }
}
await copy("dist");
const list = (await readdir(target, { recursive: true, withFileTypes: true }))
  .filter((x) => x.isFile())
  .map((x) => join(x.parentPath, x.name).slice(target.length + 1))
  .sort();
let sums = "";
for (const rel of list) {
  const digest = createHash("sha256")
    .update(await readFile(join(target, rel)))
    .digest("hex");
  sums += digest + "  " + rel + "\n";
}
await put("SHA256SUMS", sums);
console.log(
  sha,
  name,
  list.length,
  "files, isolated config, no credentials. Unpublished.",
);
