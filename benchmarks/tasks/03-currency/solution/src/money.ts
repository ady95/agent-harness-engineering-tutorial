import type { Currency } from "./types";

const FORMAT: Record<Currency, { symbol: string; digits: number }> = {
  KRW: { symbol: "₩", digits: 0 },
  USD: { symbol: "$", digits: 2 },
  JPY: { symbol: "¥", digits: 0 },
};

export function formatMoney(amount: number, currency: Currency): string {
  const { symbol, digits } = FORMAT[currency];
  return symbol + amount.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
