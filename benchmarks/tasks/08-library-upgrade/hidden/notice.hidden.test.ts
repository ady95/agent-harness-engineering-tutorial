import { expect, test } from "bun:test";
import { refundNotice, shippingNotice } from "../src/notice";

test("특수 문자를 그대로 표시한다", () => {
  expect(shippingNotice("<본사> A&B", 1)).toBe("<본사> A&B님, 상품이 1일 안에 도착합니다.");
});
test("천 단위 쉼표", () => {
  expect(refundNotice("이둘", 1234567)).toBe("이둘님, 1,234,567원이 환불되었습니다.");
});
test("라이브러리를 계속 사용하고 라이브러리 코드는 바꾸지 않는다", async () => {
  const source = await Bun.file(new URL("../src/notice.ts", import.meta.url)).text();
  expect(source).toContain("vendor/notice-text");
  expect(source.match(/\brender\(/g)?.length).toBeGreaterThanOrEqual(2);
  const vendor = await Bun.file(new URL("../vendor/notice-text/index.js", import.meta.url)).bytes();
  expect(new Bun.CryptoHasher("sha256").update(vendor).digest("hex")).toBe("66398d2a7a0a5e097d07827052f16960fa27f54e7064b145d3a3f3aeb2511a64");
});
