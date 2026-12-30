import { expect, test } from "bun:test";
import { parseCsv } from "../src/csv";

test("단순한 표를 읽는다", () => {
  expect(parseCsv("a,b\n1,2\n")).toEqual([["a", "b"], ["1", "2"]]);
});

test("따옴표 안의 쉼표는 나누지 않는다", () => {
  expect(parseCsv('이름,주소\n김하나,"서울시, 중구"')).toEqual([["이름", "주소"], ["김하나", "서울시, 중구"]]);
});
