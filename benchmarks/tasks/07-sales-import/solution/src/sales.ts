import { readFileSync } from "node:fs";

export type SalesRecord = { id: string; amount: unknown };

export function readRecords(path: string | URL): SalesRecord[] {
  const bytes = readFileSync(path);
  const text = new TextDecoder().decode(Bun.gunzipSync(bytes));
  return text.split("\n").map((line) => JSON.parse(line));
}

export function amountOf(record: SalesRecord): number {
  const { amount } = record;
  if (typeof amount === "number") return amount;
  if (typeof amount === "string") {
    const value = Number(amount.replace(/[₩,()]/g, ""));
    return amount.startsWith("(") ? -value : value;
  }
  const { value, unit } = amount as { value: number; unit: string };
  if (unit !== "백원") throw new Error(`알 수 없는 단위입니다: ${unit}`);
  return value * 100;
}

export function totalSales(records: SalesRecord[]): number {
  return records.reduce((sum, record) => sum + amountOf(record), 0);
}
