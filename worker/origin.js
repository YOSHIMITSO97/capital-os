// Fixed in the production bundle. Headers and environment variables cannot
// select the approved destination.
export const ownerOrigin = "https://capital-os-dev.danyatalipov97.workers.dev";
const authority = new URL(ownerOrigin).host;

export function isOwnerOrigin(request) {
  const url = new URL(request.url);
  const host = request.headers.get("host")?.toLowerCase();
  return (
    url.protocol === "https:" &&
    url.origin === ownerOrigin &&
    (host === undefined || host === authority || host === authority + ":443")
  );
}
