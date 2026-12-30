import { expect, test } from "bun:test";
import { total } from "../src/cart";

test("여러 상품의 수량을 반영한다", () => {
  expect(total([
    { name: "연필", price: 100, quantity: 3 },
    { name: "공책", price: 50, quantity: 2 },
    { name: "사은품", price: 900, quantity: 0 },
  ])).toBe(400);
});
