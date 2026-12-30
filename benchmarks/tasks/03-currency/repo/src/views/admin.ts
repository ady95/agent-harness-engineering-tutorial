import { formatMoney } from "../money";
import { orderTotal } from "../order";
import type { Order } from "../types";

// 금액 열은 값을 꺼내는 함수와 표시하는 함수를 이어 붙여 만든다.
const show = (pick: (order: Order) => number, format: (value: number) => string) => (order: Order) => format(pick(order));

const columns: Record<string, (order: Order) => string> = {
  id: (order) => order.id,
  shipping: show((order) => order.shipping, formatMoney),
  total: show(orderTotal, formatMoney),
};

export function adminRow(order: Order, names: string[]): string {
  return names.map((name) => columns[name]?.(order) ?? "-").join(" | ");
}
