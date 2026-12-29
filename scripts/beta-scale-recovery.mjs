// Only called by beta-scale.mjs for its own ephemeral 127.0.0.1 test Worker.
// Fault injection is restricted to that isolated, synthetic browser profile.
export async function faults(
  page,
  other,
  install,
  phrase,
  code,
  device,
  checksum,
) {
  const base = new URL(page.url());
  if (
    base.hostname !== "127.0.0.1" ||
    new URL(other.url()).origin !== base.origin
  )
    throw Error("loopback only");
  const before = await page.evaluate(
    async ({ phrase, device }) => {
      const { current, prior } = await app.local();
      const k = await app.Keys.unlock(current.box, phrase),
        j = await app.unseal(k, current.box);
      if (!prior.length) throw Error("missing previous revision");
      const expected = (await check(j)).hash;
      const mustReject = async (f) => {
        try {
          await f();
        } catch {
          return;
        }
        throw Error("unexpected success");
      };
      const damaged = JSON.parse(await k.backup(current.box));
      damaged.box.chunks[0].data = damaged.box.chunks[1].data;
      await mustReject(() =>
        app.readBackup(new Blob([JSON.stringify(damaged)]), phrase, false),
      );
      j.ops.push({
        ...j.ops[1],
        date: "2026-12-29",
        id: app.id(),
        amount: 54887,
      });
      const box = await k.save(j, current.box.revision + 1, device),
        pending = app.edited(current, box);
      let calls = 0;
      await mustReject(() =>
        app.commit(current, pending, device, () => {
          if (++calls === 3) throw Error("synthetic interrupt before commit");
        }),
      );
      const after = (await app.local()).current;
      if (
        calls !== 3 ||
        after.stamp !== current.stamp ||
        (await check(await app.unseal(k, after.box))).hash !== expected
      )
        throw Error("atomicity");
      await app.commit(current, pending, device, guard);
      await mustReject(() => app.commit(current, pending, device, guard));
      return { expected, changed: (await check(j)).hash };
    },
    { phrase, device },
  );
  const matcher = base.origin + "/api/vault";
  let blocked = 0;
  await page.route(matcher, (route) => {
    if (route.request().method() === "PUT") {
      blocked++;
      return route.abort("internetdisconnected");
    }
    return route.continue();
  });
  await page.evaluate(async (phrase) => {
    const { current } = await app.local();
    const k = await app.Keys.unlock(current.box, phrase);
    try {
      await app.synchronize(current, k, guard);
    } catch {
      return;
    }
    throw Error("interrupted publish accepted");
  }, phrase);
  if (blocked !== 1) throw Error("publish was not intercepted");
  await page.unroute(matcher);
  await page.reload();
  await install(page);
  await page.evaluate(
    async ({ phrase, device, before }) => {
      const { current, prior } = await app.local();
      const k = await app.Keys.unlock(current.box, phrase);
      const verify = async (box, hash) => {
        if ((await check(await app.unseal(k, box))).hash !== hash)
          throw Error("diff after interruption");
      };
      if (!current.dirty || prior.length < 2)
        throw Error("unsynced change missing");
      await verify(current.box, before.changed);
      await verify(prior[0], before.expected);
      await verify(await app.remote(guard), before.expected);
      const next = await app.synchronize(current, k, guard);
      if (!next.next || next.next.dirty) throw Error("retry");
      await app.commit(current, next.next, device, guard);
      await verify(await app.remote(guard), before.changed);
    },
    { phrase, device, before },
  );
  await other.evaluate(
    async ({ code, checksum }) => {
      const { current } = await app.local();
      const k = await app.Keys.unlock(current.box, code, true);
      const j = await app.unseal(k, current.box);
      if ((await check(j)).hash !== checksum.hash)
        throw Error("overwritten revision");
      const conflict = await app.synchronize(current, k, guard);
      if (!conflict.conflict || conflict.next)
        throw Error("stale revision accepted");
      if ((await app.local()).current.stamp !== current.stamp)
        throw Error("local revision changed");
    },
    { code, checksum },
  );
  console.log(
    "PASS backup tamper, IndexedDB abort, stale tab, interrupted PUT, retained previous revision, retry, concurrent conflict",
  );
}
