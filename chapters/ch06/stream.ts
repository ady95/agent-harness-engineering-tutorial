// 스트리밍 응답이 언제 도착하는지 재고, 도중에 멈춰 본다.
// 사용법: bun chapters/ch06/stream.ts
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";

const models = await loadModels(`${import.meta.dir}/../../mini-harness/models.json`);
const messages = [{ role: "user" as const, text: "코딩 에이전트에 테스트가 필요한 이유를 여섯 문단으로 설명해 주세요." }];
const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)}초`;

for (const name of ["terra", "terra-chat"]) {
  const started = performance.now();
  let first = "";
  let pieces = 0;
  for await (const event of createCallModel([models[name]!])({ instructions: "", messages, tools: [] })) {
    if (event.type === "text") { first ||= seconds(started); pieces++; }
    if (event.type === "done") console.log(`${name}: 첫 글자 ${first}, 완료 ${seconds(started)}, 조각 ${pieces}개, 출력 ${event.usage.output}토큰`);
  }
}

const stop = new AbortController();
const started = performance.now();
let text = "";
try {
  for await (const event of createCallModel([models.terra!])({ instructions: "", messages, tools: [], signal: stop.signal })) {
    if (event.type === "text") text += event.delta;
    if (text.length > 50) stop.abort(new Error("그만"));
  }
} catch (error) {
  console.log(`중단: ${seconds(started)}, 받은 글자 ${text.length}자, ${error}`);
}
