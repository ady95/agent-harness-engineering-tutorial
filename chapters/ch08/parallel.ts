// 도구 요청 다섯 개를 묶음으로 나누어 실행하고 걸린 시간을 비교한다. 모델은 부르지 않는다.
// 사용법: bun chapters/ch08/parallel.ts
import { ToolRuntime, type Tool } from "../../mini-harness/src/tool-runtime.ts";

const make = (name: string, tier: Tool["tier"]): Tool => ({
  name, tier, description: "",
  parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  execute: async () => { await Bun.sleep(500); return name; },
});
const runtime = new ToolRuntime([make("읽기", "read"), make("쓰기", "write")], { cwd: "." });
const signal = new AbortController().signal;
const calls = ["읽기", "읽기", "읽기", "쓰기", "읽기"].map((name, index) => ({ type: "tool_call" as const, id: `c${index}`, name, arguments: "{}" }));

let started = performance.now();
for (const call of calls) await runtime.run(call, signal);
console.log(`하나씩: ${((performance.now() - started) / 1000).toFixed(1)}초`);

started = performance.now();
const batches = runtime.batches(calls);
for (const batch of batches) await Promise.all(batch.map((call) => runtime.run(call, signal)));
console.log(`묶어서: ${((performance.now() - started) / 1000).toFixed(1)}초  ${batches.map((batch) => `[${batch.map(({ name }) => name).join(", ")}]`).join(" → ")}`);
