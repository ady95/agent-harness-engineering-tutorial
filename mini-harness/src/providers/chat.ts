import { ProviderError, type Message, type Provider, type ToolCall, type Usage } from "../provider.ts";
import { postStream } from "./sse.ts";

export const chat: Provider = async function* (model, { instructions, messages, tools, signal }) {
  const events = postStream(model, "/chat/completions", {
    messages: [{ role: "system", content: instructions }, ...messages.map(toChatMessage)],
    ...(tools.length > 0 && {
      tools: tools.map((tool) => ({ type: "function", function: { ...tool, ...(model.strictTools && { strict: true }) } })),
    }),
    ...(model.reasoning && { reasoning_effort: model.reasoning }),
    stream_options: { include_usage: true },
  }, signal);

  let text = "";
  let finish: string | undefined;
  let usage: Usage = { input: 0, cachedInput: 0, output: 0 };
  const calls: ToolCall[] = [];
  for await (const event of events) {
    if (event.error) throw new ProviderError(`모델 오류: ${event.error.message}`, true);
    if (event.usage) {
      usage = {
        input: event.usage.prompt_tokens,
        cachedInput: event.usage.prompt_tokens_details?.cached_tokens ?? 0,
        output: event.usage.completion_tokens,
      };
    }
    const choice = event.choices?.[0];
    if (!choice) continue;
    if (choice.delta?.content) {
      text += choice.delta.content;
      yield { type: "text", delta: choice.delta.content };
    }
    for (const part of choice.delta?.tool_calls ?? []) {
      // id와 이름은 첫 조각에만 있다. 다음 조각은 index로 찾는다.
      let call = calls[part.index];
      if (!call) {
        call = calls[part.index] = { type: "tool_call", id: part.id, name: part.function.name, arguments: "" };
        yield { type: "tool_start", id: call.id, name: call.name };
      }
      if (part.function?.arguments) {
        call.arguments += part.function.arguments;
        yield { type: "tool_arguments", id: call.id, delta: part.function.arguments };
      }
    }
    finish = choice.finish_reason ?? finish;
  }
  if (!finish) throw new ProviderError("응답이 끝나기 전에 연결이 끊겼습니다.", true);
  yield {
    type: "done",
    message: { role: "assistant", content: [...(text ? [{ type: "text" as const, text }] : []), ...calls], model: model.id },
    usage,
    stop: finish === "length" ? "length" : "end",
  };
};

function toChatMessage(message: Message): object {
  if (message.role === "user") return { role: "user", content: message.text };
  if (message.role === "tool") return { role: "tool", tool_call_id: message.callId, content: message.text };
  const text = message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
  const calls = message.content.filter((part) => part.type === "tool_call");
  return {
    role: "assistant",
    content: text || null,
    ...(calls.length > 0 && {
      tool_calls: calls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } })),
    }),
  };
}
