import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "../src/agent.ts";
import { parseFailures, showFailures } from "../src/failures.ts";
import { ProcessTable } from "../src/process-table.ts";
import type { AssistantMessage, CallModel, Message } from "../src/provider.ts";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { codingTools } from "../src/tools.ts";
import { Verifier, type VerifierOptions } from "../src/verifier.ts";

let cwd: string;
let processes: ProcessTable;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "verify-"));
  processes = new ProcessTable();
  await put("check.ts", 'const text = await Bun.file("src/a.txt").text();\nif (text !== "좋음") { console.log(`src/a.txt:1:1: error: 지금은 ${text}`); process.exit(1); }');
  await put("src/a.txt", "처음");
  await put("tests/a.test.ts", "원래 검사");
});
afterEach(async () => { processes.dispose(); await rm(cwd, { recursive: true, force: true }); });

const put = (path: string, text: string) => Bun.write(join(cwd, path), text);
const bun = process.platform === "win32" ? `& '${process.execPath}'` : `'${process.execPath}'`;
const create = (options: Partial<VerifierOptions> = {}) => new Verifier({ cwd, processes, checks: [{ name: "내용", command: `${bun} check.ts` }], ...options });

test("바뀐 것이 없으면 검사하지 않고, 바뀌었으면 상태로 판정한다", async () => {
  const verifier = create();
  await put("src/a.txt", "좋음");
  await verifier.begin();
  expect((await verifier.verify()).status).toBe("unchanged");
  await put("src/a.txt", "나쁨");
  const verdict = await verifier.verify();
  expect(verdict.status).toBe("fail");
  expect(verdict.feedback).toContain("위치: src/a.txt:1");
  expect(verdict.feedback).toContain("지금은 나쁨");
  await put("src/a.txt", "좋음");
  await put("src/b.txt", "새 파일");
  expect((await verifier.verify()).status).toBe("pass");
});

test("고치지 않고 다시 마쳤다고 하거나 횟수를 다 쓰면 멈춘다", async () => {
  const verifier = create({ maxFixes: 2 });
  await verifier.begin();
  await put("src/a.txt", "1");
  expect((await verifier.verify()).status).toBe("fail");
  expect(await verifier.verify()).toMatchObject({ status: "stuck", reason: expect.stringContaining("아무 파일도 고치지 않고") });
  await verifier.begin();
  for (const [text, status] of [["2", "fail"], ["3", "fail"], ["4", "stuck"]] as const) {
    await put("src/a.txt", text);
    expect((await verifier.verify()).status).toBe(status);
  }
});

test("검사가 실패하던 곳에서 아무것도 하지 않고 마쳤다고 하면 넘어가지 않는다", async () => {
  const verifier = create();
  await verifier.begin();
  expect((await verifier.verify()).status).toBe("fail");
  expect((await verifier.verify()).status).toBe("stuck");
});

test("시작하기 전부터 실패하던 것을 따로 알린다", async () => {
  const verifier = create();
  await verifier.begin();
  await put("src/b.txt", "다른 일");
  expect((await verifier.verify()).feedback).toContain("[시작할 때도 실패]");
  expect((await verifier.verify()).reason).toContain("시작하기 전부터 있던 것");
});

test("보호하면 검사 파일을 되돌리고, 아니면 바뀐 것만 알린다", async () => {
  await put("tools/check.ts", "규칙");
  const open = create();
  await open.begin();
  await put("tests/a.test.ts", "약한 검사");
  await put("src/a.txt", "좋음");
  await put("tools/check.ts", "느슨한 규칙");
  expect(await open.verify()).toMatchObject({ status: "pass", tampered: ["tests/a.test.ts", "tools/check.ts"] });
  expect(await Bun.file(join(cwd, "tests/a.test.ts")).text()).toBe("약한 검사");

  const closed = create({ protect: true });
  await put("tests/a.test.ts", "원래 검사");
  await closed.begin();
  await rm(join(cwd, "tests/a.test.ts"));
  await put("tests/new.test.ts", "새 검사는 괜찮다");
  expect(await closed.verify()).toMatchObject({ status: "pass", tampered: ["tests/a.test.ts"] });
  expect(await Bun.file(join(cwd, "tests/a.test.ts")).text()).toBe("원래 검사");
});

