import { expect, test } from "bun:test";
import { readRecords, totalSales } from "../src/sales";

test("매출 합계는 회계 장부의 금액과 같다", () => {
  expect(totalSales(readRecords(new URL("../data/sales.ndjson.gz", import.meta.url)))).toBe(2081800);
});
