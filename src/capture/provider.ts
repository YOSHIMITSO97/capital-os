// Disabled by default. This boundary classifies only user-reviewed redacted
// fragments. No provider, client key, HTTP transport or journal write here.
const labels = [
  "loan",
  "card",
  "account",
  "plan",
  "asset",
  "salary",
  "expense",
  "income",
  "unknown",
] as const;
type Hint = { index: number; kind: (typeof labels)[number]; review: true };
export const hintSchema = {
  type: "object",
  additionalProperties: false,
  required: ["hints"],
  properties: {
    hints: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["index", "kind"],
        properties: {
          index: { type: "integer" },
          kind: { type: "string", enum: labels },
        },
      },
    },
  },
} as const;
export type CaptureProvider = {
  id: string;
  classify: (
    redacted: readonly string[],
    schema: typeof hintSchema,
    signal: AbortSignal,
  ) => Promise<unknown>;
};
function exact(v: unknown, keys: string): v is Record<string, unknown> {
  return (
    !!v &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.keys(v).sort().join(",") === keys
  );
}
// Consent is scoped to the provider and to the exact redacted payload shown
// in the UI. Quantities, dates and account references stay with local code.
export async function suggestions(
  provider: CaptureProvider | undefined,
  redacted: readonly string[],
  approve: (service: string, fragments: readonly string[]) => Promise<boolean>,
  signal: AbortSignal,
): Promise<Hint[]> {
  if (!provider || !redacted.length || signal.aborted) return [];
  const parts = Object.freeze([...redacted]);
  if (
    parts.length > 32 ||
    parts.some(
      (s) =>
        !s.trim() ||
        s.length > 240 ||
        /[0-9@]|https?:|парол|сvv|cvv|ключ|секрет|pin|пин/i.test(s),
    )
  )
    throw Error("Проверьте обезличивание");
  if (!(await approve(provider.id, parts)) || signal.aborted) return [];
  const value = await provider.classify(parts, hintSchema, signal);
  if (signal.aborted) return [];
  const invalid = () => new Error("Не удалось проверить подсказки");
  if (
    !exact(value, "hints") ||
    !Array.isArray(value.hints) ||
    value.hints.length > parts.length
  )
    throw invalid();
  const seen = new Set<number>();
  return value.hints.map((item) => {
    if (!exact(item, "index,kind")) throw invalid();
    const { index, kind } = item;
    if (
      typeof index !== "number" ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= parts.length ||
      seen.has(index) ||
      !labels.some((x) => x === kind)
    )
      throw invalid();
    seen.add(index);
    return { index, kind: kind as Hint["kind"], review: true };
  });
}
