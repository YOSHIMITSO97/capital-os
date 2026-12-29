// Local timing of Capture matching and preview. No account data, no network.
import { createServer } from "vite";
const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  logLevel: "error",
});
try {
  const { makeRows, stage, commitRows } = await server.ssrLoadModule(
    "/src/capture/model.ts",
  );
  const { blank, project } = await server.ssrLoadModule("/src/core/journal.ts");
  const { parseCapture } = await server.ssrLoadModule(
    "/src/capture/parseCapture.ts",
  );
  const { today } = await server.ssrLoadModule("/src/core/time.ts");
  const opened = "2020-01-01",
    date = today();
  const j = blank();
  const text = "На счёте 150 000 рублей. Получил премию 120 рублей.";
  const initial = await commitRows(
    j,
    await makeRows(j, [
      {
        text,
        source: "Текст",
        candidates: parseCapture(text, opened).map((c) => ({
          ...c,
          date: opened,
        })),
      },
    ]),
  );
  const rid = initial.ops[0],
    row = initial.capture.entries[0].rows[1];
  const data = [
    {
      text: "synthetic 500",
      source: "CSV",
      candidates: Array.from({ length: 500 }, (_, i) => ({
        ...row,
        title: "Пополнение",
        date,
        kind: "income",
        amount: i + 1,
        fields: { externalId: "income-" + i },
      })),
    },
  ];
  for (const count of [1000, 5000, 10000, 25000, 50000, 100000]) {
    const rows = Array.from({ length: count }, (_, i) => ({
      ...row,
      amount: i + 1,
      ref: "old" + i,
      externalKey: "oldid" + i,
      id: "row" + i,
    }));
    const journal = {
      ...initial,
      ops: rows.map((r, i) => ({
        ...rid,
        amount: r.amount * 100,
        id: "op-" + i,
      })),
      capture: {
        entries: Array.from({ length: Math.ceil(count / 500) }, (_, i) => ({
          ...initial.capture.entries[0],
          id: "batch" + i,
          rows: rows.slice(i * 500, i * 500 + 500),
        })),
      },
    };
    const base = project(journal).wealth;
    const start = performance.now();
    const out = await makeRows(journal, data);
    const mid = performance.now();
    const preview = stage(journal, out);
    const end = performance.now();
    if (
      out.some((r) => r.skip || r.conflict) ||
      preview.projection.wealth - base !== 12525000
    )
      throw Error("unexpected result");
    console.log(
      count,
      Math.round(mid - start),
      Math.round(end - mid),
      preview.projection.wealth - base,
      out.filter((r) => r.duplicate).length,
    );
  }
} finally {
  await server.close();
}
