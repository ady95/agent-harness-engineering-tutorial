import { afterEach, expect, test } from "bun:test";
import { Agent } from "../src/agent.ts";
import { createCallModel } from "../src/call-model.ts";
import { ToolRuntime } from "../src/tool-runtime.ts";
import { costOf } from "../src/models.ts";
import type { AssistantMessage, Message, ModelInfo, StreamEvent } from "../src/provider.ts";

process.env.TEST_KEY = "test";
let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(() => server?.stop(true));

type Reply = { status?: number; events?: object[]; open?: boolean };
/** 준비한 응답을 차례로 보내는 가짜 API. 한글과 줄의 중간에서도 끊기도록 7바이트씩 나눠 보낸다. */
function fakeApi(...replies: Reply[]) {
  const requests: any[] = [];
  let closed = false;
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      requests.push(await request.json());
      const { status = 200, events = [], open } = replies[Math.min(requests.length, replies.length) - 1]!;
      if (status !== 200) return new Response("잠시 뒤에 다시", { status });
      const bytes = new TextEncoder().encode(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
      return new Response(new ReadableStream({
        async start(controller) {
          for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
          if (!open) controller.close();
        },
        cancel() { closed = true; },
      }), { headers: { "Content-Type": "text/event-stream" } });
    },
  });
  const model = (api: ModelInfo["api"], id: string = api): ModelInfo =>
    ({ id, api, baseUrl: `http://localhost:${server!.port}`, apiKeyEnv: "TEST_KEY" });
  return { requests, model, isClosed: () => closed };
}

const call = { type: "function_call", id: "fc_1", call_id: "c1", name: "read_file", arguments: '{"path":"요금.ts"}' };
const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "비밀" };
const RESPONSES = [
  { type: "response.output_item.done", item: reasoning },
  { type: "response.output_text.delta", delta: "읽어 " },
  { type: "response.output_text.delta", delta: "볼게요" },
  { type: "response.output_item.done", item: { type: "message", role: "assistant", content: [{ type: "output_text", text: "읽어 볼게요" }] } },
  { type: "response.output_item.added", item: { ...call, arguments: "" } },
  { type: "response.function_call_arguments.delta", item_id: "fc_1", delta: '{"path":' },
  { type: "response.function_call_arguments.delta", item_id: "fc_1", delta: '"요금.ts"}' },
  { type: "response.output_item.done", item: call },
  { type: "response.completed", response: { usage: { input_tokens: 9, output_tokens: 3, input_tokens_details: { cached_tokens: 4 } } } },
];
const chunk = (delta: object, finish_reason: string | null = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
const CHAT = [
  chunk({ content: "읽어 " }), chunk({ content: "볼게요" }),
  chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "read_file", arguments: "" } }] }),
  chunk({ tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] }),
  chunk({ tool_calls: [{ index: 0, function: { arguments: '"요금.ts"}' } }] }),
  chunk({}, "tool_calls"),
  { choices: [], usage: { prompt_tokens: 9, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 4 } } },
];
const collect = async (events: AsyncIterable<StreamEvent>) => Array.fromAsync(events);
const request = (messages: Message[] = [{ role: "user", text: "읽어 줘" }], signal?: AbortSignal) =>
  ({ instructions: "", messages, tools: [], signal });

for (const [api, events] of [["responses", RESPONSES], ["chat", CHAT]] as const) {
  test(`${api}: 형식이 달라도 같은 이벤트와 메시지가 된다`, async () => {
    const { model } = fakeApi({ events });
    const received = await collect(createCallModel([model(api)])(request()));
    expect(received.slice(0, -1)).toEqual([
      { type: "text", delta: "읽어 " }, { type: "text", delta: "볼게요" },
      { type: "tool_start", id: "c1", name: "read_file" },
      { type: "tool_arguments", id: "c1", delta: '{"path":' }, { type: "tool_arguments", id: "c1", delta: '"요금.ts"}' },
    ]);
    expect(received.at(-1)).toMatchObject({
      type: "done", stop: "end", usage: { input: 9, cachedInput: 4, output: 3 },
      message: { content: [{ type: "text", text: "읽어 볼게요" }, { type: "tool_call", id: "c1", name: "read_file", arguments: call.arguments }] },
    });
  });
}

test("추론 기록은 같은 모델에게만 돌려준다", async () => {
  const { model, requests } = fakeApi({ events: RESPONSES });
  const answer: AssistantMessage = { role: "assistant", model: "a", native: [reasoning, call], content: [{ type: "tool_call", id: "c1", name: "read_file", arguments: call.arguments }] };
  for (const id of ["a", "b"]) await collect(createCallModel([model("responses", id)])(request([answer])));
  expect(requests[0].input).toEqual([reasoning, call]);
  expect(requests[1].input).toEqual([{ type: "function_call", call_id: "c1", name: "read_file", arguments: call.arguments }]);
});

test("잠깐의 오류와 끊긴 응답은 다시 시도한다", async () => {
  const { model, requests } = fakeApi({ status: 429 }, { events: RESPONSES.slice(0, 3) }, { events: RESPONSES });
  const received = await collect(createCallModel([model("responses")], { baseDelayMs: 1 })(request()));
  expect(requests).toHaveLength(3);
  expect(received.filter(({ type }) => type === "retry")).toHaveLength(2);
  expect(received.at(-1)!.type).toBe("done");
});

test("고칠 수 없는 오류는 다시 시도하지 않고 다음 모델로 넘어간다", async () => {
  const { model, requests } = fakeApi({ status: 404 }, { events: CHAT });
  const callModel = createCallModel([model("responses", "없는 모델"), model("chat", "대체 모델")]);
  const received = await collect(callModel(request()));
  await collect(callModel(request()));
  expect(requests.map(({ model }) => model)).toEqual(["없는 모델", "대체 모델", "대체 모델"]);
  expect(received.at(-1)).toMatchObject({ type: "done", message: { model: "대체 모델" } });
});

test("응답을 받는 도중에 멈추면 연결도 끊는다", async () => {
  const { model, requests, isClosed } = fakeApi({ events: RESPONSES.slice(0, 3), open: true });
  const agent = new Agent({ instructions: "", tools: new ToolRuntime([], { cwd: "." }), callModel: createCallModel([model("responses")]) });
  agent.subscribe((event) => { if (event.type === "text") agent.abort("그만"); });
  const result = await agent.prompt("읽어 줘");
  await Bun.sleep(50);
  expect(result).toMatchObject({ stop: "aborted", modelCalls: 0, error: "그만" });
  expect(requests).toHaveLength(1);
  expect(isClosed()).toBe(true);
});

test("캐시에서 읽은 입력은 따로 계산한다", () => {
  const model = { price: { input: 2, cachedInput: 0.2, output: 10 } } as ModelInfo;
  expect(costOf(model, { input: 1_000_000, cachedInput: 500_000, output: 100_000 })).toBeCloseTo(2.1);
});
