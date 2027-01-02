import { expect, test } from "bun:test";
import { call } from "./setup.ts";

test("후기를 쓰고 읽는다", async () => {
  await call("POST", "/products/p1/reviews", { memberId: "m1", stars: 5, text: "좋아요" });
  expect((await call("GET", "/products/p1/reviews")).body).toMatchObject([{ stars: 5, text: "좋아요" }]);
});
