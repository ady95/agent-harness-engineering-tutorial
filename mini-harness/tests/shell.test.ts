import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandEnv } from "../src/command-env.ts";
import { headTail, plain } from "../src/output-view.ts";
import { ProcessTable } from "../src/process-table.ts";
import { createShellTools } from "../src/shell-tools.ts";
import { ToolRuntime } from "../src/tool-runtime.ts";

const posix = test.skipIf(process.platform === "win32");
let cwd: string;
let processes: ProcessTable;
let tools: ToolRuntime;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "mini-"));
  processes = new ProcessTable();
  tools = new ToolRuntime(createShellTools(processes, { view: headTail(3, 5) }), { cwd });
});
afterEach(async () => {
  processes.dispose();
  await rm(cwd, { recursive: true, force: true, maxRetries: 5 });
});

const call = (name: string, args: object, signal = new AbortController().signal) =>
  tools.run({ type: "tool_call", id: "c", name, arguments: JSON.stringify(args) }, signal);
const run = (command: string, { directory = ".", timeout_sec = 20, signal }: { directory?: string; timeout_sec?: number; signal?: AbortSignal } = {}) =>
  call("run_command", { command, directory, timeout_sec }, signal);
const start = (command: string, ready_text = "", timeout_sec = 10) => call("start_process", { command, directory: ".", ready_text, timeout_sec });
const output = (id: string, search = "", start_line = 0, line_count = 100) => call("read_output", { id, search, start_line, line_count });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pidIn = async (name: string) => Number(await Bun.file(join(cwd, name)).text());

test("종료 코드와 출력을 함께 돌려주고, 0이 아니어도 결과로 다룬다", async () => {
  const outcome = await run("echo hello; exit 3");
  expect(outcome).toMatchObject({ failed: false, text: expect.stringMatching(/^종료 코드 3 \(p1, [\d.]+초\)\nhello$/) });
});

test("폴더를 골라 실행하고, 밖이나 없는 폴더는 거절한다", async () => {
  await mkdir(join(cwd, "sub"));
  expect((await run("pwd", { directory: "sub" })).text).toContain("sub");
  expect((await run("pwd", { directory: ".." })).text).toContain("작업 폴더 밖");
  expect((await run("pwd", { directory: "없음" })).text).toContain("없는 폴더");
});

test("비밀로 보이는 환경 변수는 허용한 것만 넘긴다", () => {
  const env = commandEnv({ PATH: "/bin", OPENAI_API_KEY: "a", DB_PASSWORD: "b", NPM_TOKEN: "c" }, ["NPM_TOKEN"]);
  expect(env).toMatchObject({ PATH: "/bin", NPM_TOKEN: "c", CI: "true" });
  expect(Object.keys(env)).not.toContain("OPENAI_API_KEY");
  expect(Object.keys(env)).not.toContain("DB_PASSWORD");
});

test("색과 진행 막대를 지운다", () => {
  expect(plain("\x1b[31m빨강\x1b[0m\r\n10%\r50%\r100%\n끝")).toBe("빨강\n100%\n끝");
});

posix("긴 출력은 줄이고, 생략한 곳을 찾아볼 수 있다", async () => {
  const { text } = await run("for i in $(seq 1 100); do echo line $i; done");
  expect(text).toContain("line 3\n\n… 4~95줄을 생략했습니다.");
  expect(text).toEndWith("line 100");
  expect((await output("p1", "LINE 50|line 70")).text).toContain("48:line 48\n49:line 49\n50:line 50\n51:line 51\n52:line 52\n68:line 68");
  expect((await output("p1", "", 10, 2)).text).toContain("10:line 10\n11:line 11\n… 89줄이 더 있습니다. start_line을 12");
  expect((await output("p9")).text).toContain("p1 (종료 코드 0)");
});

posix("시간이 지나면 손자까지 끝내고 그때까지의 출력을 준다", async () => {
  const outcome = await run("echo 시작; sleep 60 & echo $! > pid; wait", { timeout_sec: 1 });
  expect(outcome).toMatchObject({ failed: true, text: expect.stringContaining("1초 안에 끝나지 않아") });
  expect(outcome.text).toContain("시작");
  expect(alive(await pidIn("pid"))).toBe(false);
});

posix("TERM을 무시하는 프로세스는 강제로 끝낸다", async () => {
  await run("trap '' TERM; echo $$ > pid; while true; do sleep 0.1; done", { timeout_sec: 1 });
  expect(alive(await pidIn("pid"))).toBe(false);
});

posix("중단하면 정리를 마친 뒤에 돌아온다", async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("사용자")), 300);
  const outcome = await run("sleep 60 & echo $! > pid; wait", { signal: controller.signal });
  expect(outcome.text).toContain("중단되었습니다");
  expect(alive(await pidIn("pid"))).toBe(false);
});

posix("뒤에 남긴 프로세스 때문에 기다리지 않고, 정리한 것을 알린다", async () => {
  const before = Date.now();
  const outcome = await run("sleep 60 & echo $! > pid; echo 끝");
  expect(Date.now() - before).toBeLessThan(5000);
  expect(outcome.text).toContain("뒤에 남긴 프로세스를 정리했습니다");
  expect(alive(await pidIn("pid"))).toBe(false);
});

posix("서버는 준비될 때까지 기다리고, 끝낼 수 있다", async () => {
  const started = await start("sleep 0.3; echo listening; echo $$ > pid; sleep 60", "listening");
  expect(started.text).toStartWith("p1: 준비되었습니다.");
  expect((await output("p1")).text).toContain("실행 중");
  expect((await call("stop_process", { id: "p1" })).text).toContain("끝냈습니다");
  expect(alive(await pidIn("pid"))).toBe(false);
  expect((await call("stop_process", { id: "p1" })).text).toContain("이미 끝났습니다");
});

test("바로 죽은 서버는 실패로 알린다", async () => {
  expect(await start("echo 'port in use'; exit 1", "listening")).toMatchObject({ failed: true, text: expect.stringMatching(/바로 끝났습니다. 종료 코드 1[^]*port in use/) });
});

posix("프로그램이 끝날 때 뒤에서 실행하던 것을 모두 끝낸다", async () => {
  await start("echo $$ > pid; sleep 60 & wait");
  processes.dispose();
  await Bun.sleep(100);
  expect(alive(await pidIn("pid"))).toBe(false);
});
