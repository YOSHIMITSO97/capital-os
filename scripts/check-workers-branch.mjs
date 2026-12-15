// Workers Builds may run a preview command even when preview_urls is false.
const { WORKERS_CI, WORKERS_CI_BRANCH } = process.env;
if ((WORKERS_CI === "1" || WORKERS_CI_BRANCH) && WORKERS_CI_BRANCH !== "main") {
  console.error("Cloudflare Workers Builds: разрешена только ветка main.");
  process.exitCode = 1;
}
