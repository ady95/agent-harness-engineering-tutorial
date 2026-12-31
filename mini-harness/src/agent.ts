import type { CallModel, FunctionCall, InputItem, Usage } from "./model.ts";
import type { Tool } from "./tools.ts";

export type AgentEvent =
  | { type: "tool"; name: string; arguments: string; output: string; failed: boolean }
  | { type: "answer"; text: string };

export type AgentResult = {
  /** done: 모델이 마쳤다고 답함, max_steps: 호출 한도에 도달, error: 호출 실패나 시간 초과 */
  stop: "done" | "max_steps" | "error";
  answer: string;
  error?: string;
  modelCalls: number;
  toolCalls: { name: string; failed: boolean }[];
  usage: Usage;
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
  const { cwd, instructions, tools, callModel, signal, maxSteps = 40 } = options;
  const input: InputItem[] = [{ role: "user", content: options.request }];
  const result: AgentResult = {
    stop: "max_steps", answer: "", modelCalls: 0, toolCalls: [], usage: { input: 0, cachedInput: 0, output: 0 },
  };

  try {
    while (result.modelCalls < maxSteps) {
      // 1. 판단: 지금까지의 대화를 모두 보내고 다음 행동을 받는다.
      const response = await callModel({
        instructions, input, signal,
        tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
      });
      result.modelCalls++;
      result.usage.input += response.usage.input;
      result.usage.cachedInput += response.usage.cachedInput;
      result.usage.output += response.usage.output;
      input.push(...response.output);

      const calls = response.output.filter((item): item is FunctionCall => item.type === "function_call");
      if (calls.length === 0) {
        // 도구를 요청하지 않으면 끝난 것으로 본다.
        result.stop = "done";
        result.answer = response.output
          .flatMap((item) => (item.type === "message" ? (item.content as { text?: string }[]) : []))
          .map((part) => part.text ?? "")
          .join("");
        options.onEvent?.({ type: "answer", text: result.answer });
        break;
      }

      for (const call of calls) {
        // 2. 실행: 요청받은 도구를 실행한다.
        const { output, failed } = await execute(call, tools, cwd, signal);
        result.toolCalls.push({ name: call.name, failed });
        options.onEvent?.({ type: "tool", name: call.name, arguments: call.arguments, output, failed });
        // 3. 관찰: 결과를 같은 call_id로 대화에 붙인다.
        input.push({ type: "function_call_output", call_id: call.call_id, output });
      }
    }
  } catch (error) {
    result.stop = "error";
    result.error = String(error);
  }
  return result;
}

/** 도구의 오류는 하네스를 멈추지 않는다. 모델이 읽고 다르게 시도할 수 있도록 결과로 돌려준다. */
async function execute(call: FunctionCall, tools: Tool[], cwd: string, signal?: AbortSignal) {
  try {
    const tool = tools.find(({ name }) => name === call.name);
    if (!tool) throw new Error(`없는 도구입니다: ${call.name}`);
    return { output: await tool.execute(JSON.parse(call.arguments), { cwd, signal }), failed: false };
  } catch (error) {
    signal?.throwIfAborted();
    return { output: `오류: ${error instanceof Error ? error.message : error}`, failed: true };
  }
}
