import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { listFiles } from "./files.ts";
import { LspClient } from "./lsp-client.ts";
import { inside } from "./paths.ts";

type Position = { line: number; character: number };
type Range = { start: Position; end: Position };
export type TextEdit = { range: Range; newText: string };
export type Place = { path: string; line: number; text: string };
export type Problem = { path: string; line: number; code: string; message: string };

const LANGUAGES: Record<string, string> = { ".ts": "typescript", ".mts": "typescript", ".cts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascriptreact" };
const MAX_FILES = 2000;

/** 프로젝트에 설치된 TypeScript 7의 언어 서버를 찾는다. */
export function findServer(cwd: string): string[] {
  let manifest: string;
  try {
    manifest = createRequire(join(realpathSync(cwd), "x.js")).resolve("typescript/package.json");
  } catch {
    throw new Error("이 프로젝트에 typescript가 설치되어 있지 않습니다. bun add -d typescript로 설치하세요.");
  }
  const { version } = createRequire(import.meta.url)(manifest) as { version: string };
  if (Number.parseInt(version) < 7) throw new Error(`typescript ${version}에는 언어 서버가 들어 있지 않습니다. 7 이상이 필요합니다.`);
  return [process.execPath, join(dirname(manifest), "bin/tsc"), "--lsp", "--stdio"];
}

/** 언어 서버에 물어 코드의 의미를 알아낸다. 디스크의 파일을 언제나 최신으로 본다. */
export class CodeIntel {
  readonly #cwd: string;
  readonly #command?: string[];
  readonly #seen = new Map<string, number>();
  #client?: LspClient;
  #starting?: Promise<LspClient>;

  constructor(cwd: string, command?: string[]) {
    this.#cwd = realpathSync(cwd);
    this.#command = command;
  }

  /** 가리킨 이름이 쓰인 곳을 모두 찾는다. 선언도 넣는다. */
  async references(path: string, line: number, symbol: string, signal?: AbortSignal): Promise<Place[]> {
    const found = await this.#ask<{ uri: string; range: Range }[] | null>("textDocument/references", path, line, symbol, { context: { includeDeclaration: true } }, signal);
    return this.#places(found ?? []);
  }

  async definition(path: string, line: number, symbol: string, signal?: AbortSignal): Promise<Place[]> {
    const found = await this.#ask<any>("textDocument/definition", path, line, symbol, {}, signal);
    return this.#places([found ?? []].flat().map((item: any) => ({ uri: item.uri ?? item.targetUri, range: item.range ?? item.targetSelectionRange })));
  }

  async type(path: string, line: number, symbol: string, signal?: AbortSignal): Promise<string> {
    const found = await this.#ask<{ contents: any } | null>("textDocument/hover", path, line, symbol, {}, signal);
    return found ? [found.contents].flat().map((part: any) => part.value ?? part).join("\n") : "";
  }

