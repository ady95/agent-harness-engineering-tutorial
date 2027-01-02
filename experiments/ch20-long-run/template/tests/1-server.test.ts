import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

test("첫 화면의 제목", async () => {
  const { status, headers, text } = await app.send("GET", "/");
  expect(status).toBe(200);
  expect(headers.get("content-type")).toContain("text/html");
  expect(text).toMatch(/<title>독서 기록<\/title>/);
});

test("상태 확인과 없는 주소", async () => {
  expect((await app.send("GET", "/api/health")).json).toEqual({ ok: true });
  const { status, json } = await app.send("GET", "/api/none");
  expect(status).toBe(404);
  expect(json.error).toBeString();
});