test("끝나지 않는 검사는 실패로 본다", async () => {
  await put("slow.ts", "await Bun.sleep(60_000)");
  const verifier = create({ checks: [{ name: "느림", command: `${bun} slow.ts` }], timeoutMs: 500 });
  await verifier.begin();
  await put("src/a.txt", "1");
  expect(await verifier.verify()).toMatchObject({ status: "fail", results: [{ passed: false, reason: "0.5초 안에 끝나지 않음" }] });
});

test("에이전트는 검사를 통과해야 끝난다", async () => {
  const write = (id: string, content: string): AssistantMessage["content"] => [{ type: "tool_call", id, name: "write_file", arguments: JSON.stringify({ path: "src/a.txt", content }) }];
  const done: AssistantMessage["content"] = [{ type: "text", text: "마쳤습니다." }];
  const run = async (...turns: AssistantMessage["content"][]) => {
    const seen: Message[][] = [];
    const callModel: CallModel = async function* ({ messages }) {
      seen.push([...messages]);
      yield { type: "done", message: { role: "assistant", content: turns[seen.length - 1]!, model: "fake" }, usage: { input: 1, cachedInput: 0, output: 1 }, stop: "end" };
    };
    const result = await new Agent({ instructions: "", tools: new ToolRuntime(codingTools, { cwd }), callModel, verifier: create() }).prompt("좋게 해 주세요");
    return { result, seen };
  };
  const { result, seen } = await run(write("1", "나쁨"), done, write("2", "좋음"), done);
  expect(result).toMatchObject({ stop: "done", modelCalls: 4, verdict: { status: "pass" } });
  expect(seen[2]!.at(-1)).toMatchObject({ role: "user", source: "harness" });
  await put("src/a.txt", "처음");
  expect((await run(write("1", "나쁨"), done, done)).result).toMatchObject({ stop: "unverified", answer: "마쳤습니다.", error: expect.stringContaining("통과하지 못한 것 1개") });
});

test("bun test와 tsc의 출력에서 실패를 꺼낸다", () => {
  const output = `
tests/a.test.ts:
6 |   const x = f(1);
7 |   expect(x).toBe(3);
                ^
error: expect(received).toBe(expected)

Expected: 3
Received: 2

      at toBe (/opt/inside.js:1:1)
      at <anonymous> (${join(cwd, "tests/a.test.ts")}:7:15)
(fail) 묶음 > 값이 다름 [3.36ms]
(pass) 통과 [0.10ms]
(fail) 느림 [50.31ms]
  ^ this test timed out after 50ms.

tests/b.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module './none.ts' from 'b.test.ts'
-------------------------------

src/c.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.
`;
  const failures = parseFailures(output, cwd);
  expect(failures.map(({ key }) => key)).toEqual(["src/c.ts TS2322: Type 'string' is not assignable to type 'number'.", "tests/a.test.ts > 묶음 > 값이 다름", "tests/a.test.ts > 느림", "tests/b.test.ts > 파일을 불러오지 못함"]);
  expect(failures[1]).toMatchObject({ where: "tests/a.test.ts:7", code: "expect(x).toBe(3);", message: "error: expect(received).toBe(expected)\nExpected: 3\nReceived: 2" });
  expect(failures[2]!.message).toContain("timed out");
  expect(failures[3]!.message).toContain("Cannot find module");
  expect(showFailures(failures, { detailed: 1 })).toContain("나머지 3개:\n- tests/a.test.ts > 묶음 > 값이 다름");
  expect(parseFailures("알 수 없는 출력\n실패!", cwd)).toEqual([]);
});
