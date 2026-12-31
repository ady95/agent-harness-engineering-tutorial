import { setTimeout as wait } from "node:timers/promises";

/** Responses API에서 주고받는 항목. 이 하네스가 직접 읽는 것만 자세히 적는다. */
export type FunctionCall = { type: "function_call"; call_id: string; name: string; arguments: string };
export type FunctionCallOutput = { type: "function_call_output"; call_id: string; output: string };
export type AssistantMessage = { type: "message"; role: "assistant"; content: { type: string; text?: string }[] };
export type OtherItem = { type: "reasoning"; [key: string]: unknown };
export type OutputItem = FunctionCall | AssistantMessage | OtherItem;
export type InputItem = { role: "user"; content: string } | OutputItem | FunctionCallOutput;

export type ToolSchema = { name: string; description: string; parameters: object };
export type Usage = { input: number; cachedInput: number; output: number };
export type ModelRequest = { instructions: string; input: InputItem[]; tools: ToolSchema[]; signal?: AbortSignal };
export type ModelResponse = { output: OutputItem[]; usage: Usage };
export type CallModel = (request: ModelRequest) => Promise<ModelResponse>;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`환경 변수 ${name}이(가) 없습니다.`);
  return value;
}

/** 호출 한도(429)와 서버 오류는 잠시 기다렸다가 다시 보낸다. */
async function postWithRetry(body: object, signal?: AbortSignal): Promise<Response> {
  for (let retry = 0; ; retry++) {
    const response = await fetch(`${env("OPENAI_BASE_URL")}/responses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env("OPENAI_API_KEY")}` },
      body: JSON.stringify(body),
      signal,
    });
    const temporary = response.status === 429 || response.status >= 500;
    if (!temporary || retry === 5) return response;
    await wait(2000 * 2 ** retry, undefined, { signal });
  }
}

export const callOpenAI: CallModel = async ({ instructions, input, tools, signal }) => {
  const response = await postWithRetry(
    {
      model: env("OPENAI_MODEL"),
      reasoning: { effort: process.env.OPENAI_REASONING_EFFORT || "low" },
      instructions,
      input,
      tools: tools.map((tool) => ({ type: "function", strict: true, ...tool })),
      // 대화는 하네스가 보관한다. 추론 내용은 암호화된 상태로 받아 다음 호출에 돌려준다.
      store: false,
      include: ["reasoning.encrypted_content"],
    },
    signal,
  );
  if (!response.ok) throw new Error(`API 오류 ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const body = (await response.json()) as {
    output: OutputItem[];
    usage: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number } };
  };
  return {
    output: body.output,
    usage: {
      input: body.usage.input_tokens,
      cachedInput: body.usage.input_tokens_details?.cached_tokens ?? 0,
      output: body.usage.output_tokens,
    },
  };
};
