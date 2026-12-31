import { textOf, toolCallsOf, type AssistantMessage, type CallModel, type Message, type StreamEvent, type ToolCall, type ToolResult, type Usage, type UserMessage } from "./provider.ts";
import { RepeatGuard } from "./repeat-guard.ts";
import type { Tool } from "./tools.ts";

export type AgentState = "idle" | "calling" | "executing";

export type AgentEvent =
  | { type: "state"; state: AgentState }
  | Exclude<StreamEvent, { type: "done" }>
  /** 대화에 메시지가 추가되었다. 사용자, 모델, 도구 결과 모두 해당한다. */
  | { type: "message"; message: Message }
  | { type: "tool"; name: string; arguments: string; output: string; failed: boolean }
  | { type: "end"; result: RunResult };

export type Limits = {
  modelCalls?: number;
  /** 입력과 출력을 더한 토큰 */
  tokens?: number;
  costUsd?: number;
};

export type RunResult = {
  /** done: 모델이 마쳤다고 답함, limit: 한도에 도달, aborted: 사용자나 제한 시간이 멈춤, error: 호출 실패 */
  stop: "done" | "limit" | "aborted" | "error";
  answer: string;
  error?: string;
  modelCalls: number;
  retries: number;
  toolCalls: { name: string; failed: boolean }[];
  usage: Usage;
  usageByModel: Record<string, Usage>;
};

export type AgentOptions = {
  cwd: string;
  instructions: string;
  tools: Tool[];
  callModel: CallModel;
  limits?: Limits;
  /** 사용량을 달러로 바꾼다. 비용 한도를 쓸 때 필요하다. */
  costOf?: (modelId: string, usage: Usage) => number;
  /** 이어서 할 대화 */
  messages?: Message[];
};

const REPEAT_WARNING = 3;
const REPEAT_LIMIT = 5;

class LimitError extends Error {}

export class Agent {
  readonly messages: Message[];
  #options: AgentOptions;
  #state: AgentState = "idle";
  #controller?: AbortController;
  #steering: string[] = [];
  #listeners = new Set<(event: AgentEvent) => void>();

  constructor(options: AgentOptions) {
    this.#options = options;
    this.messages = [...(options.messages ?? [])];
  }

