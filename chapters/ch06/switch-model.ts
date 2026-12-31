// 대화 하나를 세 모델 설정이 이어받는다.
// 사용법: bun chapters/ch06/switch-model.ts
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { textOf, toolCallsOf, type Message } from "../../mini-harness/src/provider.ts";

const models = await loadModels(`${import.meta.dir}/../../mini-harness/models.json`);
const tools = [{
  name: "read_file",
  description: "파일의 전체 내용을 읽는다.",
  parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
}];
const files: Record<string, string> = { "a.txt": "사과 3개", "b.txt": "배 5개", "c.txt": "귤 7개" };
const messages: Message[] = [];

for (const [name, path] of [["terra", "a.txt"], ["terra-chat", "b.txt"], ["sol", "c.txt"]] as const) {
  messages.push({ role: "user", text: `${path}를 읽고, 지금까지 읽은 과일을 모두 더하면 몇 개인지 알려 주세요.` });
  const callModel = createCallModel([models[name]!]);
  for (let calls = -1; calls !== 0; ) {
    for await (const event of callModel({ instructions: "짧게 답하세요.", messages, tools })) {
      if (event.type !== "done") continue;
      messages.push(event.message);
      const requests = toolCallsOf(event.message);
      calls = requests.length;
      for (const call of requests)
        messages.push({ role: "tool", callId: call.id, text: files[JSON.parse(call.arguments).path] ?? "없는 파일", failed: false });
      if (calls === 0) console.log(`${name.padEnd(10)}  ${models[name]!.api.padEnd(9)}  ${textOf(event.message).replace(/\s+/g, " ")}`);
    }
  }
}
