import type { Call } from "./compactor.ts";
import { ContextFullError } from "./context-builder.ts";
import { textOf, toolCallsOf, type AssistantMessage, type CallModel, type Message, type ModelRequest, type StreamEvent, type ToolCall, type ToolResult, type Usage, type UserMessage } from "./provider.ts";
import { RepeatGuard } from "./repeat-guard.ts";
import type { ToolRuntime } from "./tool-runtime.ts";
import type { Verdict } from "./verifier.ts";

export type AgentState = "idle" | "calling" | "executing" | "verifying";

export type AgentEvent =
  | { type: "state"; state: AgentState }
  | Exclude<StreamEvent, { type: "done" }>
  /** 대화에 메시지가 추가되었다. 사용자, 모델, 도구 결과 모두 해당한다. */
  | { type: "message"; message: Message }
  | { type: "tool"; name: string; arguments: string; output: string; failed: boolean }
  | { type: "verify"; verdict: Verdict }
  | { type: "end"; result: RunResult };

export type Limits = {
  modelCalls?: number;
  /** 입력과 출력을 더한 토큰 */
  tokens?: number;
  costUsd?: number;
};

export type RunResult = {
  /** done: 모델이 마쳤다고 답함(verdict가 있으면 검사도 통과함), unverified: 마쳤다고 했지만 검사를 통과하지 못함, limit: 한도에 도달, aborted: 사용자나 제한 시간이 멈춤, error: 호출 실패 */
  stop: "done" | "unverified" | "limit" | "aborted" | "error";
  answer: string;
  error?: string;
  modelCalls: number;
  retries: number;
  toolCalls: { name: string; failed: boolean }[];
  usage: Usage;
  usageByModel: Record<string, Usage>;
  /** 마지막 검사의 판정. 검사를 두지 않았으면 없다. */
  verdict?: Verdict;
};

export type AgentOptions = {
  instructions: string;
  tools: ToolRuntime;
  callModel: CallModel;
  limits?: Limits;
  /** 사용량을 달러로 바꾼다. 비용 한도를 쓸 때 필요하다. */
  costOf?: (modelId: string, usage: Usage) => number;
  /** 모델에게 보낼 대화를 예산에 맞춘다. 없으면 모두 보낸다. */
  context?: { build(request: ModelRequest, call: Call): Message[] | Promise<Message[]> };
  /** 모델이 마쳤다고 하면 정말 끝났는지 확인한다. 없으면 모델의 말을 그대로 믿는다. */
  verifier?: { begin(signal: AbortSignal): Promise<void>; verify(signal: AbortSignal): Promise<Verdict> };
  /** 이어서 할 대화 */
  messages?: Message[];
};

const REPEAT_WARNING = 3;
const REPEAT_LIMIT = 5;

class LimitError extends Error {}
class UnverifiedError extends Error {}

export class Agent {
  readonly messages: Message[];
  #options: AgentOptions;
  #state: AgentState = "idle";
  #controller?: AbortController;
  #steering: string[] = [];
  #verifying = false;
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

  /** 새 요청을 시작한다. note는 하네스가 요청에 덧붙이는 참고 자료다. */
  prompt(text: string, signal?: AbortSignal, note?: string): Promise<RunResult> {
    return this.#run([{ role: "user", text }, ...(note ? [{ role: "user", text: note, source: "harness" } as const] : [])], signal);
  }

