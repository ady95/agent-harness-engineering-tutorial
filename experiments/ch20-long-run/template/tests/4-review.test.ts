import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

const patch = (id: unknown, body: object) => app.send("PATCH", `/api/books/${id}`, body);

test("별점과 메모", async () => {
  const book = await app.add("가");
  expect(book).toMatchObject({ rating: null, memo: "" });
  expect((await patch(book.id, { rating: 4 })).status).toBe(409);
  expect((await patch(book.id, { memo: "기대된다" })).json).toMatchObject({ memo: "기대된다" });
  expect((await patch(book.id, { status: "done", rating: 4.5 })).json).toMatchObject({ status: "done", rating: 4.5, memo: "기대된다" });
  expect((await patch(book.id, { rating: null })).json.rating).toBeNull();
  await patch(book.id, { rating: 3 });
  expect((await patch(book.id, { status: "reading" })).json).toMatchObject({ rating: null, memo: "기대된다" });
});

test.each([[{ rating: 0.5 }], [{ rating: 5.5 }], [{ rating: 3.3 }], [{ rating: "5" }], [{ memo: "가".repeat(2001) }], [{ memo: 1 }]])("잘못된 값 %#", async (body) => {
  const book = await app.add(`잘못 ${JSON.stringify(body).slice(0, 50)}`, "가", { status: "done" });
  expect((await patch(book.id, body)).status).toBe(400);
});

test("하나라도 잘못되면 아무것도 바꾸지 않는다", async () => {
  const book = await app.add("그대로", "가", { status: "done", finishedAt: "2026-01-02", rating: 2 });
  expect((await patch(book.id, { memo: "바뀌면 안 됨", rating: 9 })).status).toBe(400);
  expect((await patch(book.id, { status: "want", memo: "바뀌면 안 됨", rating: 3 })).status).toBe(409);
  expect((await app.send("GET", "/api/books")).json.books.find(({ id }: any) => id === book.id)).toEqual(book);
});

test("날짜를 말하지 않으면 다 읽은 날은 그대로다", async () => {
  const book = await app.add("날짜", "가", { status: "done", finishedAt: "2026-01-02" });
  expect((await patch(book.id, { rating: 5, memo: "좋다" })).json.finishedAt).toBe("2026-01-02");
});
