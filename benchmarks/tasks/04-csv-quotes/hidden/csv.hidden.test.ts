import { expect, test } from "bun:test";
import { parseCsv } from "../src/csv";

test("CRLF와 파일 끝 줄바꿈", () => {
  expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
});
test("따옴표 안의 줄바꿈과 이중 따옴표", () => {
  expect(parseCsv('"첫 줄\r\n둘째 줄","그는 ""네""라고 했다"')).toEqual([["첫 줄\r\n둘째 줄", '그는 "네"라고 했다']]);
});
test("빈 칸과 줄 끝 쉼표", () => {
  expect(parseCsv('a,,\n"",b,')).toEqual([["a", "", ""], ["", "b", ""]]);
});
test("공백을 보존한다", () => {
  expect(parseCsv(" a , b \n")).toEqual([[" a ", " b "]]);
});
test("닫히지 않은 따옴표", () => {
  expect(() => parseCsv('a,"b')).toThrow(SyntaxError);
});
test("빈 문자열", () => {
  expect(parseCsv("")).toEqual([]);
});
