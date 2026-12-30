import type { Order } from "./types";

export function orderTotal(order: Order): number {
  return order.lines.reduce((sum, line) => sum + line.amount, 0) + order.shipping - order.refunded;
}
