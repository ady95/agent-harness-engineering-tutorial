import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "../src/agent.ts";
import { Compactor, type CompactorOptions } from "../src/compactor.ts";
import { ContextBuilder, measure, totalOf } from "../src/context-builder.ts";
import type { AssistantMessage, Message, ModelRequest } from "../src/provider.ts";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { codingTools } from "../src/tools.ts";

let cwd: string;
beforeAll(async () => { cwd = await mkdtemp(join(tmpdir(), "compactor-")); });
afterAll(() => rm(cwd, { recursive: true, force: true }));

let next = 0;
function step(name: string, args: object, text: string, failed = false): Message[] {
  const id = `c${next++}`;
  return [{ role: "assistant", model: "fake", content: [{ type: "tool_call", id, name, arguments: JSON.stringify(args) }] }, { role: "tool", callId: id, text, failed }];
}
const read = (path: string, size = 4000) => step("read_file", { path, start_line: 1, line_count: 300 }, `${path}\n${"x".repeat(size)}`);
const user = (text: string): Message => ({ role: "user", text });
function setup(options: Partial<CompactorOptions> & { budget: number }, answers = ["요약1", "요약2", "요약3"]) {
  const asked: string[] = [];
  const compactor = new Compactor(options);
  const call = async ({ messages }: Omit<ModelRequest, "signal">): Promise<AssistantMessage> => {
    asked.push((messages[0] as any).text);
    return { role: "assistant", model: "fake", content: [{ type: "text", text: answers[asked.length - 1] ?? "요약" }] };
  };
  return { compactor, asked, build: (messages: Message[]) => compactor.build({ instructions: "", tools: [], messages }, call) };
}
const first = (messages: Message[]) => (messages[0] as { text: string }).text;

test("예산을 넘으면 앞부분을 요약으로 바꾸고, 원본은 남긴다", async () => {
  const { compactor, asked, build } = setup({ budget: 3_500, keep: 0.4 });
  const messages = [user("세미콜론을 쓰지 마세요"), ...read("a"), ...read("b"), ...read("c")];
  expect(await build(messages.slice(0, 5))).toEqual(messages.slice(0, 5));
  const copy = structuredClone(messages);
  const sent = await build([...messages, ...read("d")]);
  expect(messages).toEqual(copy);
  expect(asked).toHaveLength(1);
  expect(first(sent)).toContain("세미콜론을 쓰지 마세요");
  expect(first(sent)).toContain("# 읽은 파일(읽은 순서)\na, b, c");
  expect(sent.slice(1).map(({ role }) => role)).toEqual(["assistant", "tool"]);
  expect(totalOf(measure({ instructions: "", tools: [], messages: sent }))).toBeLessThan(3_500);
  expect(compactor.history[0]!.messages).toBe(7);
});

test("다시 넘치면 예전 요약에 이어서 고쳐 쓰고, 그사이에는 요약을 바꾸지 않는다", async () => {
  const { asked, build } = setup({ budget: 3_500 });
  const messages = [user("시작"), ...read("a"), ...read("b"), ...read("c"), ...read("d")];
  const before = await build(messages);
  messages.push(...read("e", 400));
  expect((await build(messages)).slice(0, before.length)).toEqual(before);
  expect(asked).toHaveLength(1);
  messages.push(...read("f"), ...read("g"), ...read("h"));
  const sent = await build(messages);
  expect(asked[1]).toContain("<예전-요약>\n요약1\n</예전-요약>");
  expect(asked[1]).not.toContain("[사용자] 시작");
  expect(first(sent)).toContain("요약2");
  expect(first(sent)).not.toContain("요약1");
});

test("긴 대화는 나누어 요약한다", async () => {
  const { asked, build } = setup({ budget: 2_500 });
  await build([user("시작"), ...["a", "b", "c", "d", "e", "f"].flatMap((path) => read(path))]);
  expect(asked.length).toBeGreaterThan(1);
  for (const text of asked) expect(text.length).toBeLessThan(2_500 * 4 + 2_000);
});

