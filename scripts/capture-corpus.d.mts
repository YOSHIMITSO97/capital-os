export function documents(): {
  name: string;
  date: string;
  title: string;
  kind: "account" | "expense" | "income";
  cents: number;
  bytes: Uint8Array;
}[];
export function archive(): Uint8Array;
