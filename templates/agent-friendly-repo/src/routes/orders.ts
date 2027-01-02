import type { Order } from "../data/orders.ts";
import { cancelOrder, getOrder, payOrder } from "../services/orders.ts";
import type { Route } from "../shared/http.ts";
import { maskAddress, maskPhone } from "../shared/mask.ts";

/** 밖으로 내보낼 주문 */
export const showOrder = (order: Order) => ({
  ...order,
  receiver: { name: order.receiver.name, phone: maskPhone(order.receiver.phone), address: maskAddress(order.receiver.address) },
});

export const orderRoutes: Route[] = [
  { method: "GET", path: "/orders/:id", run: ({ params }) => showOrder(getOrder(params.id!)) },
  { method: "POST", path: "/orders/:id/pay", run: ({ params }) => showOrder(payOrder(params.id!)) },
  { method: "POST", path: "/orders/:id/cancel", run: ({ params }) => showOrder(cancelOrder(params.id!)) },
];
