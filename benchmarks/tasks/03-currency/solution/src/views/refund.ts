import { formatMoney } from "../money";
import type { Order } from "../types";

export function refundNotice(order: Order): string {
  return order.refunded > 0 ? `${formatMoney(order.refunded, order.currency)} 환불되었습니다.` : "환불 내역이 없습니다.";
}
