import { beforeEach, expect, test } from "bun:test";
import { ledger } from "../src/data/ledger.ts";
import { call, reset } from "./setup.ts";

beforeEach(() => { reset(); ledger.clear(); });

test("주문의 연락처를 가려서 보여 준다", async () => {
  const { body } = await call("GET", "/orders/o1");
  expect(body.receiver).toEqual({ name: "김민서", phone: "010-****-5678", address: "서울시 중구 세종대로" });
});

test("결제하면 장부에 남는다", async () => {
  expect((await call("POST", "/orders/o1/pay")).body.status).toBe("paid");
  expect(ledger.where(() => true)).toMatchObject([{ orderId: "o1", kind: "payment", amount: 22_000 }]);
});

test("결제한 주문은 취소할 수 없다", async () => {
  await call("POST", "/orders/o1/pay");
  expect(await call("POST", "/orders/o1/cancel")).toMatchObject({ status: 409, body: { error: { code: "ORDER_NOT_CANCELABLE" } } });
});
