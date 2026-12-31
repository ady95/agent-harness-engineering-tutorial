// 사용법: bun src/cli.ts [--cwd 작업폴더] [--max-steps 40] [--timeout 300] [--json] "요청"
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runAgent } from "./agent.ts";
import { callOpenAI } from "./model.ts";
import { minimalTools } from "./tools.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    cwd: { type: "string", default: "." },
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

const INSTRUCTIONS = `당신은 코딩 에이전트입니다. 도구로 작업 폴더의 파일을 확인하고 고쳐 사용자의 요청을 해결하세요.
추측하지 말고 필요한 파일을 읽은 뒤 고치세요. 고친 뒤에는 테스트를 실행해 확인하세요.
일이 끝나면 도구를 부르지 말고 무엇을 했는지 짧게 답하세요.`;

const oneLine = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

const result = await runAgent({
  request,
  cwd: resolve(values.cwd),
  instructions: INSTRUCTIONS,
  tools: minimalTools,
  callModel: callOpenAI,
  maxSteps: Number(values["max-steps"]),
  signal: AbortSignal.timeout(Number(values.timeout) * 1000),
  onEvent(event) {
    if (values.json) return;
    if (event.type === "answer") console.log(`\n${event.text}`);
    else console.log(`${event.failed ? "실패" : "도구"}  ${event.name} ${oneLine(event.arguments, 60)}  →  ${oneLine(event.output, 50)}`);
  },
});

if (values.json) {
  console.log(JSON.stringify(result));
} else {
  const { input, cachedInput, output } = result.usage;
  if (result.stop !== "done") console.log(`\n끝내지 못했습니다: ${result.error ?? "모델 호출 한도에 도달했습니다."}`);
  console.log(`\n모델 호출 ${result.modelCalls}번, 입력 ${input.toLocaleString()}토큰(캐시 ${cachedInput.toLocaleString()}), 출력 ${output.toLocaleString()}토큰`);
}
process.exitCode = result.stop === "done" ? 0 : 1;
