import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { codingTools } from "../src/tools.ts";

let root: string;
let cwd: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mini-"));
  cwd = join(root, "work");
  await write({ "src/fee.ts": "export const FEE = 3000;\nexport function fee() {\n  return FEE;\n}\n", "docs/fee.md": "요금 안내\n", "node_modules/a/index.js": "FEE\n" });
});
afterEach(() => rm(root, { recursive: true, force: true }));

const write = (files: Record<string, string>) => Promise.all(Object.entries(files).map(([path, text]) => Bun.write(join(cwd, path), text)));
const run = async (name: string, args: object, signal = new AbortController().signal) =>
  (await new ToolRuntime(codingTools, { cwd }).run({ type: "tool_call", id: "c", name, arguments: JSON.stringify(args) }, signal)).text;
const find = (pattern: string) => run("find_files", { pattern });
const search = (pattern: string, path = "") => run("search_text", { pattern, path });
const read = (path: string, start_line = 1, line_count = 300) => run("read_file", { path, start_line, line_count });

test("이름, 폴더, 글롭으로 파일을 찾고 node_modules는 뺀다", async () => {
  expect(await find("**/*")).toBe("docs/fee.md\nsrc/fee.ts");
  expect(await find("*.ts")).toBe("src/fee.ts");
  expect(await find("./docs/")).toBe("docs/fee.md");
  expect(await find("*.py")).toContain("파일이 없습니다");
});

test("저장소에서는 .gitignore를 따르고 지운 파일은 빼고 새 파일은 넣는다", async () => {
  await write({ ".gitignore": "dist\n", "dist/out.js": "FEE", "old.ts": "FEE" });
  await Bun.$`git init -q && git add . && rm old.ts`.cwd(cwd).quiet();
  await write({ "new.ts": "FEE" });
  expect((await find("**/*")).split("\n")).toEqual([".gitignore", "docs/fee.md", "new.ts", "src/fee.ts"]);
  expect(await search("FEE")).not.toContain("dist");
});

test("파일이 많으면 일부와 폴더별 개수를 보여 준다", async () => {
  await write(Object.fromEntries(Array.from({ length: 120 }, (_, index) => [`many/${index}.txt`, "x"])));
  const text = await find("**/*");
  expect(text).toContain("파일 122개 가운데 100개만 표시");
  expect(text).toContain("many 120");
});

test("일치한 줄을 파일별로 묶고 줄 번호를 붙인다", async () => {
  expect(await search("FEE")).toBe("src/fee.ts\n  1: export const FEE = 3000;\n  3:   return FEE;\n\n[파일 1개에서 2줄 일치.]");
  expect(await search("요금", "docs")).toContain("docs/fee.md\n  1: 요금 안내");
  expect(await search("fEe =", "*.ts")).toContain("대소문자를 무시하고 찾은 결과");
  expect(await search("(?i)fee =")).toContain("1: export const FEE = 3000;");
});

test("못 찾은 이유를 구분해 알려 준다", async () => {
  expect(await search("없는말")).toContain("파일 2개에서 찾았지만");
  expect(await search("FEE", "lib")).toContain("찾아볼 텍스트 파일이 없습니다");
  expect(await search("fee(")).toContain("정규식이 올바르지 않습니다");
});

test("한 파일의 결과와 긴 줄을 줄인다", async () => {
  await write({ "log.txt": "오류\n".repeat(30), "min.js": `${"a".repeat(5000)}찾을말${"b".repeat(5000)}` });
  expect(await search("오류")).toContain("이 파일에 20줄 더 있음");
  const long = await search("찾을말");
  expect(long).toContain("찾을말");
  expect(long.length).toBeLessThan(400);
});

test("너무 커서 찾지 않은 텍스트 파일을 알린다", async () => {
  await write({ "big.log": "x".repeat(2_000_001), "big.png": `\0${"x".repeat(2_000_001)}` });
  const text = await search("FEE");
  expect(text).toContain("찾지 않은 파일: big.log.");
});

// Windows에서 파일 링크를 만들려면 따로 권한이 필요하다.
test.skipIf(process.platform === "win32")("작업 폴더 밖을 가리키는 링크는 검색하지 않는다", async () => {
  await Bun.write(join(root, "secret.txt"), "비밀번호");
  await symlink(join(root, "secret.txt"), join(cwd, "link.txt"));
  expect(await search("비밀번호")).toContain("일치하는 줄이 없습니다");
});

test("오래 걸리는 정규식도 중단할 수 있다", async () => {
  await write({ "slow.txt": `${"a".repeat(50)}b\n`.repeat(200) });
  const started = performance.now();
  expect(await run("search_text", { pattern: "^(a|aa)+$", path: "slow.txt" }, AbortSignal.timeout(300))).toContain("중단되었습니다");
  expect(performance.now() - started).toBeLessThan(2000);
});

test("짧은 파일은 그대로, 긴 파일은 일부와 이어 읽을 곳을 돌려준다", async () => {
  await write({ "long.txt": Array.from({ length: 500 }, (_, index) => `${index + 1}번째`).join("\n") + "\n" });
  expect(await read("src/fee.ts")).toBe("export const FEE = 3000;\nexport function fee() {\n  return FEE;\n}\n");
  expect(await read("long.txt", 101, 2)).toBe("101번째\n102번째\n\n[long.txt: 전체 500줄 가운데 101~102줄. 이어서 읽으려면 start_line에 103을 넣으세요.]");
  expect(await read("long.txt", 499)).toEndWith("499~500줄.]");
  expect(await read("long.txt", 501)).toContain("500줄까지 있습니다");
});

test("글자가 너무 많으면 줄 경계에서 멈춘다", async () => {
  await write({ "wide.txt": `${"가".repeat(999)}\n`.repeat(100), "one.txt": "가".repeat(50_000) });
  expect(await read("wide.txt")).toContain("1~40줄. 이어서 읽으려면 start_line에 41을");
  expect(await read("one.txt")).toContain("10,000자를 생략");
});
