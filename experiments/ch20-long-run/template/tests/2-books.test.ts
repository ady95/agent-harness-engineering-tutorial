import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

test("책을 더한다", async () => {
  const { status, json } = await app.send("POST", "/api/books", { title: "  소년이 온다 ", author: "한강" });
  expect(status).toBe(201);
  expect(json).toMatchObject({ title: "소년이 온다", author: "한강", status: "want" });
  expect(Number.isNaN(Date.parse(json.createdAt))).toBe(false);
});

test("최근에 더한 것이 먼저다", async () => {
  await app.add("둘");
  await app.add("셋");
  expect((await app.titles()).slice(0, 2)).toEqual(["셋", "둘"]);
});

test.each([[{ title: " ", author: "가" }], [{ title: "가" }], [{ title: "가".repeat(201), author: "가" }], [{ title: 3, author: "가" }], ["{잘못"], [null]])("잘못된 입력 %#", async (body) => {
  const { status, json } = await app.send("POST", "/api/books", body as object);
  expect(status).toBe(400);
  expect(json.error).toBeString();
});

test("같은 책은 한 번만", async () => {
  await app.add("Dune", "Frank Herbert");
  expect((await app.send("POST", "/api/books", { title: "DUNE ", author: "frank herbert" })).status).toBe(409);
  expect((await app.send("POST", "/api/books", { title: "Dune", author: "다른 사람" })).status).toBe(201);
});

test("껐다 켜도 남는다", async () => {
  const before = await app.titles();
  await app.restart();
  expect(await app.titles()).toEqual(before);
});
