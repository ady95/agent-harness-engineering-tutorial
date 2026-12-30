import { formatMoney } from "../money";
import { orderTotal } from "../order";
import type { Order } from "../types";

export function emailSubject(order: Order): string {
  return `[주문 ${order.id}] ${formatMoney(orderTotal(order), order.currency)} 결제 완료`;
}
