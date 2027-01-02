import { completeShipping, shipOrder } from "../services/shipping.ts";
import type { Route } from "../shared/http.ts";

export const shippingRoutes: Route[] = [
  { method: "POST", path: "/orders/:id/ship", run: ({ params }) => ({ id: params.id, status: shipOrder(params.id!).status }) },
  { method: "POST", path: "/orders/:id/deliver", run: ({ params }) => ({ id: params.id, status: completeShipping(params.id!).status }) },
];
