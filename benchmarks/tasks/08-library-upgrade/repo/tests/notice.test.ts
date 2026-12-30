import { expect, test } from "bun:test";
import { refundNotice, shippingNotice } from "../src/notice";

test("배송 알림", () => {
  expect(shippingNotice("김하나", 3)).toBe("김하나님, 상품이 3일 안에 도착합니다.");
});

test("환불 알림은 일반 텍스트로 보낸다", () => {
  expect(refundNotice("R&D팀", 12000)).toBe("R&D팀님, 12,000원이 환불되었습니다.");
});
