import { expect, test } from "bun:test";
import { shippingFee } from "../src/fee";

test("일반 지역은 3,000원이다", () => {
  expect(shippingFee("R001")).toBe(3000);
});

test("섬 지역은 6,000원이다", () => {
  expect(shippingFee("R038")).toBe(6000);
});
