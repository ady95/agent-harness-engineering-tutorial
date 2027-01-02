import { beforeEach, expect, test } from "bun:test";
import { products } from "../src/data/products.ts";
import { takeStock } from "../src/services/products.ts";
import { call } from "./setup.ts";

beforeEach(() => {
  products.clear();
  for (const id of ["p1", "p2", "p3"]) products.save({ id, name: id, price: 1_000, stock: 2 });
});

test("상품 목록을 나누어 준다", async () => {
  const first = (await call("GET", "/products?limit=2")).body;
  expect(first).toMatchObject({ items: [{ id: "p1" }, { id: "p2" }], next: "p2" });
  expect((await call("GET", "/products?limit=2&after=p2")).body).toMatchObject({ items: [{ id: "p3" }] });
});

test("재고보다 많이 꺼낼 수 없다", () => {
  expect(() => takeStock("p1", 3)).toThrow("재고가 부족합니다.");
});
