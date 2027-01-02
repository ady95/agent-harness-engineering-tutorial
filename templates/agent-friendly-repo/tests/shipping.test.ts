import { afterEach, beforeEach, expect, test } from "bun:test";
import { orders } from "../src/data/orders.ts";
import { clock } from "../src/shared/clock.ts";
import { call, order, reset } from "./setup.ts";

const { now } = clock;
beforeEach(reset);
afterEach(() => { clock.now = now; });

test("배송을 마친 시각을 남긴다", async () => {
  orders.save(order({ status: "shipping" }));
  clock.now = () => new Date("2027-01-05T01:00:00Z");
  await call("POST", "/orders/o1/deliver");
  expect(orders.find("o1")?.deliveredAt).toBe("2027-01-05T01:00:00.000Z");
});

test("결제하지 않은 주문은 보낼 수 없다", async () => {
  expect((await call("POST", "/orders/o1/ship")).status).toBe(409);
});
