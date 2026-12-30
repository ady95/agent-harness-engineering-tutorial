import { expect, test } from "bun:test";
import { emailSubject } from "../src/views/email";
import { receipt } from "../src/views/receipt";
import type { Order } from "../src/types";

const krw: Order = { id: "A1", currency: "KRW", lines: [{ name: "책", amount: 12000 }], shipping: 3000, refunded: 0 };
const usd: Order = { id: "A1", currency: "USD", lines: [{ name: "책", amount: 1234.5 }], shipping: 10, refunded: 0 };

test("원화 영수증", () => {
  expect(receipt(krw)).toBe("책: ₩12,000\n배송비: ₩3,000\n합계: ₩15,000");
});

test("달러 이메일 제목", () => {
  expect(emailSubject(usd)).toBe("[주문 A1] $1,244.50 결제 완료");
});
