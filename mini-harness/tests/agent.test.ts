import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, type AgentEvent, type AgentOptions } from "../src/agent.ts";
import type { AssistantMessage, CallModel, Message } from "../src/provider.ts";
import { ToolRuntime, type Tool } from "../src/tool-runtime.ts";
import { codingTools } from "../src/tools.ts";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "mini-")); });
afterEach(() => rm(cwd, { recursive: true, force: true }));

type Content = AssistantMessage["content"];
const call = (id: string, name: string, args: object): Content[number] =>
  ({ type: "tool_call", id, name, arguments: JSON.stringify(args) });
const answer = (text: string): Content[number] => ({ type: "text", text });

/** 정해 둔 응답을 차례로 돌려주는 가짜 모델. 마지막 응답은 계속 반복한다. */
function fakeModel(...turns: Content[]) {
  const seen: Message[][] = [];
  const callModel: CallModel = async function* ({ messages }) {
    seen.push([...messages]);
    const content = turns[Math.min(seen.length, turns.length) - 1]!;
    yield { type: "done", message: { role: "assistant", content, model: "fake" }, usage: { input: 10, cachedInput: 0, output: 1 }, stop: "end" };
  };
  return { callModel, seen };
}
const create = (callModel: CallModel, options: Partial<AgentOptions> = {}, tools: Tool[] = codingTools) =>
  new Agent({ instructions: "", tools: new ToolRuntime(tools, { cwd }), callModel, ...options });
const run = (callModel: CallModel, options?: Partial<AgentOptions>) => create(callModel, options).prompt("부탁해요");
const texts = (messages: Message[]) => messages.map((message) => (message.role === "assistant" ? "assistant" : message.text));

test("도구를 실행하고 결과를 같은 id로 돌려준다", async () => {
  await Bun.write(join(cwd, "a.txt"), "안녕");
  const { callModel, seen } = fakeModel([call("c1", "read_file", { path: "a.txt", start_line: 1, line_count: 100 })], [answer("끝")]);
  const result = await run(callModel);
  expect(seen[1]!.at(-1)).toEqual({ role: "tool", callId: "c1", text: "안녕", failed: false });
  expect(result).toMatchObject({ stop: "done", answer: "끝", modelCalls: 2, usage: { input: 20, output: 2 } });
});

test("한 응답의 여러 요청에 빠짐없이 답한다", async () => {
  const { callModel, seen } = fakeModel(
    [call("c1", "write_file", { path: "sub/a.txt", content: "1" }), call("c2", "find_files", { pattern: "**/*" })], [answer("끝")]);
  await run(callModel);
  expect(seen[1]!.slice(-2)).toMatchObject([{ callId: "c1" }, { callId: "c2" }]);
  expect(await Bun.file(join(cwd, "sub/a.txt")).text()).toBe("1");
});

test("도구가 실패해도 오류를 모델에 돌려주고 계속한다", async () => {
  const { callModel, seen } = fakeModel(
    [call("c1", "read_file", { path: "없음.txt", start_line: 1, line_count: 100 })], [call("c2", "사라진_도구", {})], [answer("끝")]);
  const result = await run(callModel);
  expect(result.stop).toBe("done");
  expect(result.toolCalls.map(({ failed }) => failed)).toEqual([true, true]);
  expect((seen[1]!.at(-1) as { text: string }).text).toStartWith("오류:");
});

test("작업 폴더 밖은 읽거나 쓰지 못한다", async () => {
  const { callModel } = fakeModel([call("c1", "write_file", { path: "../밖.txt", content: "x" })], [answer("끝")]);
  const result = await run(callModel);
  expect(result.toolCalls).toEqual([{ name: "write_file", failed: true }]);
  expect(await Bun.file(join(cwd, "../밖.txt")).exists()).toBe(false);
});

test("끝내지 않는 모델은 호출 한도에서 멈춘다", async () => {
  const { callModel } = fakeModel([call("c1", "find_files", { pattern: "**/*" })]);
  expect(await run(callModel, { limits: { modelCalls: 3 } })).toMatchObject({ stop: "limit", modelCalls: 3 });
});

test("모델 호출이 실패하면 이유를 남기고 끝난다", async () => {
  const result = await run(async function* () { throw new Error("API 오류 500"); });
  expect(result).toMatchObject({ stop: "error", error: "API 오류 500" });
});

test("길이 제한으로 잘린 도구 요청은 실행하지 않는다", async () => {
  const result = await run(async function* () {
    const content = [call("c1", "write_file", { path: "a.txt", content: "반쪽" })];
    yield { type: "done", message: { role: "assistant", content, model: "fake" }, usage: { input: 1, cachedInput: 0, output: 1 }, stop: "length" };
  });
  expect(result).toMatchObject({ stop: "error", toolCalls: [] });
  expect(await Bun.file(join(cwd, "a.txt")).exists()).toBe(false);
});

