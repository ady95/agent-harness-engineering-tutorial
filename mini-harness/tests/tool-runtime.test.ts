import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolRuntime, withApproval, type Tool } from "../src/tool-runtime.ts";
import { codingTools } from "../src/tools.ts";

let root: string;
let cwd: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mini-"));
  cwd = join(root, "work");
  await mkdir(cwd);
});
afterEach(() => rm(root, { recursive: true, force: true }));

const never = new AbortController().signal;
const call = (name: string, args: unknown = {}, id = name) =>
  ({ type: "tool_call" as const, id, name, arguments: typeof args === "string" ? args : JSON.stringify(args) });
const create = (tools: Tool[] = codingTools, maxOutput?: number) => new ToolRuntime(tools, { cwd, maxOutput });
const make = (options: Partial<Tool>): Tool => ({
  name: "tool", description: "", tier: "read", execute: async () => "완료",
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false }, ...options,
});

test("틀린 입력은 실행하지 않고 고칠 곳을 모두 알려 준다", async () => {
  let runs = 0;
  const tool = make({
    parameters: {
      type: "object", required: ["path", "lines", "mode"], additionalProperties: false,
      properties: {
        path: { type: "string" }, lines: { type: "integer", minimum: 1, maximum: 100 },
        mode: { type: "string", enum: ["앞", "뒤"] }, tags: { type: "array", items: { type: "string" } },
      },
    },
    execute: async () => `${++runs}`,
  });
  const outcome = await create([tool]).run(call("tool", { lines: 500, mode: "옆", tags: ["a", 1], file: "a.ts" }), never);
  expect(outcome).toMatchObject({ failed: true, ran: false });
  for (const part of ["path: 꼭 필요한", "lines: 1에서 100", "mode: 앞, 뒤", "tags[1]: 문자열", "file: 모르는 항목"]) expect(outcome.text).toContain(part);
  expect(runs).toBe(0);
});

test("없는 도구와 깨진 JSON도 모델이 읽을 결과가 된다", async () => {
  expect((await create().run(call("grep"), never)).text).toContain("쓸 수 있는 도구: find_files, search_text, read_file");
  expect((await create().run(call("read_file", '{"path":'), never)).text).toContain("올바른 JSON이 아닙니다");
});

test("이어진 읽기만 함께 실행한다", async () => {
  const log: string[] = [];
  const tool = (name: string, tier: Tool["tier"]) => make({ name, tier, async execute() { log.push(`${name} 시작`); await Bun.sleep(5); log.push(`${name} 끝`); return name; } });
  const runtime = create([tool("r1", "read"), tool("r2", "read"), tool("w", "write"), tool("r3", "read")]);
  const batches = runtime.batches(["r1", "r2", "w", "r3"].map((name) => call(name)));
  expect(batches.map((batch) => batch.map(({ name }) => name))).toEqual([["r1", "r2"], ["w"], ["r3"]]);
  for (const batch of batches) await Promise.all(batch.map((item) => runtime.run(item, never)));
  expect(log).toEqual(["r1 시작", "r2 시작", "r1 끝", "r2 끝", "w 시작", "w 끝", "r3 시작", "r3 끝"]);
});

test("신호를 무시하는 도구도 제한 시간이 지나면 기다리지 않는다", async () => {
  const outcome = await create([make({ timeoutMs: 20, execute: () => new Promise(() => {}) })]).run(call("tool"), never);
  expect(outcome).toMatchObject({ failed: true, ran: true, text: expect.stringContaining("0.02초 안에 끝나지 않아") });
});

test("긴 출력은 앞과 뒤를 남긴다", async () => {
  const { text } = await create([make({ execute: async () => `처음${"가".repeat(1000)}마지막` })], 100).run(call("tool"), never);
  expect(text).toStartWith("처음");
  expect(text).toEndWith("마지막");
  expect(text).toContain("905자를 생략");
});

test("등급에 따라 묻고, 거절하면 실행하지 않는다", async () => {
  const asked: string[] = [];
  let runs = 0;
  const wrap = (tier: Tool["tier"], approved: boolean) =>
    create([withApproval(make({ tier, execute: async () => `${++runs}` }), "write", async ({ tool }) => { asked.push(tool.tier); return approved; })]);
  expect((await wrap("write", false).run(call("tool"), never)).failed).toBe(false);
  expect(await wrap("exec", false).run(call("tool"), never)).toMatchObject({ failed: true, text: expect.stringContaining("허락하지 않았습니다") });
  expect(asked).toEqual(["exec"]);
  expect(runs).toBe(1);
  expect((await wrap("exec", true).run(call("tool"), never)).failed).toBe(false);
});

test("허락을 기다리는 시간은 제한 시간에 넣지 않는다", async () => {
  const tool = withApproval(make({ tier: "exec", timeoutMs: 20 }), "write", async () => { await Bun.sleep(50); return true; });
  expect((await create([tool]).run(call("tool"), never)).failed).toBe(false);
});

test("심볼릭 링크로도 작업 폴더 밖에 쓰지 못한다", async () => {
  await symlink(root, join(cwd, "link"), "junction");
  for (const path of ["../밖.txt", "link/밖.txt", "link/새폴더/밖.txt", join(root, "밖.txt")])
    expect((await create().run(call("write_file", { path, content: "x" }), never)).text).toContain("작업 폴더 밖");
  expect(await Bun.file(join(root, "밖.txt")).exists()).toBe(false);
  expect((await create().run(call("write_file", { path: "새폴더/안.txt", content: "x" }), never)).failed).toBe(false);
});

test("텍스트가 아닌 파일은 깨진 글자 대신 이유를 돌려준다", async () => {
  await Bun.write(join(cwd, "a.gz"), Bun.gzipSync(new TextEncoder().encode("안녕".repeat(100))));
  expect((await create().run(call("read_file", { path: "a.gz", start_line: 1, line_count: 100 }), never)).text).toContain("텍스트 파일이 아닙니다");
});
