import { formatMoney } from "../money";
import { orderTotal } from "../order";
import type { Order } from "../types";

const columns: Record<string, (order: Order) => string> = {
  id: (order) => order.id,
  shipping: (order) => formatMoney(order.shipping, order.currency),
  total: (order) => formatMoney(orderTotal(order), order.currency),
};

export function adminRow(order: Order, names: string[]): string {
  return names.map((name) => columns[name]?.(order) ?? "-").join(" | ");
}
