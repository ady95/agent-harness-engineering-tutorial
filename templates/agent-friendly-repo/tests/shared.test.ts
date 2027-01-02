import { expect, test } from "bun:test";
import { addDays, dateOf, endOfDay } from "../src/shared/clock.ts";
import { maskAddress, maskPhone } from "../src/shared/mask.ts";
import { rateOf } from "../src/shared/money.ts";

test("원 아래를 버린다", () => {
  expect(rateOf(9_999, 1_250)).toBe(1_249);
  expect(rateOf(100, 2_900)).toBe(29);
});

test("날짜는 한국 시간으로 센다", () => {
  expect(dateOf(new Date("2027-01-31T15:00:00Z"))).toBe("2027-02-01");
  expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
  expect(endOfDay("2027-01-31").toISOString()).toBe("2027-01-31T15:00:00.000Z");
});

test("전화번호와 주소를 가린다", () => {
  expect(maskPhone("01012345678")).toBe("010-****-5678");
  expect(maskAddress("서울시 중구 세종대로 110 3층")).toBe("서울시 중구 세종대로");
});