/** 신호를 받거나 release를 부를 때까지 끝나지 않는 도구 */
function slowTool() {
  let release = () => {};
  const started = Promise.withResolvers<void>();
  const tool: Tool = {
    name: "slow", description: "", tier: "exec",
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    execute: (_args, { signal }) => new Promise((resolve, reject) => {
      release = () => resolve("끝까지 실행함");
      signal.addEventListener("abort", () => reject(signal.reason));
      started.resolve();
    }),
  };
  return { tool, started: started.promise, release: () => release() };
}

test("상태는 쉬는 중에서 시작해 쉬는 중으로 끝난다", async () => {
  const { callModel } = fakeModel([call("c1", "find_files", { pattern: "**/*" })], [answer("끝")]);
  const agent = create(callModel);
  const events: AgentEvent[] = [];
  agent.subscribe((event) => events.push(event));
  await agent.prompt("부탁해요");
  expect(events.flatMap((event) => (event.type === "state" ? [event.state] : []))).toEqual(["calling", "executing", "calling", "idle"]);
  expect(events.flatMap((event) => (event.type === "message" ? [event.message] : []))).toEqual(agent.messages);
});

test("도구 실행 중에 멈춰도 모든 요청에 결과가 있고, 이어서 할 수 있다", async () => {
  const { tool, started } = slowTool();
  const { callModel, seen } = fakeModel([call("c1", "slow", {}), call("c2", "slow", {})], [answer("이어서 끝냄")]);
  const agent = create(callModel, {}, [tool]);
  const running = agent.prompt("부탁해요");
  await started;
  agent.abort();
  expect(await running).toMatchObject({ stop: "aborted", error: "사용자가 멈췄습니다." });
  expect(agent.messages.slice(-2)).toMatchObject([
    { callId: "c1", text: expect.stringContaining("도중 중단") }, { callId: "c2", text: expect.stringContaining("실행하지 않았습니다") },
  ]);
  expect(await agent.resume()).toMatchObject({ stop: "done", answer: "이어서 끝냄" });
  expect(seen).toHaveLength(2);
});

test("끝난 대화는 이어서 할 수 없다", async () => {
  const agent = create(fakeModel([answer("끝")]).callModel);
  await agent.prompt("부탁해요");
  expect(() => agent.resume()).toThrow("이어서 할 일이 없습니다.");
});

test("실행 중의 지시는 도구가 끝난 뒤 전달되고 남은 도구는 건너뛴다", async () => {
  const { tool, started, release } = slowTool();
  const { callModel, seen } = fakeModel([call("c1", "slow", {}), call("c2", "slow", {})], [answer("끝")]);
  const agent = create(callModel, {}, [tool]);
  const running = agent.prompt("부탁해요");
  await started;
  agent.steer("방향을 바꿔 주세요");
  release();
  await running;
  expect(texts(seen[1]!)).toEqual(["부탁해요", "assistant", "끝까지 실행함", expect.stringContaining("새 지시"), "방향을 바꿔 주세요"]);
});

test("마지막 답을 하는 동안 들어온 지시도 처리한다", async () => {
  const { callModel, seen } = fakeModel([answer("끝")]);
  const agent = create(async function* (request) {
    if (seen.length === 0) agent.steer("하나 더요");
    yield* callModel(request);
  });
  expect((await agent.prompt("부탁해요")).modelCalls).toBe(2);
  expect(texts(agent.messages)).toEqual(["부탁해요", "assistant", "하나 더요", "assistant"]);
});

test("결과 없이 끊긴 대화는 다시 실행하지 않고 모른다고 알린다", async () => {
  const { callModel } = fakeModel([answer("확인해 볼게요")]);
  const messages: Message[] = [{ role: "user", text: "써 줘" }, { role: "assistant", model: "fake", content: [call("c1", "write_file", { path: "a.txt", content: "x" })] }];
  const agent = create(callModel, { messages });
  await agent.resume();
  expect(agent.messages[2]).toMatchObject({ role: "tool", callId: "c1", text: expect.stringContaining("알 수 없습니다") });
  expect(await Bun.file(join(cwd, "a.txt")).exists()).toBe(false);
});

test("번갈아 되풀이하는 행동도 한 번 알리고, 계속하면 멈춘다", async () => {
  let turn = 0;
  const agent = create(async function* () {
    const content = [call(`c${turn}`, turn++ % 2 ? "find_files" : "run_tests_없음", {})];
    yield { type: "done", message: { role: "assistant", content, model: "fake" }, usage: { input: 1, cachedInput: 0, output: 1 }, stop: "end" };
  });
  expect(await agent.prompt("부탁해요")).toMatchObject({ stop: "limit", modelCalls: 10, error: expect.stringContaining("되풀이") });
  expect(agent.messages.filter((message) => message.role === "user" && message.source === "harness")).toHaveLength(1);
});

test("토큰과 비용 한도에서 멈춘다", async () => {
  const { callModel } = fakeModel([call("c1", "find_files", { pattern: "**/*" })]);
  expect(await run(callModel, { limits: { tokens: 20 } })).toMatchObject({ stop: "limit", modelCalls: 2 });
  expect(await run(callModel, { limits: { costUsd: 0.03 }, costOf: (_id, usage) => usage.input / 1000 })).toMatchObject({ stop: "limit", modelCalls: 3 });
});