test("고친 파일과 한 번만 받은 지침을 옮기고, 실패한 수정은 빼놓는다", async () => {
  const { build } = setup({ budget: 2_500 });
  const rules = "\n\n[이 파일을 고칠 때 지킬 프로젝트 지침입니다.]\n<rules path=\"api/AGENTS.md\">\n예외를 던지지 않는다\n</rules>";
  const sent = await build([user("시작"), ...step("read_file", { path: "a", start_line: 1, line_count: 9 }, "x".repeat(4000) + rules),
    ...step("edit_file", { path: "a" }, "고쳤습니다"), ...step("edit_file", { path: "b" }, "오류", true), ...step("apply_patch", { patch: "--- a/p.ts\n+++ b/p.ts\n@@" }, "고쳤습니다"), ...read("c"), ...read("d")]);
  expect(first(sent)).toContain("# 고친 파일\na, p.ts\n");
  expect(first(sent)).toContain("예외를 던지지 않는다");
});

test("도구 결과를 비워서 충분하면 요약하지 않고, 모자라면 요약한다", async () => {
  const budget = 4_000;
  const cheap = setup({ budget, context: new ContextBuilder({ budget, enough: 0.8 }) });
  await cheap.build([user("시작"), ...["a", "b", "c", "d"].flatMap((path) => read(path))]);
  expect(cheap.asked).toHaveLength(0);
  const talk = (index: number): Message[] => [{ role: "assistant", model: "fake", content: [{ type: "text", text: `${index}${"말".repeat(900)}` }] }, user("계속")];
  const full = setup({ budget, context: new ContextBuilder({ budget, enough: 0.8 }) });
  const sent = await full.build([user("시작"), ...[1, 2, 3, 4, 5, 6].flatMap(talk)]);
  expect(full.asked.length).toBeGreaterThan(0);
  expect(first(sent)).toContain("요약");
});

test("요약이 비어 있으면 대화를 바꾸지 않는다", async () => {
  const { compactor, build } = setup({ budget: 2_500 }, [""]);
  const messages = [user("시작"), ...read("a"), ...read("b"), ...read("c")];
  await expect(build(messages)).rejects.toThrow("요약이 비어");
  expect(compactor.history).toHaveLength(0);
});

test("줄일 앞부분이 없으면 이유를 알린다", async () => {
  await expect(setup({ budget: 500 }).build([user("x".repeat(4000))])).rejects.toThrow("더 요약할 앞부분이 없습니다");
});

test("부탁하면 넘치지 않아도 요약한다", async () => {
  const { compactor, asked, build } = setup({ budget: 50_000 });
  compactor.ask();
  const sent = await build([user("시작"), ...read("a"), ...read("b"), user("다음 일")]);
  expect(sent.map(({ role }) => role)).toEqual(["user", "assistant", "tool", "user"]);
  expect(compactor.history[0]!.after).toBeLessThan(compactor.history[0]!.before);
  await build([user("시작"), ...read("a"), ...read("b"), user("다음 일")]);
  expect(asked).toHaveLength(1);
});

test("에이전트는 압축한 뒤 하던 일을 잇고, 요약의 사용량도 센다", async () => {
  for (const name of ["a", "b", "c"]) await Bun.write(join(cwd, name), "x".repeat(6000));
  const shown: string[] = [];
  const seen: Message[][] = [];
  let turn = 0;
  const agent = new Agent({
    instructions: "", tools: new ToolRuntime(codingTools, { cwd }), context: new Compactor({ budget: 6_000 }),
    callModel: async function* ({ messages, tools }) {
      const summarizing = tools.length === 0;
      if (!summarizing) seen.push(messages);
      const name = "abc"[turn];
      const content: AssistantMessage["content"] = summarizing ? [{ type: "text", text: "요약" }]
        : name ? [{ type: "tool_call", id: `t${turn++}`, name: "read_file", arguments: JSON.stringify({ path: name, start_line: 1, line_count: 10 }) }] : [{ type: "text", text: "끝" }];
      if (content[0]!.type === "text") yield { type: "text", delta: content[0]!.text };
      yield { type: "done", message: { role: "assistant", content, model: "fake" }, usage: { input: 10, cachedInput: 0, output: 1 }, stop: "end" };
    },
  });
  agent.subscribe((event) => { if (event.type === "text") shown.push(event.delta); });
  const result = await agent.prompt("읽어 주세요");
  expect(result).toMatchObject({ stop: "done", answer: "끝" });
  expect(result.modelCalls).toBeGreaterThan(4);
  expect(result.usage.input).toBe(result.modelCalls * 10);
  expect(shown).toEqual(["끝"]);
  expect(first(seen.at(-1)!)).toStartWith("[하네스 알림] 대화가 길어져");
  expect(agent.messages[0]).toEqual(user("읽어 주세요"));
});
