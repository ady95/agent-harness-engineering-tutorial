import { expect, test } from "bun:test";
import { reportHeader } from "../src/report";

test("바꾼 설정을 반영한다", () => {
  expect(reportHeader({ page: { margin: 5 } })).toBe("월간 보고서 (A4, 여백 5mm) 열: 날짜, 금액");
});

test("앞 보고서의 설정이 남지 않는다", () => {
  reportHeader({ page: { margin: 5 } });
  expect(reportHeader()).toBe("월간 보고서 (A4, 여백 20mm) 열: 날짜, 금액");
});
