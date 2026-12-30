import { expect, test } from "bun:test";
import { adminRow } from "../src/views/admin";
import { emailSubject } from "../src/views/email";
import { receipt } from "../src/views/receipt";
import { refundNotice } from "../src/views/refund";
import type { Order } from "../src/types";

const usd: Order = { id: "A1", currency: "USD", lines: [{ name: "책", amount: 1234.5 }], shipping: 10, refunded: 4.5 };
const jpy: Order = { id: "A1", currency: "JPY", lines: [{ name: "책", amount: 1500 }], shipping: 500, refunded: 200 };

test("영수증", () => {
  expect(receipt(usd)).toBe("책: $1,234.50\n배송비: $10.00\n합계: $1,240.00");
});
test("이메일 제목", () => {
  expect(emailSubject(jpy)).toBe("[주문 A1] ¥1,800 결제 완료");
});
test("환불 안내", () => {
  expect(refundNotice(usd)).toBe("$4.50 환불되었습니다.");
  expect(refundNotice(jpy)).toBe("¥200 환불되었습니다.");
});
test("관리자 화면", () => {
  expect(adminRow(usd, ["id", "shipping", "total", "none"])).toBe("A1 | $10.00 | $1,240.00 | -");
  expect(adminRow(jpy, ["total"])).toBe("¥1,800");
});
