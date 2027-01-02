import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

const HEAD = "title,author,status,finishedAt,rating,memo";
const load = (text: string) => app.send("POST", "/api/import", text);

test("내보낸 것을 빈 곳에 가져오면 같아진다", async () => {
  await app.add('따옴표 "안"', "가, 나", { status: "done", finishedAt: "2026-01-02", rating: 4.5, memo: "첫 줄\n둘째 줄" });
  await app.add("평범", "다");
  const { headers, text } = await app.send("GET", "/api/export");
  expect(headers.get("content-type")).toContain("text/csv");
  expect(headers.get("content-disposition")).toContain("attachment");
  const body = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  expect(body.trimEnd()).toBe(`${HEAD}\n"따옴표 ""안""","가, 나",done,2026-01-02,4.5,"첫 줄\n둘째 줄"\n평범,다,want,,,`);

  expect((await load(text)).json).toEqual({ added: 0, skipped: 2 });
  const other = await startApp();
  try {
    expect((await other.send("POST", "/api/import", text)).json).toEqual({ added: 2, skipped: 0 });
    expect((await other.send("GET", "/api/export")).text).toBe(text);
  } finally { await other.close(); }
});

test("한 줄이라도 잘못되면 더하지 않는다", async () => {
  const before = await app.titles();
  const { status, json } = await load(`${HEAD}\n새 책,가,want,,,"두\n줄"\n또,가,want,,5,\n`);
  expect(status).toBe(400);
  expect(json.error).toContain("3");
  expect((await load("제목,지은이\n가,나")).status).toBe(400);
  expect((await load(`${HEAD}\n"닫지 않음,가,want,,,`)).status).toBe(400);
  expect(await app.titles()).toEqual(before);
});

test("파일 안에서 겹친 책도 한 번만", async () => {
  expect((await load(`${HEAD}\r\n겹침,가,want,,,\r\n겹침,가,reading,,,\r\n`)).json).toEqual({ added: 1, skipped: 1 });
});
