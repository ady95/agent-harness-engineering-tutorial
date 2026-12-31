import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAgent } from "../src/agent.ts";
import type { CallModel, InputItem, OutputItem } from "../src/model.ts";
import { minimalTools } from "../src/tools.ts";

let cwd: string;
beforeEach(async () => { cwd = await mkdtemp(join(tmpdir(), "mini-")); });
afterEach(() => rm(cwd, { recursive: true, force: true }));

const call = (id: string, name: string, args: object): OutputItem =>
  ({ type: "function_call", call_id: id, name, arguments: JSON.stringify(args) });
const answer = (text: string): OutputItem =>
  ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });

/** 정해 둔 응답을 차례로 돌려주는 가짜 모델. 마지막 응답은 계속 반복한다. */
function fakeModel(...turns: OutputItem[][]) {
  const seen: InputItem[][] = [];
  const callModel: CallModel = async ({ input }) => {
    seen.push([...input]);
    return { output: turns[Math.min(seen.length, turns.length) - 1]!, usage: { input: 10, cachedInput: 0, output: 1 } };
  };
  return { callModel, seen };
}
const run = (callModel: CallModel, maxSteps?: number, signal?: AbortSignal) =>
  runAgent({ request: "부탁해요", cwd, instructions: "", tools: minimalTools, callModel, maxSteps, signal });

test("도구를 실행하고 결과를 같은 call_id로 돌려준다", async () => {
  await Bun.write(join(cwd, "a.txt"), "안녕");
  const { callModel, seen } = fakeModel([call("c1", "read_file", { path: "a.txt" })], [answer("끝")]);
  const result = await run(callModel);
  expect(seen[1]!.at(-1)).toEqual({ type: "function_call_output", call_id: "c1", output: "안녕" });
  expect(result).toMatchObject({ stop: "done", answer: "끝", modelCalls: 2, usage: { input: 20, output: 2 } });
});

test("한 응답의 여러 요청에 빠짐없이 답한다", async () => {
  const { callModel, seen } = fakeModel(
    [call("c1", "write_file", { path: "sub/a.txt", content: "1" }), call("c2", "list_files", {})], [answer("끝")]);
  await run(callModel);
  expect(seen[1]!.slice(-2).map((item) => (item as { call_id: string }).call_id)).toEqual(["c1", "c2"]);
  expect(await Bun.file(join(cwd, "sub/a.txt")).text()).toBe("1");
});

test("도구가 실패해도 오류를 모델에 돌려주고 계속한다", async () => {
  const { callModel, seen } = fakeModel(
    [call("c1", "read_file", { path: "없음.txt" })], [call("c2", "사라진_도구", {})], [answer("끝")]);
  const result = await run(callModel);
  expect(result.stop).toBe("done");
  expect(result.toolCalls.map(({ failed }) => failed)).toEqual([true, true]);
  expect((seen[1]!.at(-1) as { output: string }).output).toStartWith("오류:");
});

test("작업 폴더 밖은 읽거나 쓰지 못한다", async () => {
  const { callModel } = fakeModel([call("c1", "write_file", { path: "../밖.txt", content: "x" })], [answer("끝")]);
  const result = await run(callModel);
  expect(result.toolCalls).toEqual([{ name: "write_file", failed: true }]);
  expect(await Bun.file(join(cwd, "../밖.txt")).exists()).toBe(false);
});

test("끝내지 않는 모델은 호출 한도에서 멈춘다", async () => {
  const { callModel } = fakeModel([call("c1", "list_files", {})]);
  expect(await run(callModel, 3)).toMatchObject({ stop: "max_steps", modelCalls: 3 });
});

test("모델 호출이 실패하면 이유를 남기고 끝난다", async () => {
  const result = await run(async () => { throw new Error("API 오류 500"); });
  expect(result).toMatchObject({ stop: "error", error: "Error: API 오류 500" });
});
