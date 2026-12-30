import { expect, test } from "bun:test";
import { billingDates } from "../src/billing";

test("평범한 날짜는 매달 같은 날이다", () => {
  expect(billingDates("2026-04-15", 3)).toEqual(["2026-04-15", "2026-05-15", "2026-06-15"]);
});

test("2월에 31일이 없으면 마지막 날에 결제한다", () => {
  expect(billingDates("2026-01-31", 2)).toEqual(["2026-01-31", "2026-02-28"]);
});
