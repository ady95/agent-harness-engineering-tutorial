import { beforeEach, expect, test } from "bun:test";
import { call, reset } from "./setup.ts";

beforeEach(reset);

test("회원의 전화번호를 가려서 보여 준다", async () => {
  expect((await call("GET", "/members/m1")).body).toEqual({ id: "m1", name: "김민서", phone: "010-****-5678", points: 0 });
});

test("없는 회원은 404", async () => {
  expect((await call("GET", "/members/none")).body.error.code).toBe("MEMBER_NOT_FOUND");
});
