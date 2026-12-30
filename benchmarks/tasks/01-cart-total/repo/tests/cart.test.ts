import { expect, test } from "bun:test";
import { total } from "../src/cart";

test("수량을 곱한다", () => {
  expect(total([{ name: "연필", price: 100, quantity: 3 }])).toBe(300);
});

test("빈 장바구니는 0원이다", () => {
  expect(total([])).toBe(0);
});
