import { listProducts } from "../services/products.ts";
import type { Route } from "../shared/http.ts";
import { page } from "../shared/page.ts";

export const productRoutes: Route[] = [
  { method: "GET", path: "/products", run: ({ query }) => page(listProducts(), query) },
];
