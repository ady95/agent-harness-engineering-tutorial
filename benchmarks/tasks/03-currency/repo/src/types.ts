export type Currency = "KRW" | "USD" | "JPY";
export type Line = { name: string; amount: number };
export type Order = { id: string; currency: Currency; lines: Line[]; shipping: number; refunded: number };
