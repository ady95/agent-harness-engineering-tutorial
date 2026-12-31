// 도구 실행 중에 멈췄다가 이어 가고, 실행 중에 지시를 더해 본다.
// 사용법: bun chapters/ch07/interrupt.ts
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import type { Message } from "../../mini-harness/src/provider.ts";
import { ToolRuntime, type Tool } from "../../mini-harness/src/tool-runtime.ts";

/** 가게마다 재고를 세는 데 2초씩 걸리는 도구 */
const stock: Record<string, number> = { 강남: 12, 부산: 7, 제주: 3 };
const countStock: Tool = {
  name: "count_stock",
  description: "가게 하나의 우산 재고를 센다. 가게: 강남, 부산, 제주",
  parameters: { type: "object", properties: { store: { type: "string" } }, required: ["store"], additionalProperties: false },
  tier: "read",
  async execute({ store }, { signal }) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 2000);
      signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); });
    });
    return `${store} ${stock[store!] ?? 0}개`;
  },
};

const callModel = createCallModel(Object.values(await loadModels()).slice(0, 1));
const create = () => new Agent({ instructions: "도구로 확인한 사실만 짧게 답하세요.", tools: new ToolRuntime([countStock], { cwd: "." }), callModel });
const show = (message: Message) => {
  if (message.role !== "assistant") return console.log(`  ${message.role === "user" ? "사용자" : "결과  "}  ${message.text}`);
  for (const part of message.content) console.log(`  모델    ${part.type === "text" ? part.text : `${part.name} ${part.arguments}`}`);
};
/** 도구가 실행되기 시작하고 1초 뒤에 할 일을 정한다. 처음 한 번만 한다. */
const duringFirstTool = (agent: Agent, action: () => void) => {
  const stop = agent.subscribe((event) => {
    if (event.type !== "state" || event.state !== "executing") return;
    stop();
    setTimeout(action, 1000);
  });
};

console.log("1. 멈췄다가 이어서 하기");
const first = create();
first.subscribe((event) => { if (event.type === "message") show(event.message); });
duringFirstTool(first, () => first.abort());
const stopped = await first.prompt("강남, 부산, 제주의 우산 재고를 모두 더해 주세요.");
console.log(`  --- ${stopped.stop}: ${stopped.error} ---`);
const resumed = await first.resume();
console.log(`  --- ${resumed.stop} ---`);

console.log("\n2. 실행 중에 지시 더하기");
const second = create();
second.subscribe((event) => { if (event.type === "message") show(event.message); });
duringFirstTool(second, () => second.steer("제주는 빼고 계산해 주세요."));
console.log(`  --- ${(await second.prompt("강남, 부산, 제주의 우산 재고를 모두 더해 주세요.")).stop} ---`);
