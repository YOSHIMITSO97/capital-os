import { DurableObject } from "cloudflare:workers";
// Only the authenticated Worker may call this object. One owner, one vault.
export class FinanceReplica extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS head (slot INTEGER PRIMARY KEY CHECK(slot=1), body TEXT NOT NULL)",
    );
  }
  latest() {
    return (
      this.sql.exec("SELECT body FROM head WHERE slot=1").toArray()[0]?.body ??
      null
    );
  }
  publish(base, baseTag, text) {
    return this.ctx.storage.transactionSync(() => {
      const current = this.latest();
      if (current === text) return 204;
      const live = current && JSON.parse(current);
      const incoming = JSON.parse(text);
      if (
        baseTag !== (live?.tag ?? null) ||
        base !== (live?.change ?? null) ||
        (live &&
          (live.vault !== incoming.vault ||
            incoming.revision <= live.revision ||
            incoming.change === live.change))
      )
        return 409;
      this.sql.exec("INSERT OR REPLACE INTO head VALUES (1,?)", text);
      return 204;
    });
  }
}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const binary = (x, n) =>
  typeof x === "string" && x.length === n && !/[^A-Za-z0-9+/=]/.test(x);
function wrap(w, n) {
  return (
    w &&
    Object.keys(w).sort().join() === "data,iv,salt" &&
    binary(w.iv, 16) &&
    binary(w.salt, 24) &&
    binary(w.data, n)
  );
}
export function validPacket(p) {
  return (
    p &&
    Object.keys(p).sort().join() ===
      "change,date,device,format,master,payload,rescue,revision,sealed,tag,vault" &&
    p.format === 1 &&
    [p.vault, p.change, p.device].every(
      (x) => typeof x === "string" && uuid.test(x),
    ) &&
    Number.isSafeInteger(p.revision) &&
    Number.isSafeInteger(p.payload) &&
    p.payload > 0 &&
    p.revision >= p.payload &&
    typeof p.date === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(p.date) &&
    binary(p.tag, 44) &&
    wrap(p.master, 64) &&
    wrap(p.rescue, 64) &&
    p.sealed?.data?.length >= 24 &&
    wrap(p.sealed, p.sealed.data.length)
  );
}
