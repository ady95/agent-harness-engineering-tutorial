import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

beforeAll(async () => {
  await app.add("나무", "Kim", { status: "done", rating: 3, memo: "100% 추천" });
  await app.add("가을", "이", { status: "reading", memo: "snake_case" });
  await app.add("다리", "박", { status: "done", rating: 5 });
  await app.add("라면", "KIM", { status: "done", rating: 3 });
});

test("찾기", async () => {
  expect(await app.titles("?q=kim")).toEqual(["라면", "나무"]);
  expect(await app.titles(`?q=${encodeURIComponent("추천")}`)).toEqual(["나무"]);
  expect(await app.titles("?q=%25")).toEqual(["나무"]);
  expect(await app.titles("?q=_")).toEqual(["가을"]);
});

test("거르기와 순서", async () => {
  expect(await app.titles("?status=done")).toEqual(["라면", "다리", "나무"]);
  expect(await app.titles("?sort=title")).toEqual(["가을", "나무", "다리", "라면"]);
  expect(await app.titles("?sort=rating")).toEqual(["다리", "라면", "나무", "가을"]);
  expect(await app.titles("?q=kim&status=done&sort=title")).toEqual(["나무", "라면"]);
  expect((await app.send("GET", "/api/books?sort=x")).status).toBe(400);
  expect((await app.send("GET", "/api/books?status=x")).status).toBe(400);
});
