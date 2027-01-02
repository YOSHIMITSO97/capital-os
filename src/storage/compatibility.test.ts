import { expect, it } from "vitest";
import { blank, project, type Journal, type Position } from "../core/journal";
import { Keys, id, recoveryCode, hash } from "./cipher";
import { fileKind, snapshotFile } from "./fileFormat";
import { readBackup } from "./local";
import { pack, unpack } from "./pages";

const account: Position = {
  key: "a",
  name: "Счёт",
  opening: 50000,
  kind: "account",
  type: "Банковский счёт",
  date: "2026-12-01",
  rate: 0,
  term: 0,
  payment: 0,
  due: "",
  archived: false,
};
function example(): Journal {
  return {
    ...blank(),
    items: [
      account,
      {
        ...account,
        key: "d",
        name: "Кредит",
        kind: "debt",
        type: "Кредит",
        opening: 9000,
        contract: { initialInterest: 500, original: 9000 },
      },
    ],
  };
}
const phrase = "synthetic recovery rehearsal";
it("EF-01/02: protects the 405 ₽ opening balance even before any operation and reads old files", async () => {
  const code = recoveryCode(),
    k = await Keys.create(phrase, code),
    j = example();
  const device = id();
  for (const layout of ["v1", "auto"] as const) {
    const box = await k.save(j, 1, device, layout);
    if (layout === "auto") expect(box.refs).toHaveLength(1);
    const external = JSON.parse(await k.backup(box));
    expect(external.fileVersion).toBe(2);
    const { fileVersion, ...unmarked } = external;
    for (const file of [
      external,
      unmarked,
      { snapshot: box },
      JSON.parse(snapshotFile(box)),
    ]) {
      const restored = await readBackup(
        new Blob([JSON.stringify(file)]),
        code,
        true,
      );
      expect(restored.journal).toEqual(j);
      expect(project(restored.journal)).toMatchObject({
        wealth: 40500,
        debt: 9500,
      });
      restored.keys.lock();
    }
    await expect(
      readBackup(
        new Blob([JSON.stringify({ ...external, fileVersion: 3 })]),
        code,
        true,
      ),
    ).rejects.toThrow();
  }
  k.lock();
}, 15000);
it("rejects malformed, mixed, future or incomplete files before an import can be treated as valid", async () => {
  for (const bad of [
    { fileVersion: null, snapshot: {} },
    { box: {}, date: "", proof: "", snapshot: {} },
    { snapshot: {}, future: true },
    { "box,date,proof": 1 },
  ]) {
    expect(() => fileKind(bad)).toThrow();
  }
  const code = recoveryCode(),
    k = await Keys.create(phrase, code),
    device = id();
  const j = example();
  await expect(k.save({ ...j, version: 4 }, 1, device)).rejects.toThrow();
  await expect(k.save({ ...j, extra: NaN }, 1, device)).rejects.toThrow();
  const bad = await k.save({ ...j, items: [account, account] }, 1, device);
  for (const text of [
    snapshotFile(bad),
    await k.backup(bad),
    snapshotFile({ ...bad, chunks: undefined }),
  ])
    await expect(readBackup(new Blob([text]), code, true)).rejects.toThrow();
  k.lock();
}, 15000);
it("retains extension fields and checks stream counts and page framing, including an old v2 index", async () => {
  const j = {
    ...example(),
    extension: { reference: "extra", sequence: [1, 2] },
    signature: {
      enabled: true,
      goals: { a: "x", b: "y", c: "z", d: "w", e: "f" },
    },
  };
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const index = (await pack(j, new Map(), hash, async (i, _k, _h, data) => {
    chunks[i] = data!.slice();
  }))!;
  const load = (x: typeof index) =>
    unpack(
      x,
      x.pages.length,
      async (i) => chunks[i].slice(),
      async () => {},
    );
  expect(await load(index)).toEqual(j);
  expect(await load({ segments: 2, pages: index.pages })).toEqual(j);
  await expect(
    load({ ...index, pages: index.pages.slice(0, -1) }),
  ).rejects.toThrow();
  await expect(load({ ...index, counts: [] })).rejects.toThrow();
  await expect(
    load({ ...index, segments: 3 } as unknown as typeof index),
  ).rejects.toThrow();
});

it("058 · older readers reject v4 semantics, current backup and snapshot keep both periods, history and limits",async()=>{
  const j=blank();
  j.items=[account];
  const {defaults}=await import("../core/journal");
  const payment={...defaults,kind:"expense" as const,id:"dec",date:"2026-12-30",from:"a",to:"",amount:12345,plan:true};
  j.ops=[
    {...payment,event:{exceptions:{"2026-12-30":{date:"2027-01-03"}}}},
    {...payment,id:"jan",plan:false,date:"2027-01-03",planId:"dec~2026-12-30"},
  ];
  j.history=[payment];
  j.limits=[{category:"Прочее",month:"2026-12",amount:33333,carry:true}];
  const {inflateSync}=await import("fflate");
  const chunks:Uint8Array[]=[];
  const index=await pack(j,new Map(),hash,async(i,_key,_hash,bytes)=>{chunks[i]=bytes!.slice()});
  const header = JSON.parse(new TextDecoder().decode(inflateSync(chunks[index!.pages[0][1]])));
  expect(header.version).toBe(4);
  const code=recoveryCode(),keys=await Keys.create(phrase,code);
  const box=await keys.save(j,1,id());
  for(const text of [snapshotFile(box),await keys.backup(box)]) {
    const restored=await readBackup(new Blob([text]),code,true);
    expect(restored.journal).toEqual(j);
    expect(project(restored.journal,"2026-12")).toMatchObject({expenses:0});
    expect(project(restored.journal,"2027-01")).toMatchObject({expenses:12345,wealth:37655});
    restored.keys.lock();
  }
  keys.lock();
},15000);
