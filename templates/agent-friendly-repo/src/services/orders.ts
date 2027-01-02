import { type Order, orders } from "../data/orders.ts";
import { AppError } from "../shared/errors.ts";
import { record } from "./ledger.ts";

export function getOrder(id: string): Order {
  const order = orders.find(id);
  if (!order) throw new AppError("ORDER_NOT_FOUND");
  return order;
}

export function payOrder(id: string): Order {
  const order = getOrder(id);
  if (order.status !== "waiting") throw new AppError("BAD_REQUEST");
  order.status = "paid";
  orders.save(order);
  record(order.id, "payment", order.total);
  return order;
}

/** 결제 전의 주문만 취소한다. 결제한 뒤에는 환불이다. */
export function cancelOrder(id: string): Order {
  const order = getOrder(id);
  if (order.status !== "waiting") throw new AppError("ORDER_NOT_CANCELABLE");
  order.status = "canceled";
  orders.save(order);
  return order;
}
