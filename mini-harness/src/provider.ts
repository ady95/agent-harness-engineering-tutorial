/** 하네스 안에서 쓰는 대화 형식. 어느 회사의 API 형식도 아니다. */
export type ToolCall = { type: "tool_call"; id: string; name: string; arguments: string };
export type AssistantMessage = {
  role: "assistant";
  content: ({ type: "text"; text: string } | ToolCall)[];
  /** 이 답을 만든 모델과, 같은 모델에게만 되돌려줄 원본(추론 기록 등) */
  model: string;
  native?: unknown[];
};
export type ToolResult = { role: "tool"; callId: string; text: string; failed: boolean };
/** source가 harness이면 사람이 아니라 하네스가 넣은 알림이다. */
export type UserMessage = { role: "user"; text: string; source?: "harness" };
export type Message = UserMessage | AssistantMessage | ToolResult;

export type ToolSchema = { name: string; description: string; parameters: object };
export type Usage = { input: number; cachedInput: number; output: number };
export type ModelRequest = { instructions: string; messages: Message[]; tools: ToolSchema[]; signal?: AbortSignal };

export type StreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_arguments"; id: string; delta: string }
  /** 다시 시도하거나 다른 모델로 넘어간다. 이번 응답에서 지금까지 받은 조각은 버려야 한다. */
  | { type: "retry"; reason: string; waitMs: number; model: string }
  | { type: "done"; message: AssistantMessage; usage: Usage; stop: "end" | "length" };

export type Provider = (model: ModelInfo, request: ModelRequest) => AsyncIterable<StreamEvent>;
/** 모델까지 정해진 호출 함수. 루프는 이것만 안다. */
export type CallModel = (request: ModelRequest) => AsyncIterable<StreamEvent>;

export type ModelInfo = {
  id: string;
  api: "responses" | "chat";
  baseUrl: string;
  /** 키가 아니라, 키가 들어 있는 환경 변수의 이름 */
  apiKeyEnv: string;
  contextWindow?: number;
  reasoning?: "low" | "medium" | "high";
  strictTools?: boolean;
  /** 100만 토큰당 가격(달러) */
  price?: { input: number; cachedInput: number; output: number };
};

export class ProviderError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly retryAfterMs?: number) {
    super(message);
  }
}

export const toolCallsOf = (message: AssistantMessage) =>
  message.content.filter((part): part is ToolCall => part.type === "tool_call");
export const textOf = (message: AssistantMessage) =>
  message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
