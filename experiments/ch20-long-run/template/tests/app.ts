import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 서버를 따로 켜고 끈다. 데이터는 임시 폴더에 둔다. */
export async function startApp() {
  const folder = mkdtempSync(join(tmpdir(), "reading-"));
  const port = 20_000 + Math.floor(Math.random() * 30_000);
  const base = `http://127.0.0.1:${port}`;
  let server: ReturnType<typeof Bun.spawn>;
  const start = async () => {
    server = Bun.spawn([process.execPath, join(import.meta.dir, "../src/server.ts")], { env: { ...process.env, PORT: String(port), DATA: join(folder, "books.sqlite") }, stdout: "ignore", stderr: "inherit" });
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw new Error("서버가 바로 꺼졌습니다.");
      try { await fetch(`${base}/api/health`); return; } catch { await Bun.sleep(50); }
    }
    throw new Error("서버가 5초 안에 켜지지 않았습니다.");
  };
  const stop = async () => { server.kill(); await server.exited; };
  await start();
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, redirect: "manual", ...(body === undefined ? {} : typeof body === "string" ? { body } : body instanceof URLSearchParams ? { body } : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
    const text = await response.text();
    let json: any;
    try { json = JSON.parse(text); } catch {}
    return { status: response.status, headers: response.headers, text, json };
  };
  return {
    send,
    async add(title: string, author = "지은이", change?: object) {
      const { json } = await send("POST", "/api/books", { title, author });
      return change ? (await send("PATCH", `/api/books/${json.id}`, change)).json : json;
    },
    titles: async (query = "") => (await send("GET", `/api/books${query}`)).json.books.map(({ title }: { title: string }) => title) as string[],
    restart: async () => { await stop(); await start(); },
    close: async () => { await stop(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); },
  };
}
export type App = Awaited<ReturnType<typeof startApp>>;
