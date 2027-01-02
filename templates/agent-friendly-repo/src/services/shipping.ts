import { type Order, orders } from "../data/orders.ts";
import { clock } from "../shared/clock.ts";
import { AppError } from "../shared/errors.ts";
import { getOrder } from "./orders.ts";

export function shipOrder(id: string): Order {
  const order = getOrder(id);
  if (order.status !== "paid") throw new AppError("ORDER_NOT_SHIPPABLE");
  order.status = "shipping";
  orders.save(order);
  return order;
}

export function completeShipping(id: string): Order {
  const order = getOrder(id);
  if (order.status !== "shipping") throw new AppError("ORDER_NOT_SHIPPABLE");
  order.status = "delivered";
  order.deliveredAt = clock.now().toISOString();
  orders.save(order);
  return order;
}
