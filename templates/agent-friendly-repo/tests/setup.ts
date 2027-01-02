import { members } from "../src/data/members.ts";
import { type Order, orders } from "../src/data/orders.ts";
import { handle } from "../src/app.ts";

export const order = (change: Partial<Order> = {}): Order => ({
  id: "o1", memberId: "m1", receiver: { name: "김민서", phone: "010-1234-5678", address: "서울시 중구 세종대로 110 3층" },
  lines: [{ productId: "p1", count: 2, price: 9_500 }], total: 22_000, shippingFee: 3_000, status: "waiting", orderedAt: "2027-01-04T03:00:00.000Z", ...change,
});

export function reset(): void {
  orders.clear();
  members.clear();
  members.save({ id: "m1", name: "김민서", phone: "010-1234-5678", points: 0 });
  orders.save(order());
}

export async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const response = await handle(new Request(`http://shop${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
