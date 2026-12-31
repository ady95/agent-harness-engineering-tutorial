import { textOf, toolCallsOf, type AssistantMessage, type CallModel, type Message, type StreamEvent, type ToolCall, type Usage } from "./provider.ts";
import type { Tool } from "./tools.ts";

export type AgentEvent =
  | Exclude<StreamEvent, { type: "done" }>
  | { type: "assistant"; message: AssistantMessage }
  | { type: "tool"; name: string; arguments: string; output: string; failed: boolean };

export type AgentResult = {
  /** done: 모델이 마쳤다고 답함, max_steps: 호출 한도에 도달, aborted: 사용자나 제한 시간이 멈춤, error: 호출 실패 */
  stop: "done" | "max_steps" | "aborted" | "error";
  answer: string;
  error?: string;
  modelCalls: number;
  retries: number;
  toolCalls: { name: string; failed: boolean }[];
  usage: Usage;
  usageByModel: Record<string, Usage>;
};

export type AgentOptions = {
  request: string;
  cwd: string;
  instructions: string;
  tools: Tool[];
  callModel: CallModel;
  maxSteps?: number;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
};

export async function runAgent(options: AgentOptions): Promise<AgentResult> {
  const { cwd, instructions, tools, callModel, signal, onEvent, maxSteps = 40 } = options;
  const messages: Message[] = [{ role: "user", text: options.request }];
  const result: AgentResult = {
    stop: "max_steps", answer: "", modelCalls: 0, retries: 0, toolCalls: [],
    usage: { input: 0, cachedInput: 0, output: 0 }, usageByModel: {},
  };

  try {
    while (result.modelCalls < maxSteps) {
      // 1. 판단: 조각은 화면으로 보내고, 완성된 응답만 대화에 넣는다.
      const schemas = tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
      let done: Extract<StreamEvent, { type: "done" }> | undefined;
      for await (const event of callModel({ instructions, messages, tools: schemas, signal })) {
        if (event.type === "done") done = event;
        else {
          if (event.type === "retry") result.retries++;
          onEvent?.(event);
        }
      }
      if (!done) throw new Error("모델의 응답이 완성되지 않았습니다.");
      result.modelCalls++;
      addUsage(result.usage, done.usage);
      addUsage((result.usageByModel[done.message.model] ??= { input: 0, cachedInput: 0, output: 0 }), done.usage);
      onEvent?.({ type: "assistant", message: done.message });
      // 길이 제한으로 잘린 도구 요청은 내용이 온전하지 않으므로 실행하지 않는다.
      if (done.stop === "length") throw new Error("응답이 길이 제한에 걸려 잘렸습니다.");
      messages.push(done.message);

      const calls = toolCallsOf(done.message);
      if (calls.length === 0) {
        result.stop = "done";
        result.answer = textOf(done.message);
        break;
      }

      for (const call of calls) {
        // 2. 실행
        const { output, failed } = await execute(call, tools, cwd, signal);
        result.toolCalls.push({ name: call.name, failed });
        onEvent?.({ type: "tool", name: call.name, arguments: call.arguments, output, failed });
        // 3. 관찰: 결과를 같은 id로 대화에 붙인다.
        messages.push({ role: "tool", callId: call.id, text: output, failed });
      }
    }
  } catch (error) {
    result.stop = signal?.aborted ? "aborted" : "error";
    result.error = error instanceof Error ? error.message : String(error);
  }
  return result;
}

function addUsage(total: Usage, usage: Usage) {
  total.input += usage.input;
  total.cachedInput += usage.cachedInput;
  total.output += usage.output;
}

/** 도구의 오류는 하네스를 멈추지 않는다. 모델이 읽고 다르게 시도할 수 있도록 결과로 돌려준다. */
async function execute(call: ToolCall, tools: Tool[], cwd: string, signal?: AbortSignal) {
  try {
    const tool = tools.find(({ name }) => name === call.name);
    if (!tool) throw new Error(`없는 도구입니다: ${call.name}`);
    const output = await tool.execute(JSON.parse(call.arguments), { cwd, signal });
    signal?.throwIfAborted();
    return { output, failed: false };
  } catch (error) {
    signal?.throwIfAborted();
    return { output: `오류: ${error instanceof Error ? error.message : error}`, failed: true };
  }
}