  /** 대화를 통째로 바꾼다. 예전 지점으로 돌아갈 때 쓴다. */
  replace(messages: Message[]): void {
    if (this.#state !== "idle") throw new Error("실행 중에는 대화를 바꿀 수 없습니다.");
    this.messages.splice(0, this.messages.length, ...messages);
  }

  /** 답하지 못하고 멈춘 일이 있는가 */
  get unfinished(): boolean {
    const last = this.messages.at(-1);
    return !!last && !(last.role === "assistant" && toolCallsOf(last).length === 0);
  }

  /** 멈춘 곳에서 이어 간다. 새 메시지는 넣지 않는다. */
  resume(signal?: AbortSignal): Promise<RunResult> {
    if (!this.unfinished && this.#steering.length === 0) throw new Error("이어서 할 일이 없습니다.");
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
      // 이어 하는 일이면 처음 시작할 때의 모습과 계속 견준다.
      if (this.#options.verifier && (newMessages.length > 0 || !this.#verifying)) {
        this.#setState("verifying");
        await this.#options.verifier.begin(signal);
        this.#verifying = true;
      }
      result.answer = await this.#loop(result, signal);
    } catch (error) {
      result.stop = signal.aborted ? "aborted" : error instanceof UnverifiedError ? "unverified" : error instanceof LimitError || error instanceof ContextFullError ? "limit" : "error";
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
        result.answer = textOf(message);
        // 검사하는 동안 들어온 지시도 놓치지 않는다.
        if (await this.#accept(result, signal) && this.#steering.length === 0) return result.answer;
        continue;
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

  /** 모델의 답을 완료로 받아들일지 정한다. 아니라면 까닭을 대화에 넣고 계속하게 한다. */
  async #accept(result: RunResult, signal: AbortSignal): Promise<boolean> {
    const { verifier } = this.#options;
    if (!verifier) return true;
    this.#setState("verifying");
    const verdict = await verifier.verify(signal);
    result.verdict = verdict;
    this.#emit({ type: "verify", verdict });
    if (verdict.status === "stuck") throw new UnverifiedError(verdict.reason);
    if (verdict.status !== "fail") return true;
    this.#append({ role: "user", source: "harness", text: verdict.feedback });
    return false;
  }

  async #callModel(result: RunResult, signal: AbortSignal): Promise<AssistantMessage> {
    const { instructions, tools: runtime, context } = this.#options;
    const tools = runtime.schemas();
    // 원본은 그대로 두고 보낼 모습만 만든다.
    const messages = await context?.build({ instructions, messages: this.messages, tools, signal }, (request) => this.#request({ ...request, signal }, result, false)) ?? this.messages;
    signal.throwIfAborted();
    return this.#request({ instructions, messages, tools, signal }, result, true);
  }

  /** 모델을 한 번 부르고 사용량을 센다. 요약처럼 대화에 넣지 않을 답은 화면에 보이지 않는다. */
  async #request(request: ModelRequest, result: RunResult, visible: boolean): Promise<AssistantMessage> {
    let done: Extract<StreamEvent, { type: "done" }> | undefined;
    for await (const event of this.#options.callModel(request)) {
      if (event.type === "done") done = event;
      else {
        if (event.type === "retry") result.retries++;
        if (visible || event.type === "retry") this.#emit(event);
      }
    }
    request.signal?.throwIfAborted();
    if (!done) throw new Error("모델의 응답이 완성되지 않았습니다.");
    result.modelCalls++;
    addUsage(result.usage, done.usage);
    addUsage((result.usageByModel[done.message.model] ??= { input: 0, cachedInput: 0, output: 0 }), done.usage);
    if (done.stop === "length") throw new Error("응답이 길이 제한에 걸려 잘렸습니다.");
    return done.message;
  }

  /** 어떤 이유로 멈추더라도 모든 요청에 결과를 남긴다. */
  async #executeAll(calls: ToolCall[], result: RunResult, signal: AbortSignal) {
    for (const batch of this.#options.tools.batches(calls)) {
      const skipped = signal.aborted
        ? "실행하지 않았습니다. 그 전에 작업이 중단되었습니다."
        : this.#steering.length > 0
          ? "실행하지 않았습니다. 사용자의 새 지시가 들어왔습니다. 지시를 확인한 뒤 필요하면 다시 요청하세요."
          : undefined;
      if (skipped) {
        for (const call of batch) this.#answer(call, skipped, true);
        continue;
      }
      // 함께 실행하더라도 결과는 요청한 순서대로 대화에 넣는다.
      const outcomes = await Promise.all(batch.map((call) => this.#options.tools.run(call, signal)));
      for (const [index, call] of batch.entries()) {
        const { text, failed } = outcomes[index]!;
        result.toolCalls.push({ name: call.name, failed });
        this.#answer(call, text, failed);
      }
    }
    signal.throwIfAborted();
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
