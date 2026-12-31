// 사용법: bun src/cli.ts [--cwd 작업폴더] [--models models.json] [--model 이름,대체모델] [--max-steps 40] [--timeout 300] [--json] "요청"
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runAgent } from "./agent.ts";
import { createCallModel } from "./call-model.ts";
import { costOf, loadModels } from "./models.ts";
import { minimalTools } from "./tools.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    cwd: { type: "string", default: "." },
    models: { type: "string" },
    model: { type: "string" },
    "max-steps": { type: "string", default: "40" },
    timeout: { type: "string", default: "300" },
    json: { type: "boolean", default: false },
  },
});
const request = positionals.join(" ");
if (!request) {
  console.error('사용법: bun src/cli.ts [--cwd 작업폴더] "요청"');
  process.exit(2);
}

const catalog = await loadModels(values.models);
const models = (values.model?.split(",") ?? Object.keys(catalog).slice(0, 1)).map((name) => {
  const model = catalog[name];
  if (!model) throw new Error(`모르는 모델입니다: ${name} (사용 가능: ${Object.keys(catalog).join(", ")})`);
  return model;
});

const INSTRUCTIONS = `당신은 코딩 에이전트입니다. 도구로 작업 폴더의 파일을 확인하고 고쳐 사용자의 요청을 해결하세요.
추측하지 말고 필요한 파일을 읽은 뒤 고치세요. 고친 뒤에는 테스트를 실행해 확인하세요.
일이 끝나면 도구를 부르지 말고 무엇을 했는지 짧게 답하세요.`;

const oneLine = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

// Ctrl+C를 누르면 진행 중인 응답과 도구를 멈춘다.
const interrupt = new AbortController();
process.once("SIGINT", () => interrupt.abort(new Error("사용자가 멈췄습니다.")));

const result = await runAgent({
  request,
  cwd: resolve(values.cwd),
  instructions: INSTRUCTIONS,
  tools: minimalTools,
  callModel: createCallModel(models),
  maxSteps: Number(values["max-steps"]),
  signal: AbortSignal.any([interrupt.signal, AbortSignal.timeout(Number(values.timeout) * 1000)]),
  onEvent(event) {
    if (values.json) return;
    if (event.type === "text") process.stdout.write(event.delta);
    if (event.type === "assistant" && event.message.content.some((part) => part.type === "text")) process.stdout.write("\n");
    if (event.type === "retry") console.log(`\n다시 시도  ${event.model}, ${event.waitMs / 1000}초 뒤 (${oneLine(event.reason, 60)})`);
    if (event.type === "tool")
      console.log(`${event.failed ? "실패" : "도구"}  ${event.name} ${oneLine(event.arguments, 60)}  →  ${oneLine(event.output, 50)}`);
  },
});

if (values.json) {
  console.log(JSON.stringify(result));
} else {
  if (result.stop !== "done") console.log(`\n끝내지 못했습니다: ${result.error ?? "모델 호출 한도에 도달했습니다."}`);
  console.log(`\n모델 호출 ${result.modelCalls}번, 다시 시도 ${result.retries}번`);
  for (const [id, usage] of Object.entries(result.usageByModel)) {
    const model = models.find((model) => model.id === id);
    const cost = model && costOf(model, usage);
    console.log(`${id}  입력 ${usage.input.toLocaleString()}토큰(캐시 ${usage.cachedInput.toLocaleString()}), 출력 ${usage.output.toLocaleString()}토큰${cost === undefined ? "" : `, 약 $${cost.toFixed(4)}`}`);
  }
}
process.exitCode = result.stop === "done" ? 0 : 1;