  get state() { return this.#state; }

  subscribe(listener: (event: AgentEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 새 요청을 시작한다. */
  prompt(text: string, signal?: AbortSignal): Promise<RunResult> {
    return this.#run([{ role: "user", text }], signal);
  }

  /** 멈춘 곳에서 이어 간다. 새 메시지는 넣지 않는다. */
  resume(signal?: AbortSignal): Promise<RunResult> {
    const last = this.messages.at(-1);
    const finished = !last || (last.role === "assistant" && toolCallsOf(last).length === 0);
    if (finished && this.#steering.length === 0) throw new Error("이어서 할 일이 없습니다.");
    return this.#run([], signal);
  }

  /** 실행 중에 지시를 더한다. 지금 실행하는 도구가 끝나면 전달된다. */
  steer(text: string) { this.#steering.push(text); }

  abort(reason = "사용자가 멈췄습니다.") { this.#controller?.abort(new Error(reason)); }

  async #run(newMessages: UserMessage[], outerSignal?: AbortSignal): Promise<RunResult> {
    if (this.#state !== "idle") throw new Error("이미 실행 중입니다. 지시를 더하려면 steer를 쓰세요.");
    this.#controller = new AbortController();
    const signal = outerSignal ? AbortSignal.any([this.#controller.signal, outerSignal]) : this.#controller.signal;
    const result: RunResult = {
      stop: "done", answer: "", modelCalls: 0, retries: 0, toolCalls: [],
      usage: { input: 0, cachedInput: 0, output: 0 }, usageByModel: {},
    };
    try {
      this.#answerMissingResults();
      for (const message of newMessages) this.#append(message);
      result.answer = await this.#loop(result, signal);
    } catch (error) {
      result.stop = signal.aborted ? "aborted" : error instanceof LimitError ? "limit" : "error";
      const reason = signal.aborted ? signal.reason : error;
      result.error = reason instanceof Error ? reason.message : String(reason);
    } finally {
      this.#setState("idle");
    }
    this.#emit({ type: "end", result });
    return result;
  }

  async #loop(result: RunResult, signal: AbortSignal): Promise<string> {
    const guard = new RepeatGuard();
    let warned = false;
    while (true) {
      for (const text of this.#steering.splice(0)) this.#append({ role: "user", text });
      this.#checkLimits(result);

      this.#setState("calling");
      const message = await this.#callModel(result, signal);
      this.#append(message);
      const calls = toolCallsOf(message);
      if (calls.length === 0) {
        // 답하는 동안 새 지시가 들어왔다면 끝내지 않고 이어 간다.
        if (this.#steering.length > 0) continue;
        return textOf(message);
      }

      this.#setState("executing");
      await this.#executeAll(calls, result, signal);

      guard.record(calls);
      const repeats = guard.count();
      if (repeats >= REPEAT_LIMIT) throw new LimitError(`같은 행동을 ${repeats}번 되풀이해 멈췄습니다.`);
      if (repeats >= REPEAT_WARNING && !warned)
        this.#append({ role: "user", source: "harness", text: `[하네스 알림] 같은 도구 요청을 ${repeats}번 되풀이했습니다. 결과가 달라지지 않는다면 다른 방법을 쓰거나, 무엇이 막혔는지 설명하고 끝내세요.` });
      warned = repeats >= REPEAT_WARNING;
    }
  }

  async #callModel(result: RunResult, signal: AbortSignal): Promise<AssistantMessage> {
    const { callModel, instructions, tools } = this.#options;
    const schemas = tools.map(({ name, description, parameters }) => ({ name, description, parameters }));
    let done: Extract<StreamEvent, { type: "done" }> | undefined;
    for await (const event of callModel({ instructions, messages: this.messages, tools: schemas, signal })) {
      if (event.type === "done") done = event;
      else {
        if (event.type === "retry") result.retries++;
        this.#emit(event);
      }
    }
    signal.throwIfAborted();
    if (!done) throw new Error("모델의 응답이 완성되지 않았습니다.");
    result.modelCalls++;
    addUsage(result.usage, done.usage);
    addUsage((result.usageByModel[done.message.model] ??= { input: 0, cachedInput: 0, output: 0 }), done.usage);
    if (done.stop === "length") throw new Error("응답이 길이 제한에 걸려 잘렸습니다.");
    return done.message;
  }

  /** 어떤 이유로 멈추더라도 모든 요청에 결과를 남긴다. */
  async #executeAll(calls: ToolCall[], result: RunResult, signal: AbortSignal) {
    for (const call of calls) {
      if (signal.aborted) {
        this.#answer(call, "실행하지 않았습니다. 그 전에 작업이 중단되었습니다.", true);
        continue;
      }
      if (this.#steering.length > 0) {
        this.#answer(call, "실행하지 않았습니다. 사용자의 새 지시가 들어왔습니다. 지시를 확인한 뒤 필요하면 다시 요청하세요.", true);
        continue;
      }
      const { output, failed } = await this.#execute(call, signal);
      result.toolCalls.push({ name: call.name, failed });
      this.#answer(call, output, failed);
    }
    signal.throwIfAborted();
  }

  async #execute(call: ToolCall, signal: AbortSignal) {
    try {
      const tool = this.#options.tools.find(({ name }) => name === call.name);
      if (!tool) throw new Error(`없는 도구입니다: ${call.name}`);
      const output = await tool.execute(JSON.parse(call.arguments), { cwd: this.#options.cwd, signal });
      // 도구가 중단 신호를 받고 끝났다면 결과가 온전하다고 볼 수 없다.
      if (signal.aborted) throw signal.reason;
      return { output, failed: false };
    } catch (error) {
      if (signal.aborted) return { output: "실행 도중 중단되었습니다. 일부만 처리되었을 수 있으니 상태를 확인하세요.", failed: true };
      return { output: `오류: ${error instanceof Error ? error.message : error}`, failed: true };
    }
  }

  /** 프로그램이 갑자기 꺼졌던 대화에는 결과 없는 요청이 남아 있을 수 있다. 다시 실행하지 않고 모른다고 알린다. */
  #answerMissingResults() {
    const index = this.messages.findLastIndex(({ role }) => role === "assistant");
    const message = this.messages[index];
    if (message?.role !== "assistant") return;
    const answered = new Set(this.messages.slice(index + 1).map((item) => (item.role === "tool" ? item.callId : "")));
    for (const call of toolCallsOf(message))
      if (!answered.has(call.id)) this.#answer(call, "결과를 알 수 없습니다. 실행되었을 수도 있으니 상태를 확인하세요.", true);
  }

  #answer(call: ToolCall, text: string, failed: boolean) {
    const message: ToolResult = { role: "tool", callId: call.id, text, failed };
    this.#append(message);
    this.#emit({ type: "tool", name: call.name, arguments: call.arguments, output: text, failed });
  }

  #checkLimits({ modelCalls, usage, usageByModel }: RunResult) {
    const { limits = {}, costOf } = this.#options;
    if (modelCalls >= (limits.modelCalls ?? 40)) throw new LimitError(`모델 호출 한도 ${limits.modelCalls ?? 40}번에 도달했습니다.`);
    if (usage.input + usage.output >= (limits.tokens ?? Infinity)) throw new LimitError(`토큰 한도 ${limits.tokens}개에 도달했습니다.`);
    if (limits.costUsd !== undefined) {
      if (!costOf) throw new Error("비용 한도를 쓰려면 모델의 단가가 필요합니다.");
      const cost = Object.entries(usageByModel).reduce((sum, [id, used]) => sum + costOf(id, used), 0);
      if (cost >= limits.costUsd) throw new LimitError(`비용 한도 $${limits.costUsd}에 도달했습니다. (사용 $${cost.toFixed(4)})`);
    }
  }

  #append(message: Message) {
    this.messages.push(message);
    this.#emit({ type: "message", message });
  }

  #setState(state: AgentState) {
    if (this.#state === state) return;
    this.#state = state;
    this.#emit({ type: "state", state });
  }

  #emit(event: AgentEvent) {
    for (const listener of this.#listeners) listener(event);
  }
}

function addUsage(total: Usage, usage: Usage) {
  total.input += usage.input;
  total.cachedInput += usage.cachedInput;
  total.output += usage.output;
}
