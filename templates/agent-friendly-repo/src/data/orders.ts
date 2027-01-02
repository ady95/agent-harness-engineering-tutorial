import { createTable } from "./table.ts";

export type Order = {
  id: string;
  memberId: string;
  receiver: { name: string; phone: string; address: string };
  lines: { productId: string; count: number; price: number }[];
  /** 배송비를 더한, 낼 금액 */
  total: number;
  shippingFee: number;
  /** waiting 결제 전, paid 결제함, shipping 배송 중, delivered 배송 완료, canceled 취소 */
  status: "waiting" | "paid" | "shipping" | "delivered" | "canceled";
  orderedAt: string;
  deliveredAt?: string;
};
export const orders = createTable<Order>();
