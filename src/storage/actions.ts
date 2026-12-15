import { openDB } from "idb";
const db = openDB("capital-staging-demo", 1, {
  upgrade(database, oldVersion) {
    if (oldVersion < 1) database.createObjectStore("actions");
  },
});
export async function read() {
  return (await db).get("actions", "done-v1") as Promise<string[] | undefined>;
}
export async function save(ids: string[]) {
  await (await db).put("actions", ids, "done-v1");
}
