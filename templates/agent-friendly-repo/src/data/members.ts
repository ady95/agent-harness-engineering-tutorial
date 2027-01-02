import { createTable } from "./table.ts";

export type Member = { id: string; name: string; phone: string; points: number };
export const members = createTable<Member>();
