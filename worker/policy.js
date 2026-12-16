export const lifetime = 8 * 60 * 60;
const idle = 30 * 60_000;
const windowMs = 60_000;

// Called inside storage.transactionSync. Never import tokens from another
// generation. Old main re-creates attempts on every cold start, even if it
// only checks a cookie and never signs anyone in.
export function migrateSessions(sql, version) {
  if (typeof version !== "string" || !version)
    throw Error("Missing Worker version");
  const columns = sql
    .exec("PRAGMA table_info(sessions)")
    .toArray()
    .map((c) => c.name)
    .join(",");
  if (columns === "key,expires,active") {
    // Unreleased 008 schema. Its only contents are disposable login sessions.
    sql.exec("DROP TABLE sessions");
  } else if (columns && columns !== "key,expires") {
    throw Error("Unknown session schema");
  }
  sql.exec(
    "CREATE TABLE IF NOT EXISTS sessions (key BLOB PRIMARY KEY, expires INTEGER NOT NULL)",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS sessions_v2 (key BLOB PRIMARY KEY, expires INTEGER NOT NULL, active INTEGER NOT NULL)",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS login_slots (at INTEGER NOT NULL, source BLOB NOT NULL)",
  );
  sql.exec(
    "CREATE TABLE IF NOT EXISTS session_release (id INTEGER PRIMARY KEY CHECK(id=1), version TEXT NOT NULL)",
  );
  const prior = sql
    .exec("SELECT version FROM session_release WHERE id=1")
    .toArray()[0];
  const legacy = sql.exec("PRAGMA table_info(attempts)").toArray();
  if (legacy.length && (legacy.length !== 1 || legacy[0].name !== "at"))
    throw Error("Unknown attempt schema");
  if (
    prior?.version !== version ||
    legacy.length ||
    sql.exec("SELECT 1 FROM sessions LIMIT 1").toArray().length
  ) {
    sql.exec("DELETE FROM sessions");
    sql.exec("DELETE FROM sessions_v2");
    // Only the old, transient throttle window. Preserve v2 login_slots.
    if (legacy.length) sql.exec("DROP TABLE attempts");
    sql.exec(
      "INSERT OR REPLACE INTO session_release (id, version) VALUES (1, ?)",
      version,
    );
  }
}

export class SessionPolicy {
  constructor(storage, version) {
    this.db = storage.sql;
    storage.transactionSync(() => migrateSessions(this.db, version));
  }

  // Synchronous reservation inside the single owner DO. Concurrent attempts
  // count until successful authentication releases their individual slot.
  reserve(source, now) {
    for (const [limit, filter, args] of [
      [5, " AND source = ?", [source]],
      [50, "", []],
    ]) {
      const row = this.db
        .exec(
          "SELECT COUNT(*) AS count, MIN(at) AS first FROM login_slots WHERE at > ?" +
            filter,
          now - windowMs,
          ...args,
        )
        .one();
      if (row.count >= limit)
        return { retry: Math.ceil((row.first + windowMs - now) / 1000) };
    }
    this.db.exec("DELETE FROM login_slots WHERE at <= ?", now - windowMs);
    const { id } = this.db
      .exec(
        "INSERT INTO login_slots VALUES (?, ?) RETURNING rowid AS id",
        now,
        source,
      )
      .one();
    return { id, now, source };
  }

  issue(slot, key, now) {
    this.db.exec(
      "DELETE FROM login_slots WHERE rowid=? AND at=? AND source=?",
      slot.id,
      slot.now,
      slot.source,
    );
    this.db.exec(
      "DELETE FROM sessions_v2 WHERE expires<=? OR active<=?",
      now,
      now - idle,
    );
    this.db.exec(
      "INSERT INTO sessions_v2(key,expires,active) VALUES (?,?,?)",
      key,
      now + lifetime * 1000,
      now,
    );
  }

  check(key, action, now) {
    const row = this.db
      .exec("SELECT expires,active FROM sessions_v2 WHERE key=?", key)
      .toArray()[0];
    if (!row || row.expires <= now || row.active + idle <= now) return 0;
    if (action === "all") this.db.exec("DELETE FROM sessions_v2");
    if (action === "logout")
      this.db.exec("DELETE FROM sessions_v2 WHERE key=?", key);
    if (action === "activity" && now > row.active) {
      this.db.exec("UPDATE sessions_v2 SET active=? WHERE key=?", now, key);
      row.active = now;
    }
    return Math.min(row.expires, row.active + idle);
  }
}
