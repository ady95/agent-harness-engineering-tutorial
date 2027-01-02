import { afterAll, beforeAll, expect, test } from "bun:test";
import { startApp, type App } from "./app.ts";

let app: App;
beforeAll(async () => { app = await startApp(); });
afterAll(() => app?.close());

const page = async (query = "") => (await app.send("GET", `/${query}`)).text;
/** data-id가 있는 요소마다 글만 뽑는다. */
const items = async (html: string) => {
  const found: string[] = [];
  await new HTMLRewriter().on("[data-id]", { element() { found.push(""); } }).on("[data-id] *, [data-id]", { text(chunk) { if (found.length > 0) found[found.length - 1] += chunk.text; } }).transform(new Response(html)).text();
  return found;
};
const textOf = async (html: string, selector: string) => {
  let text = "";
  await new HTMLRewriter().on(selector, { text(chunk) { text += chunk.text; } }).transform(new Response(html)).text();
  return text.trim();
};
const today = new Date().toLocaleDateString("sv-SE");

test("폼으로 책을 더한다", async () => {
  const { status, headers } = await app.send("POST", "/books", new URLSearchParams({ title: "폼으로", author: "가" }));
  expect(status).toBe(303);
  expect(headers.get("location")).toBe("/");
  const [item] = await items(await page());
  expect(item).toContain("폼으로");
  expect(item).toContain("읽고 싶음");
});

test("잘못 적으면 까닭과 적은 값을 보인다", async () => {
  const { status, text } = await app.send("POST", "/books", new URLSearchParams({ title: "", author: "남아야 할 이름" }));
  expect(status).toBe(400);
  expect((await textOf(text, '[role="alert"]')).length).toBeGreaterThan(0);
  expect(text).toContain('value="남아야 할 이름"');
});

test("찾기와 통계", async () => {
  await app.add("읽은 책", "나", { status: "done", finishedAt: today, rating: 4.5 });
  const html = await page(`?q=${encodeURIComponent("읽은")}&status=done&sort=title`);
  const found = await items(html);
  expect(found).toHaveLength(1);
  expect(found[0]).toContain("다 읽음");
  expect(found[0]).toContain("4.5");
  expect(html).toContain('value="읽은"');
  expect(await textOf(html, "#total")).toBe("1");
});

test("적은 글을 이스케이프한다", async () => {
  await app.add("<img src=x onerror=alert(1)>", '"><script>alert(1)</script>');
  const html = await page(`?q=${encodeURIComponent('"><script>')}`);
  expect(html).not.toContain("<img src=x");
  expect(html).not.toContain("<script>alert(1)");
});
