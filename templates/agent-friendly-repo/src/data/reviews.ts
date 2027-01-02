import { createTable } from "./table.ts";

export type Review = { id: string; productId: string; memberId: string; stars: number; text: string; at: number };
export const reviews = createTable<Review>();
