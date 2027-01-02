import { type Review, reviews } from "../data/reviews.ts";

export function writeReview(input: Omit<Review, "id" | "at">): Review {
  if (input.stars < 1 || input.stars > 5) throw new Error("별점은 1점에서 5점까지입니다.");
  const review = { ...input, id: crypto.randomUUID(), at: Date.now() };
  reviews.save(review);
  return review;
}

export const reviewsOf = (productId: string): Review[] => reviews.where((review) => review.productId === productId).sort((a, b) => b.at - a.at);
