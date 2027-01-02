import { reviewsOf, writeReview } from "../services/reviews.ts";
import type { Route } from "../shared/http.ts";

export const reviewRoutes: Route[] = [
  { method: "GET", path: "/products/:id/reviews", run: ({ params }) => reviewsOf(params.id!) },
  { method: "POST", path: "/products/:id/reviews", run: ({ params, body }) => writeReview({ productId: params.id!, memberId: body.memberId, stars: body.stars, text: body.text }) },
];
