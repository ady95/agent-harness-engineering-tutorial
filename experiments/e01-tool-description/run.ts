// 사용법: bun experiments/e01-tool-description/run.ts --repeat 3 --out reports/ch08/e01.jsonl
// 도구를 실제로 실행하지 않고, 모델이 처음 고른 도구만 기록한다.
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { toolCallsOf } from "../../mini-harness/src/provider.ts";
import { CASES } from "./cases.ts";
import { CONDITIONS, idOf, toolsFor, type Condition } from "./tools.ts";

const { values } = parseArgs({
  options: {
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" },
    out: { type: "string", default: "e01.jsonl" },
  },
});
const [model] = Object.values(await loadModels());
const jobs: { condition: Condition; index: number; run: number }[] = [];
for (let run = 1; run <= Number(values.repeat); run++)
  for (const condition of Object.keys(CONDITIONS) as Condition[]) for (const index of CASES.keys()) jobs.push({ condition, index, run });
jobs.sort(() => Math.random() - 0.5);
await mkdir(dirname(values.out), { recursive: true });

const total = jobs.length;
async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { condition, index, run } = job;
    const { request, answer } = CASES[index]!;
    const events = createCallModel([model!])({
      instructions: "당신은 TypeScript 저장소에서 일하는 코딩 에이전트입니다. 필요하면 도구를 쓰고, 필요 없으면 바로 답하세요.",
      messages: [{ role: "user", text: request }],
      tools: toolsFor(condition),
      signal: AbortSignal.timeout(120_000),
    });
    for await (const event of events) {
      if (event.type !== "done") continue;
      const call = toolCallsOf(event.message)[0];
      const chosen = call ? idOf(condition, call.name) : "none";
      await appendFile(values.out, JSON.stringify({
        condition, case: index + 1, run, answer, chosen, correct: answer.includes(chosen), arguments: call?.arguments, usage: event.usage,
      }) + "\n");
    }
    if (jobs.length % 50 === 0) console.log(`${total - jobs.length}/${total}`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
