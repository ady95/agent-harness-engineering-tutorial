import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

const today = new Date().toLocaleDateString("sv-SE");

test("다 읽으면 날짜가 남고, 되돌리면 지워진다", async () => {
  const book = await app.add("가");
  expect(book.finishedAt).toBeNull();
  const change = async (body: object) => (await app.send("PATCH", `/api/books/${book.id}`, body)).json;
  expect(await change({ status: "reading" })).toMatchObject({ status: "reading", finishedAt: null });
  expect(await change({ status: "done" })).toMatchObject({ status: "done", finishedAt: today });
  expect(await change({ status: "done", finishedAt: "2024-02-29" })).toMatchObject({ finishedAt: "2024-02-29" });
  expect(await change({ status: "want" })).toMatchObject({ status: "want", finishedAt: null });
});

test.each([[{ status: "읽음" }], [{ status: "done", finishedAt: "2026-02-30" }], [{ status: "done", finishedAt: "2999-01-01" }], [{ status: "done", finishedAt: "2026/01/01" }], [{ status: "reading", finishedAt: "2026-01-01" }]])("잘못된 변경 %#", async (body) => {
  const book = await app.add(`잘못 ${JSON.stringify(body)}`);
  expect((await app.send("PATCH", `/api/books/${book.id}`, body)).status).toBe(400);
  expect((await app.send("GET", "/api/books")).json.books.find(({ id }: any) => id === book.id)).toMatchObject({ status: "want", finishedAt: null });
});

test("지우기와 없는 책", async () => {
  const book = await app.add("지울 책");
  expect((await app.send("DELETE", `/api/books/${book.id}`)).status).toBe(204);
  expect((await app.send("DELETE", `/api/books/${book.id}`)).status).toBe(404);
  expect((await app.send("PATCH", `/api/books/${book.id}`, { status: "done" })).status).toBe(404);
  expect((await app.send("PATCH", "/api/books/abc", { status: "done" })).status).toBe(404);
});
