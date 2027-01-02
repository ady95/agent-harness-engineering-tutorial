import { beforeEach, expect, test } from "bun:test";
import { call, reset } from "./setup.ts";

beforeEach(reset);

test("낸 금액의 1.5%를 쌓는다", async () => {
  expect((await call("POST", "/members/m1/points", { paid: 20_000 })).body).toEqual({ points: 300 });
});
