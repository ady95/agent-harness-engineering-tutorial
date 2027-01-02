import { createTable } from "./table.ts";

export type Product = { id: string; name: string; price: number; stock: number };
export const products = createTable<Product>();