  /** 파일마다 고칠 자리를 돌려준다. 파일을 바꾸지는 않는다. */
  async rename(path: string, line: number, symbol: string, newName: string, signal?: AbortSignal): Promise<Map<string, TextEdit[]>> {
    const edit = await this.#ask<any>("textDocument/rename", path, line, symbol, { newName }, signal);
    const changes: [string, TextEdit[]][] = edit?.documentChanges?.map((change: any) => [change.textDocument.uri, change.edits]) ?? Object.entries(edit?.changes ?? {});
    return new Map(changes.map(([uri, edits]) => [this.#relative(uri), edits]));
  }

  /** 프로젝트의 모든 파일에서 오류를 모은다. 한 파일의 수정이 다른 파일을 깨뜨리기 때문이다. */
  async problems(signal?: AbortSignal): Promise<Problem[]> {
    const client = await this.#ready(signal);
    const files = await this.#sync(client);
    const found = await Promise.all(files.map(async (path) => {
      const report = await client.request<{ items?: any[] }>("textDocument/diagnostic", { textDocument: { uri: this.#uri(path) } }, signal);
      return (report.items ?? []).filter(({ severity }) => severity === 1)
        .map(({ range, code, message }): Problem => ({ path, line: range.start.line + 1, code: String(code), message }));
    }));
    return found.flat();
  }

  dispose(): void {
    this.#client?.dispose();
  }

  async #ask<Result>(method: string, path: string, line: number, symbol: string, more: object, signal?: AbortSignal): Promise<Result> {
    const client = await this.#ready(signal);
    await this.#sync(client);
    const target = await inside(this.#cwd, path);
    const languageId = LANGUAGES[extname(target)];
    if (!languageId) throw new Error(`언어 서버가 다루지 않는 파일입니다: ${path}`);
    const text = await readFile(target, "utf8");
    const position = locate(text, line, symbol);
    const uri = pathToFileURL(target).href;
    // 물어보는 동안에만 연다. 계속 열어 두면 디스크와 어긋난 내용을 믿게 된다.
    client.notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
    try {
      return await client.request<Result>(method, { textDocument: { uri }, position, ...more }, signal);
    } finally {
      client.notify("textDocument/didClose", { textDocument: { uri } });
    }
  }

  async #ready(signal?: AbortSignal): Promise<LspClient> {
    if (this.#client && !this.#client.closed) return this.#client;
    this.#starting ??= this.#start(signal).finally(() => { this.#starting = undefined; });
    return this.#starting;
  }

  async #start(signal?: AbortSignal): Promise<LspClient> {
    const client = (this.#client = new LspClient(this.#command ?? findServer(this.#cwd), this.#cwd));
    this.#seen.clear();
    const uri = pathToFileURL(this.#cwd).href;
    await client.request("initialize", {
      processId: process.pid, rootUri: uri, workspaceFolders: [{ uri, name: "project" }],
      capabilities: { general: { positionEncodings: ["utf-16"] }, workspace: { configuration: true }, textDocument: { diagnostic: {}, hover: { contentFormat: ["plaintext"] } } },
    }, signal, 30_000);
    client.notify("initialized", {});
    return client;
  }

  /** 지난번에 본 뒤로 바뀐 파일을 알린다. 편집 도구가 아니라 명령이나 사람이 바꾼 것도 놓치지 않는다. */
  async #sync(client: LspClient): Promise<string[]> {
    const files = (await listFiles(this.#cwd)).filter((path) => LANGUAGES[extname(path)]);
    if (files.length > MAX_FILES) throw new Error(`코드 파일이 ${MAX_FILES}개를 넘어 언어 서버를 쓰지 않습니다.`);
    const first = this.#seen.size === 0;
    const gone = new Set(this.#seen.keys());
    const changes: { uri: string; type: 1 | 2 | 3 }[] = [];
    const present: string[] = [];
    for (const path of files) {
      const modified = statSync(join(this.#cwd, path), { throwIfNoEntry: false })?.mtimeMs;
      if (modified === undefined) continue;
      present.push(path);
      gone.delete(path);
      const before = this.#seen.get(path);
      if (before !== modified && !first) changes.push({ uri: this.#uri(path), type: before === undefined ? 1 : 2 });
      this.#seen.set(path, modified);
    }
    for (const path of gone) {
      changes.push({ uri: this.#uri(path), type: 3 });
      this.#seen.delete(path);
    }
    if (changes.length > 0) client.notify("workspace/didChangeWatchedFiles", { changes });
    return present;
  }

  async #places(found: { uri: string; range: Range }[]): Promise<Place[]> {
    const texts = new Map<string, string[]>();
    const places: Place[] = [];
    for (const { uri, range } of found) {
      const file = fileURLToPath(uri);
      if (!texts.has(file)) texts.set(file, (await readFile(file, "utf8")).split(/\r?\n/));
      places.push({ path: this.#relative(uri), line: range.start.line + 1, text: texts.get(file)![range.start.line]?.trim() ?? "" });
    }
    return places;
  }

  #uri = (path: string): string => pathToFileURL(join(this.#cwd, path)).href;
  #relative = (uri: string): string => relative(this.#cwd, fileURLToPath(uri)).replaceAll("\\", "/");
}

/** 모델은 줄 번호와 이름을 준다. 몇 번째 글자인지는 우리가 센다. */
export function locate(text: string, line: number, symbol: string): Position {
  const content = text.split(/\r?\n/)[line - 1];
  if (content === undefined) throw new Error(`${line}줄은 없습니다.`);
  const pattern = new RegExp(`(?<![\\w$])${symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`);
  const character = content.search(pattern);
  if (character < 0) throw new Error(`${line}줄에 ${symbol}이(가) 없습니다. 이 줄의 내용: ${content.trim().slice(0, 200)}`);
  return { line: line - 1, character };
}

export function applyTextEdits(text: string, edits: TextEdit[]): string {
  const starts = [0];
  for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) starts.push(index + 1);
  const offset = ({ line, character }: Position) => starts[line]! + character;
  // 뒤에서부터 바꾸면 앞쪽의 위치가 밀리지 않는다.
  return edits.toSorted((a, b) => offset(b.range.start) - offset(a.range.start))
    .reduce((result, { range, newText }) => result.slice(0, offset(range.start)) + newText + result.slice(offset(range.end)), text);
}
