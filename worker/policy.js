export const lifetime = 8 * 60 * 60;
const idle = 30 * 60_000;
const windowMs = 60_000;

export class SessionPolicy {
  constructor(sql) {
    this.db = sql;
    // Pre-008 sessions have no last activity. Force a fresh login on upgrade.
    sql.exec(
      "CREATE TABLE IF NOT EXISTS sessions (key BLOB PRIMARY KEY, expires INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 0)",
    );
    if (
      !sql
        .exec("PRAGMA table_info(sessions)")
        .toArray()
        .some((c) => c.name === "active")
    ) {
      sql.exec(
        "ALTER TABLE sessions ADD COLUMN active INTEGER NOT NULL DEFAULT 0",
      );
      sql.exec("DELETE FROM sessions");
    }
    sql.exec(
      "CREATE TABLE IF NOT EXISTS login_slots (at INTEGER NOT NULL, source BLOB NOT NULL)",
    );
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
      "DELETE FROM sessions WHERE expires<=? OR active<=?",
      now,
      now - idle,
    );
    this.db.exec(
      "INSERT INTO sessions(key,expires,active) VALUES (?,?,?)",
      key,
      now + lifetime * 1000,
      now,
    );
  }

  check(key, action, now) {
    const row = this.db
      .exec("SELECT expires,active FROM sessions WHERE key=?", key)
      .toArray()[0];
    if (!row || row.expires <= now || row.active + idle <= now) return 0;
    if (action === "all") this.db.exec("DELETE FROM sessions");
    if (action === "logout")
      this.db.exec("DELETE FROM sessions WHERE key=?", key);
    if (action === "activity" && now > row.active) {
      this.db.exec("UPDATE sessions SET active=? WHERE key=?", now, key);
      row.active = now;
    }
    return Math.min(row.expires, row.active + idle);
  }
}
