import { expect, test } from "bun:test";
import { add, label } from "../src/cart.ts";

test("담으면 하나 는다", () => expect(add(0)).toBe(1));
test("개수를 보여 준다", () => expect(label(2)).toBe("장바구니 2개"));
