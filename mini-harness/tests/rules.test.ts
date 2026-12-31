import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildInstructions } from "../src/instructions.ts";
import { ProjectRules, withFileRules } from "../src/project-rules.ts";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { toolsFor } from "../src/tools.ts";

let top: string;
const write = (path: string, text: string) => Bun.write(join(top, path), text);
beforeEach(async () => {
  top = await realpath(await mkdtemp(join(tmpdir(), "mini-")));
  await mkdir(join(top, "repo/.git"), { recursive: true });
  await write("AGENTS.md", "저장소 밖");
  await write("repo/AGENTS.md", "맨 위 지침");
  await write("repo/web/AGENTS.md", "web 지침");
  await write("repo/web/api/AGENTS.md", "api 지침");
  await write("repo/web/api/user.ts", "export const user = 1;\n");
  await write("repo/.agents/rules/sql.md", '---\ndescription: SQL\nglobs: ["*.sql", "db/{a,b}/**"]\n---\nSQL 규칙\n');
  await write("repo/.agents/rules/style.md", "언제나 규칙\n");
  await write("repo/web/q.sql", "select 1;\n");
});
afterEach(() => rm(top, { recursive: true, force: true }));
const runtime = async (cwd: string, mode: "replace" | "patch" = "replace") => {
  const rules = await ProjectRules.load(cwd);
  const tools = new ToolRuntime(withFileRules(toolsFor(mode), rules), { cwd });
  const call = async (name: string, args: object) => (await tools.run({ type: "tool_call", id: "c", name, arguments: JSON.stringify(args) }, new AbortController().signal)).text;
  return { rules, call };
};

test("저장소의 맨 위부터 작업 폴더까지 모으고, 저장소 밖은 보지 않는다", async () => {
  const { always } = await ProjectRules.load(join(top, "repo/web"));
  expect(always.map(({ path }) => path)).toEqual(["../AGENTS.md", "../.agents/rules/style.md", "AGENTS.md"]);
  await rm(join(top, "repo/.git"), { recursive: true });
  expect((await ProjectRules.load(join(top, "repo/web"))).always.map(({ text }) => text)).toEqual(["web 지침"]);
});

test("하위 폴더의 지침은 그 파일을 다룰 때 한 번만 붙인다", async () => {
  const { call } = await runtime(join(top, "repo"));
  const args = { path: "web/api/user.ts", start_line: 1, line_count: 10 };
  const first = await call("read_file", args);
  expect(first).toContain("[이 파일을 고칠 때 지킬 프로젝트 지침입니다.]");
  expect(first.indexOf("web 지침")).toBeLessThan(first.indexOf("api 지침"));
  expect(first).not.toContain("맨 위 지침");
  expect(await call("read_file", args)).not.toContain("지침");
});

test("조건부 규칙은 맞는 파일에만 붙인다", async () => {
  const { rules, call } = await runtime(join(top, "repo"));
  expect(rules.always.map(({ text }) => text)).toEqual(["맨 위 지침", "언제나 규칙"]);
  expect(await call("read_file", { path: "web/api/user.ts", start_line: 1, line_count: 10 })).not.toContain("SQL 규칙");
  expect(await call("write_file", { path: "db/b/new.txt", content: "x" })).toContain("방금 바꾼 파일에 적용되는");
  expect(await call("read_file", { path: "web/q.sql", start_line: 1, line_count: 10 })).not.toContain("SQL 규칙");
});

test("패치로 고친 파일의 지침도 붙인다", async () => {
  const { call } = await runtime(join(top, "repo"), "patch");
  const patch = "--- a/web/api/user.ts\n+++ b/web/api/user.ts\n@@ -1 +1 @@\n-export const user = 1;\n+export const user = 2;\n";
  expect(await call("apply_patch", { patch })).toContain("api 지침");
});

test.skipIf(process.platform === "win32")("저장소 밖을 가리키는 링크는 읽지 않는다", async () => {
  await rm(join(top, "repo/AGENTS.md"));
  await symlink(join(top, "AGENTS.md"), join(top, "repo/AGENTS.md"));
  await expect(ProjectRules.load(join(top, "repo"))).rejects.toThrow("저장소 밖을 가리키는 지침");
  await rm(join(top, "repo/AGENTS.md"));
  await rm(join(top, "repo/web/AGENTS.md"));
  await symlink(join(top, "AGENTS.md"), join(top, "repo/web/AGENTS.md"));
  const text = await (await runtime(join(top, "repo"))).call("write_file", { path: "web/q.sql", content: "select 2;" });
  expect(text).toContain("web/q.sql에 저장했습니다.");
  expect(text).toContain("지침을 읽지 못했습니다");
});

test("너무 긴 지침은 자르고, 합쳐서 너무 길면 시작하지 않는다", async () => {
  await write("repo/AGENTS.md", "가".repeat(20_000));
  const { always } = await ProjectRules.load(join(top, "repo"));
  expect(always[0]!.text).toContain("뒷부분 4,000자는 넣지 않았습니다");
  await write("repo/web/AGENTS.md", "가".repeat(20_000));
  await expect(ProjectRules.load(join(top, "repo/web"))).rejects.toThrow("줄이세요");
});

test("도구에 맞는 규칙만 넣고, 달라지는 부분은 뒤에 둔다", () => {
  const plain = buildInstructions({ tools: ["read_file"], cwd: "/a" });
  expect(plain).not.toContain("테스트를 실행해");
  expect(plain).not.toContain("셸:");
  const names = ["read_file", "run_command", "code_info"];
  const [a, b] = ["/a", "/b"].map((cwd) => buildInstructions({ tools: names, cwd, rules: [{ path: "AGENTS.md", text: `${cwd} 지침 </rules>`, folder: cwd }] }));
  const same = [...a!].findIndex((char, index) => char !== b![index]);
  expect(a!.slice(0, same)).toContain("# 무엇을 먼저 따를까");
  expect(a!.slice(0, same)).toContain("code_info");
  expect(a!.match(/<\/rules>/g)).toHaveLength(1);
});
