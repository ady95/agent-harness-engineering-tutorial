import { formatMoney } from "../money";
import { orderTotal } from "../order";
import type { Order } from "../types";

export function receipt(order: Order): string {
  const lines = order.lines.map((line) => `${line.name}: ${formatMoney(line.amount)}`);
  return [...lines, `배송비: ${formatMoney(order.shipping)}`, `합계: ${formatMoney(orderTotal(order))}`].join("\n");
}
