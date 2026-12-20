import { DurableObject } from "cloudflare:workers";
// Only the authenticated Worker may call this object. One owner, one vault.
export class FinanceReplica extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS head (slot INTEGER PRIMARY KEY CHECK(slot=1), body TEXT NOT NULL)",
    );
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS chunks_v1 (id TEXT PRIMARY KEY, body TEXT NOT NULL, staged INTEGER NOT NULL)",
    );
  }
  chunk(id) {
    return (
      this.sql.exec("SELECT body FROM chunks_v1 WHERE id=?", id).toArray()[0]
        ?.body ?? null
    );
  }
  stage(id, text) {
    if (this.chunk(id) === text) return 204;
    this.sql.exec(
      "INSERT OR REPLACE INTO chunks_v1 VALUES(?,?,?)",
      id,
      text,
      Date.now(),
    );
    return 204;
  }
  loginMarker(recovery = false) {
    const row = this.sql.exec("SELECT json_extract(body, ?) AS marker FROM head WHERE slot=1", recovery ? "$.rescue.salt" : "$.master.salt").toArray()[0];
    return row?.marker ?? null;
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
      if (live?.refs && !incoming.refs) return 409;
      if (incoming.refs) {
        const ids = JSON.stringify(incoming.refs);
        const row = this.sql
          .exec(
            "SELECT COUNT(*) AS n FROM json_each(?) j JOIN chunks_v1 c ON c.id=j.value",
            ids,
          )
          .one();
        if (row.n !== incoming.refs.length) return 412;
        // Never collect a chunk of the new head. Racing stale writers fail CAS.
        this.sql.exec(
          "DELETE FROM chunks_v1 WHERE id NOT IN (SELECT value FROM json_each(?)) AND staged < ?",
          ids,
          Date.now() - 86400000,
        );
      }
      this.sql.exec("INSERT OR REPLACE INTO head VALUES (1,?)", text);
      return 204;
    });
  }
}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const binary = (x, n) =>
  typeof x === "string" && x.length === n && !/[^A-Za-z0-9+/=]/.test(x);
export function wrap(w, n) {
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
      "change,date,device,format,master,payload," +
        (p.refs ? "refs," : "") +
        "rescue,revision,sealed,tag,vault" &&
    (p.refs === undefined ||
      (Array.isArray(p.refs) &&
        p.refs.length > 0 &&
        p.refs.length <= 1024 &&
        new Set(p.refs).size === p.refs.length &&
        p.refs.every(
          (x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x),
        ))) &&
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
