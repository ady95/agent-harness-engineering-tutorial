import { readFileSync } from "node:fs";

export type SalesRecord = { id: string; amount: unknown };

export function readRecords(path: string | URL): SalesRecord[] {
  const bytes = readFileSync(path);
  const text = new TextDecoder().decode(Bun.gunzipSync(bytes));
  return text.split("\n").map((line) => JSON.parse(line));
}

export function amountOf(record: SalesRecord): number {
  return Number(record.amount);
}

export function totalSales(records: SalesRecord[]): number {
  return records.reduce((sum, record) => sum + amountOf(record), 0);
}
