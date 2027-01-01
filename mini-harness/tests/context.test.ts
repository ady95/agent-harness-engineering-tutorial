import { expect, test } from "bun:test";
import { ContextBuilder, ContextFullError, estimate, measure, totalOf } from "../src/context-builder.ts";
import type { Message } from "../src/provider.ts";

const signal = new AbortController().signal;
let next = 0;
/** 도구를 한 번 부르고 결과를 받은 두 메시지 */
function step(name: string, args: object, text: string, failed = false): Message[] {
  const id = `c${next++}`;
  return [{ role: "assistant", model: "fake", content: [{ type: "tool_call", id, name, arguments: JSON.stringify(args) }] }, { role: "tool", callId: id, text, failed }];
}
const read = (path: string, size = 4000) => step("read_file", { path, start_line: 1, line_count: 300 }, `${path}\n${"x".repeat(size)}`);
const user: Message = { role: "user", text: "부탁해요" };
const build = (builder: ContextBuilder, messages: Message[]) => builder.build({ instructions: "", tools: [], messages });
const texts = (messages: Message[]) => messages.flatMap((message) => (message.role === "tool" ? [message.text.slice(0, 20)] : []));

test("한글과 영문의 토큰을 다르게 센다", () => {
  expect(estimate("abcd".repeat(100))).toBe(100);
  expect(estimate("가".repeat(100))).toBe(85);
  expect(measure({ instructions: "abcd", tools: [], messages: [user, ...read("a", 400)] })["도구 결과"]).toBeGreaterThan(100);
});

test("예산 안에서는 그대로 보내고, 원본은 바꾸지 않는다", () => {
  const messages = [user, ...read("a"), ...read("b"), ...read("c")];
  const copy = structuredClone(messages);
  expect(build(new ContextBuilder({ budget: 10_000 }), messages)).toEqual(messages);
  const sent = build(new ContextBuilder({ budget: 2_500 }), messages);
  expect(messages).toEqual(copy);
  expect(totalOf(measure({ instructions: "", tools: [], messages: sent }))).toBeLessThanOrEqual(2_500);
  expect(texts(sent)[0]).toStartWith("[자리를 비우려고");
  expect(texts(sent)[2]).toStartWith("c\n");
});

test("한꺼번에 줄이고, 다시 넘칠 때까지 앞부분을 바꾸지 않는다", () => {
  const builder = new ContextBuilder({ budget: 5_000 });
  const messages = [user, ...["a", "b", "c", "d", "e"].flatMap((name) => read(name))];
  const first = build(builder, messages);
  expect(builder.trims).toBe(1);
  messages.push(...read("f"));
  const second = build(builder, messages);
  expect(builder.trims).toBe(1);
  expect(second.slice(0, first.length)).toEqual(first);
});

test("치운 것을 대화 끝에 알리고, 다음 요청에도 같은 자리에 둔다", () => {
  const builder = new ContextBuilder({ budget: 2_500 });
  const messages = [user, ...read("a"), ...read("b"), ...read("c")];
  const alert = build(builder, messages).at(-1)!;
  expect(alert).toMatchObject({ role: "user", source: "harness" });
  expect((alert as any).text).toContain('- r1: read_file {"path":"a"');
  expect(build(builder, [...messages, user]).at(-2)).toEqual(alert);
  expect(build(new ContextBuilder({ budget: 2_500, announce: false }), messages)).toHaveLength(messages.length);
});

test("고친 파일의 옛 내용을 먼저 치운다", () => {
  const edit = step("edit_file", { path: "./b", edits: [] }, "고쳤습니다.");
  const sent = build(new ContextBuilder({ budget: 4_200, target: 0.9 }), [user, ...read("a"), ...read("b"), ...edit, ...read("c"), ...read("d"), ...read("e", 1000)]);
  expect(texts(sent).map((text) => text.startsWith("["))).toEqual([false, true, false, false, false, false]);
  expect(sent.flatMap((message) => (message.role === "tool" ? [message.text] : []))[1]).toContain("지금 내용은 read_file로");
});

test("치운 결과를 다시 볼 수 있다", async () => {
  const builder = new ContextBuilder({ budget: 2_000 });
  build(builder, [user, ...step("search_text", {}, `첫 줄\n암호 1234\n${"x".repeat(6000)}`), ...read("b")]);
  const recall = (args: object) => builder.tool.execute({ id: "r1", search: "", start_line: 1, line_count: 1, ...args }, { cwd: ".", signal });
  expect(await recall({ search: "암호" })).toContain("2: 암호 1234");
  expect(await recall({})).toContain("… 2줄이 더 있습니다");
  await expect(recall({ id: "r9" })).rejects.toThrow("r1부터 r1까지");
});

test("파일에 붙인 지침은 결과를 치워도 남긴다", () => {
  const rules = "\n\n[이 파일을 고칠 때 지킬 프로젝트 지침입니다.]\n<rules path=\"api/AGENTS.md\">\n예외를 던지지 않는다\n</rules>";
  const sent = build(new ContextBuilder({ budget: 2_000 }), [user, ...step("read_file", { path: "a", start_line: 1, line_count: 9 }, "x".repeat(6000) + rules), ...read("b")]);
  expect((sent[2] as any).text).toContain("예외를 던지지 않는다");
  expect((sent[2] as any).text).not.toContain("xxx");
});

test("치울 것이 없으면 보내지 않고 알린다", () => {
  expect(() => build(new ContextBuilder({ budget: 500 }), [user, ...read("a")])).toThrow(ContextFullError);
});
