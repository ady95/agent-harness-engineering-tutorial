// 큰 저장소에서 답을 찾게 하고 v0.1과 v0.2의 탐색 도구를 비교한다.
// 사용법: bun chapters/ch09/explore.ts --repo ~/oh-my-pi [--repeat 3] [--out explore.jsonl]
import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { codingTools } from "../../mini-harness/src/tools.ts";
import { QUESTIONS } from "./questions.ts";
import { v01Tools } from "./v01-tools.ts";

const { values } = parseArgs({
  options: {
    repo: { type: "string" }, repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" }, out: { type: "string", default: "explore.jsonl" },
  },
});
if (!values.repo) throw new Error("--repo에 Oh My Pi 저장소의 경로를 넣으세요.");
const TOOLS = { "v0.1": v01Tools, "v0.2": codingTools.filter((tool) => tool.tier === "read") };
const [model] = Object.values(await loadModels());

const jobs = Array.from({ length: Number(values.repeat) }, (_, run) =>
  QUESTIONS.flatMap((_, index) => (Object.keys(TOOLS) as (keyof typeof TOOLS)[]).map((version) => ({ run: run + 1, index, version })))).flat();
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { question, file, value } = QUESTIONS[job.index]!;
    const agent = new Agent({
      instructions: "당신은 코드를 찾아 질문에 답하는 에이전트입니다. 추측하지 말고 코드에서 확인하세요. 답에는 값과, 그 값이 정해진 소스 파일의 경로를 적으세요.",
      tools: new ToolRuntime(TOOLS[job.version], { cwd: resolve(values.repo!) }),
      callModel: createCallModel([model!]),
      limits: { modelCalls: 25 },
    });
    const steps: { name: string; arguments: string; chars: number }[] = [];
    agent.subscribe((event) => {
      if (event.type === "tool") steps.push({ name: event.name, arguments: event.arguments, chars: event.output.length });
    });
    const started = performance.now();
    const { stop, answer, usage, modelCalls } = await agent.prompt(question, AbortSignal.timeout(240_000));
    const seconds = Number(((performance.now() - started) / 1000).toFixed(1));
    const correct = answer.includes(file) && value.test(answer.replaceAll(file, ""));
    await appendFile(values.out, JSON.stringify({ version: job.version, question: job.index + 1, run: job.run, correct, stop, seconds, usage, modelCalls, steps, answer }) + "\n");
    console.log(`${correct ? "정답" : "오답"}  ${job.version}  질문 ${job.index + 1}  호출 ${modelCalls}  입력 ${usage.input}`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
