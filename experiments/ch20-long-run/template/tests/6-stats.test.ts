import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

const stats = async (query: string) => app.send("GET", `/api/stats${query}`);

test("그해에 다 읽은 책만 센다", async () => {
  await app.add("가", "가", { status: "done", finishedAt: "2025-01-31", rating: 4 });
  await app.add("나", "가", { status: "done", finishedAt: "2025-12-01", rating: 4.5 });
  await app.add("다", "가", { status: "done", finishedAt: "2025-12-31" });
  await app.add("라", "가", { status: "done", finishedAt: "2024-12-31", rating: 1 });
  await app.add("마");
  expect((await stats("?year=2025")).json).toEqual({ year: 2025, total: 3, months: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2], average: 4.3 });
  expect((await stats("?year=2020")).json).toMatchObject({ total: 0, average: null });
});

test("올해가 기본이다", async () => {
  expect((await stats("")).json.year).toBe(new Date().getFullYear());
  expect((await stats("?year=25")).status).toBe(400);
  expect((await stats("?year=abcd")).status).toBe(400);
});
