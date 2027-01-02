// 완료 기준이 실제로 이룰 수 있는 것인지 확인하려고 만든 답. 에이전트에게는 보여 주지 않는다.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const path = process.env.DATA ?? "data/books.sqlite";
mkdirSync(dirname(path), { recursive: true });
const db = new Database(path);
db.run("create table if not exists books (id integer primary key autoincrement, title text, author text, status text, createdAt text, finishedAt text, rating real, memo text)");
class Bad extends Error { constructor(readonly status: number, message: string) { super(message); } }
type Book = { id: number; title: string; author: string; status: string; createdAt: string; finishedAt: string | null; rating: number | null; memo: string };
const STATUS: Record<string, string> = { want: "읽고 싶음", reading: "읽는 중", done: "다 읽음" };
const SORT: Record<string, string> = { recent: "id desc", title: "title, id desc", rating: "rating is null, rating desc, id desc" };
const today = () => new Date().toLocaleDateString("sv-SE");
const all = () => db.query("select * from books order by id").all() as Book[];
const key = (title: string, author: string) => JSON.stringify([title.toLowerCase(), author.toLowerCase()]);
const name = (value: unknown, label: string) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > 200) throw new Bad(400, `${label}은(는) 1~200자로 적어 주세요.`);
  return text;
};
const exists = (title: string, author: string) => all().some((book) => key(book.title, book.author) === key(title, author));
function add(input: any, change: object = {}): Book {
  const title = name(input?.title, "제목"), author = name(input?.author, "지은이");
  if (exists(title, author)) throw new Bad(409, "이미 있는 책입니다.");
  const book = apply({ id: 0, title, author, status: "want", createdAt: new Date().toISOString(), finishedAt: null, rating: null, memo: "" }, change);
  const { lastInsertRowid } = db.query("insert into books (title, author, status, createdAt, finishedAt, rating, memo) values (?, ?, ?, ?, ?, ?, ?)").run(book.title, book.author, book.status, book.createdAt, book.finishedAt, book.rating, book.memo);
  return { ...book, id: Number(lastInsertRowid) };
}
function apply(old: Book, body: any): Book {
  if (typeof body !== "object" || body === null) throw new Bad(400, "바꿀 내용을 적어 주세요.");
  const book = { ...old };
  if (body.status !== undefined) {
    if (!Object.hasOwn(STATUS, body.status)) throw new Bad(400, "모르는 상태입니다.");
    book.status = body.status;
    if (book.status !== "done") { book.finishedAt = null; book.rating = null; } else book.finishedAt ??= today();
  }
  if (body.finishedAt !== undefined) {
    const value = body.finishedAt, date = new Date(`${value}T00:00:00Z`);
    if (book.status !== "done" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(+date) || date.toISOString().slice(0, 10) !== value || value > today()) throw new Bad(400, "다 읽은 날짜가 잘못되었습니다.");
    book.finishedAt = value;
  }
  if (body.memo !== undefined) {
    if (typeof body.memo !== "string" || body.memo.length > 2000) throw new Bad(400, "메모는 2000자까지입니다.");
    book.memo = body.memo;
  }
  if (body.rating !== undefined && body.rating !== null) {
    if (typeof body.rating !== "number" || body.rating < 1 || body.rating > 5 || !Number.isInteger(body.rating * 2)) throw new Bad(400, "별점은 1~5, 0.5 단위입니다.");
    if (book.status !== "done") throw new Bad(409, "다 읽은 책에만 별점을 줄 수 있습니다.");
  }
  if (body.rating !== undefined) book.rating = body.rating;
  return book;
}
function list(query: URLSearchParams): Book[] {
  const q = (query.get("q") ?? "").toLowerCase(), status = query.get("status") || "", sort = query.get("sort") || "recent";
  if ((status && !Object.hasOwn(STATUS, status)) || !Object.hasOwn(SORT, sort)) throw new Bad(400, "모르는 조건입니다.");
  return (db.query(`select * from books order by ${SORT[sort]}`).all() as Book[]).filter((book) => (!status || book.status === status) && `${book.title}\n${book.author}\n${book.memo}`.toLowerCase().includes(q));
}
function stats(year: string) {
  if (!/^\d{4}$/.test(year)) throw new Bad(400, "연도는 네 자리 수입니다.");
  const books = all().filter((book) => book.finishedAt?.startsWith(year));
  const rated = books.flatMap(({ rating }) => (rating === null ? [] : [rating]));
  return { year: Number(year), total: books.length, months: Array.from({ length: 12 }, (_, month) => books.filter(({ finishedAt }) => Number(finishedAt!.slice(5, 7)) === month + 1).length), average: rated.length ? Math.round((rated.reduce((a, b) => a + b) / rated.length) * 10 + 1e-9) / 10 : null };
}
const HEAD = ["title", "author", "status", "finishedAt", "rating", "memo"] as const;
const cell = (value: unknown) => { const text = String(value ?? ""); return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
function parse(text: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!, row = rows.at(-1)!;
    if (quoted) { if (c !== '"') row[row.length - 1] += c; else if (text[i + 1] === '"') { row[row.length - 1] += c; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ",") row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  if (quoted) throw new Bad(400, `${rows.length}번째 줄의 따옴표가 닫히지 않았습니다.`);
  return rows.filter((row) => row.length > 1 || row[0]);
}
const load = db.transaction((text: string) => {
  const [head, ...rows] = parse(text.replace(/^\uFEFF/, ""));
  if (head?.join() !== HEAD.join()) throw new Bad(400, "1번째 줄의 머리글이 다릅니다.");
  let added = 0, skipped = 0;
  for (const [index, row] of rows.entries()) {
    try {
      if (row.length !== HEAD.length) throw new Bad(400, "칸의 수가 다릅니다.");
      const [title, author, status, finishedAt, rating, memo] = row as [string, string, string, string, string, string];
      if (exists(name(title, "제목"), name(author, "지은이"))) { skipped++; continue; }
      add({ title, author }, { status, ...(finishedAt ? { finishedAt } : {}), ...(rating ? { rating: Number(rating) } : {}), memo });
      added++;
    } catch (error) { throw new Bad(400, `${index + 2}번째 줄: ${(error as Error).message}`); }
  }
  return { added, skipped };
});
const esc = (value: unknown) => Bun.escapeHTML(String(value ?? ""));
const options = (items: Record<string, string>, picked: string | null) => Object.entries(items).map(([value, label]) => `<option value="${value}"${value === picked ? " selected" : ""}>${label}</option>`).join("");
const html = (query: URLSearchParams, status = 200, error = "", form: Record<string, string> = {}) => new Response(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>독서 기록</title></head><body><h1>독서 기록</h1><p>올해 읽은 책 <span id="total">${stats(today().slice(0, 4)).total}</span>권</p>${error ? `<p role="alert">${esc(error)}</p>` : ""}
<form method="post" action="/books"><input name="title" value="${esc(form.title)}"><input name="author" value="${esc(form.author)}"><button>더하기</button></form>
<form><input name="q" value="${esc(query.get("q"))}"><select name="status">${options({ "": "모두", ...STATUS }, query.get("status"))}</select><select name="sort">${options({ recent: "최근", title: "제목", rating: "별점" }, query.get("sort"))}</select><button>찾기</button></form>
<ul>${list(query).map((book) => `<li data-id="${book.id}"><b>${esc(book.title)}</b> ${esc(book.author)} ${STATUS[book.status]} ${book.rating ?? ""}</li>`).join("")}</ul></body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8" } });

async function handle(request: Request): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url), route = `${request.method} ${pathname}`;
  const body = async () => { try { return await request.json(); } catch { throw new Bad(400, "JSON이 아닙니다."); } };
  if (route === "GET /") return html(searchParams);
  if (route === "POST /books") {
    const form = Object.fromEntries(await request.formData()) as Record<string, string>;
    try { add(form); } catch (error) { if (error instanceof Bad) return html(new URLSearchParams(), 400, error.message, form); throw error; }
    return new Response(null, { status: 303, headers: { location: "/" } });
  }
  if (route === "GET /api/health") return Response.json({ ok: true });
  if (route === "GET /api/books") return Response.json({ books: list(searchParams) });
  if (route === "POST /api/books") return Response.json(add(await body()), { status: 201 });
  if (route === "GET /api/stats") return Response.json(stats(searchParams.get("year") ?? today().slice(0, 4)));
  if (route === "GET /api/export") return new Response(`\uFEFF${[HEAD.join(), ...all().map((book) => HEAD.map((field) => cell(book[field])).join())].join("\r\n")}\r\n`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="books.csv"' } });
  if (route === "POST /api/import") return Response.json(load(await new Blob([await request.arrayBuffer()]).text()));
  const id = /^\/api\/books\/([^/]+)$/.exec(pathname)?.[1];
  if (id && ["PATCH", "DELETE"].includes(request.method)) {
    const book = db.query("select * from books where id = ?").get(id) as Book | null;
    if (!book) throw new Bad(404, "없는 책입니다.");
    if (request.method === "DELETE") { db.query("delete from books where id = ?").run(id); return new Response(null, { status: 204 }); }
    const next = apply(book, await body());
    db.query("update books set status = ?, finishedAt = ?, rating = ?, memo = ? where id = ?").run(next.status, next.finishedAt, next.rating, next.memo, next.id);
    return Response.json(next);
  }
  throw new Bad(404, "없는 주소입니다.");
}
Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: (request) => handle(request).catch((error) => Response.json({ error: error instanceof Bad ? error.message : "서버 오류" }, { status: error instanceof Bad ? error.status : 500 })) });
