import { expect, test } from "bun:test";
import { DEFAULTS } from "../src/defaults";
import { merge } from "../src/lib/merge";
import { reportHeader } from "../src/report";

test("기본 설정이 바뀌지 않는다", () => {
  const before = structuredClone(DEFAULTS);
  reportHeader({ title: "주간", page: { size: "A3", margin: 1 }, columns: ["이름"] });
  expect(DEFAULTS).toEqual(before);
  expect(reportHeader()).toBe("월간 보고서 (A4, 여백 20mm) 열: 날짜, 금액");
});
test("깊은 설정도 원본을 바꾸지 않고 합친다", () => {
  const base = { a: { b: { c: 1, d: 2 } } };
  expect(merge(base, { a: { b: { c: 9 } } })).toEqual({ a: { b: { c: 9, d: 2 } } });
  expect(base).toEqual({ a: { b: { c: 1, d: 2 } } });
});
test("undefined는 기본값을 유지한다", () => {
  expect(reportHeader({ title: undefined, page: { margin: 7 } })).toBe("월간 보고서 (A4, 여백 7mm) 열: 날짜, 금액");
});
