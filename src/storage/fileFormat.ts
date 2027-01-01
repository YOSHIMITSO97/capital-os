// The marker is a file compatibility gate, never a source of trust. Both
// generations use the same Box, keys and authenticated journal/backup checks.
// Old readers require exact outer keys. They must also refuse a re-export of
// an as-yet unedited legacy Box that could otherwise be silently mispriced.
export const fileVersion = 2;

export function fileKind(data: unknown) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error();
  const versioned = Object.hasOwn(data, "fileVersion");
  if (
    versioned &&
    (data as { fileVersion: unknown }).fileVersion !== fileVersion
  )
    throw Error("Неизвестная версия файла");
  const fields = Object.keys(data)
    .filter((k) => k !== "fileVersion")
    .sort();
  if (fields.length === 1 && fields[0] === "snapshot") return "snapshot";
  if (fields.length === 3 && fields.join() === "box,date,proof")
    return "backup";
  throw Error("Неизвестная структура файла");
}

export function snapshotFile(snapshot: import("./cipher").Box) {
  return JSON.stringify({ fileVersion, snapshot });
}
