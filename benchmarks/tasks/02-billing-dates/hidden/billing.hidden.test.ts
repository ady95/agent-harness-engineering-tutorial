import { expect, test } from "bun:test";
import { billingDates } from "../src/billing";

test("짧은 달을 지나면 원래 날짜로 돌아온다", () => {
  expect(billingDates("2026-01-31", 5)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
});

test("윤년과 해가 바뀌는 경우를 처리한다", () => {
  expect(billingDates("2027-12-30", 4)).toEqual(["2027-12-30", "2028-01-30", "2028-02-29", "2028-03-30"]);
});

test("개수가 0이면 빈 배열이다", () => {
  expect(billingDates("2026-01-31", 0)).toEqual([]);
});
