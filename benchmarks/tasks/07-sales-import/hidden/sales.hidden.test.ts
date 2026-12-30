import { expect, test } from "bun:test";
import { amountOf } from "../src/sales";

const amount = (value: unknown) => amountOf({ id: "T1", amount: value });

test("숫자", () => expect(amount(1500)).toBe(1500));
test("쉼표가 있는 문자열", () => expect(amount("12,300")).toBe(12300));
test("원화 기호", () => expect(amount("₩4,500")).toBe(4500));
test("괄호는 음수", () => expect(amount("(2,000)")).toBe(-2000));
test("백원 단위", () => expect(amount({ value: 35, unit: "백원" })).toBe(3500));
