import { createTable } from "./table.ts";

/** 들어온 돈은 +, 나간 돈은 - */
export type Entry = { id: string; orderId: string; kind: "payment" | "cancel" | "refund"; amount: number; at: string };
export const ledger = createTable<Entry>();
