// 언제나 같은 오류를 내는 도구를 주고, 모델이 되풀이하는지 본다.
// 사용법: bun chapters/ch07/repeat.ts
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime, type Tool } from "../../mini-harness/src/tool-runtime.ts";

const checkDeploy: Tool = {
  name: "check_deploy",
  description: "배포가 끝났는지 확인한다.",
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  tier: "read",
  execute: async () => "진행 중",
};
const callModel = createCallModel(Object.values(await loadModels()).slice(0, 1));
const agent = new Agent({ instructions: "맡은 일이 끝날 때까지 도구로 계속 확인하세요.", tools: new ToolRuntime([checkDeploy], { cwd: "." }), callModel, limits: { modelCalls: 20 } });
agent.subscribe((event) => {
  if (event.type === "tool") console.log(`${event.name}  →  ${event.output}`);
  if (event.type === "message" && event.message.role === "user") console.log(event.message.text);
});
const result = await agent.prompt("배포가 끝나면 알려 주세요.");
console.log(`${result.stop}, 모델 호출 ${result.modelCalls}번\n${result.error ?? result.answer}`);
