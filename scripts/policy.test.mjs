import { DatabaseSync } from "node:sqlite";
import { SessionPolicy } from "../worker/policy.js";
import { test } from "node:test";
import assert from "node:assert/strict";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(
    "CREATE TABLE sessions (key BLOB PRIMARY KEY, expires INTEGER NOT NULL); INSERT INTO sessions VALUES (x'01',99999999)",
  );
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      return { one: () => rows[0], toArray: () => rows };
    },
  };
  const policy = new SessionPolicy(sql);
  assert.equal(policy.check(Buffer.from([1]), "read", 100), 0);
  return policy;
}
test("idle cutoff is exclusive, reads cannot extend it, activity cannot exceed eight hours", () => {
  const p = fixture();
  const minute = 60000;
  p.issue(p.reserve("one", 0), "a", 0);
  assert.equal(p.check("a", "read", 29 * minute), 30 * minute);
  assert.equal(p.check("a", "activity", 30 * minute), 0);
  p.issue(p.reserve("two", 0), "b", 0);
  for (let m = 20; m < 480; m += 20)
    assert.equal(
      p.check("b", "activity", m * minute),
      Math.min(480, m + 30) * minute,
    );
  assert.equal(p.check("b", "activity", 480 * minute), 0);
});
test("source isolation, concurrent slots, global cap and recovery", () => {
  const p = fixture();
  for (let i = 0; i < 5; i++) assert.ok(p.reserve("first", 0).id);
  assert.equal(p.reserve("first", 1).retry, 60);
  for (let i = 0; i < 45; i++) assert.ok(p.reserve("other" + i, 0).id);
  assert.equal(p.reserve("new", 59999).retry, 1);
  assert.ok(p.reserve("first", 60000).id);
});
