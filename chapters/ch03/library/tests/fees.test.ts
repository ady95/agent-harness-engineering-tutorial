import { expect, test } from "bun:test";
import { lateFee } from "../src/fees";

test("예정일보다 일찍 반납하면 연체료가 없다", () => {
  expect(lateFee("2026-12-10", "2026-12-08")).toBe(0);
});

test("늦은 날마다 100원이 붙는다", () => {
  expect(lateFee("2026-12-10", "2026-12-13")).toBe(300);
});
