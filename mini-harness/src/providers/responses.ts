import { ProviderError, type AssistantMessage, type Message, type Provider } from "../provider.ts";
import { postStream } from "./sse.ts";

export const responses: Provider = async function* (model, { instructions, messages, tools, signal }) {
  const events = postStream(model, "/responses", {
    instructions,
    input: messages.flatMap((message) => toInput(message, model.id)),
    tools: tools.map((tool) => ({ type: "function", ...tool, strict: model.strictTools ?? false })),
    ...(model.reasoning && { reasoning: { effort: model.reasoning }, include: ["reasoning.encrypted_content"] }),
    store: false,
  }, signal);

  const native: any[] = [];
  const callIds = new Map<string, string>();
  for await (const event of events) {
    switch (event.type) {
      case "response.output_text.delta":
        yield { type: "text", delta: event.delta };
        break;
      case "response.output_item.added":
        if (event.item.type !== "function_call") break;
        callIds.set(event.item.id, event.item.call_id);
        yield { type: "tool_start", id: event.item.call_id, name: event.item.name };
        break;
      case "response.function_call_arguments.delta":
        yield { type: "tool_arguments", id: callIds.get(event.item_id) ?? event.item_id, delta: event.delta };
        break;
      case "response.output_item.done":
        native.push(event.item);
        break;
      case "response.completed":
      case "response.incomplete": {
        const { usage } = event.response;
        yield {
          type: "done",
          message: { role: "assistant", content: native.flatMap(toContent), model: model.id, native },
          usage: {
            input: usage?.input_tokens ?? 0,
            cachedInput: usage?.input_tokens_details?.cached_tokens ?? 0,
            output: usage?.output_tokens ?? 0,
          },
          stop: event.type === "response.completed" ? "end" : "length",
        };
        return;
      }
      case "response.failed":
      case "error": {
        const error = event.response?.error ?? event.error ?? event;
        throw new ProviderError(`모델 오류: ${error.message ?? "알 수 없음"}`, /rate_limit|server_error|overloaded/.test(error.code ?? ""));
      }
    }
  }
  throw new ProviderError("응답이 끝나기 전에 연결이 끊겼습니다.", true);
};

function toContent(item: any): AssistantMessage["content"] {
  if (item.type === "function_call") return [{ type: "tool_call", id: item.call_id, name: item.name, arguments: item.arguments }];
  if (item.type === "message") return [{ type: "text", text: item.content.map((part: any) => part.text ?? part.refusal ?? "").join("") }];
  return []; // 추론 기록은 native에만 남긴다.
}

function toInput(message: Message, modelId: string): object[] {
  if (message.role === "user") return [{ role: "user", content: message.text }];
  if (message.role === "tool") return [{ type: "function_call_output", call_id: message.callId, output: message.text }];
  // 추론 기록은 만든 모델만 읽을 수 있다. 다른 모델의 답이면 공통 형식에서 다시 만든다.
  if (message.native && message.model === modelId) return message.native as object[];
  return message.content.map((part) =>
    part.type === "text"
      ? { role: "assistant", content: part.text }
      : { type: "function_call", call_id: part.id, name: part.name, arguments: part.arguments });
}
