// 자주 바뀌는 글(현재 시각)을 어디에 두느냐에 따라 입력 캐시가 얼마나 맞는지 비교한다.
// 사용법: bun chapters/ch14/cache.ts --model terra --repeat 1 --out cache.jsonl
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { buildInstructions } from "../../mini-harness/src/instructions.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import type { CallModel } from "../../mini-harness/src/provider.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { toolsFor } from "../../mini-harness/src/tools.ts";

const { values } = parseArgs({ options: { model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, out: { type: "string", default: "cache.jsonl" } } });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model]!;
const base = createCallModel([model]);
const now = () => `현재 시각: ${new Date().toISOString()}`;
const VARIANTS: Record<string, { callModel: CallModel; first?: () => string }> = {
  "시각 없음": { callModel: base },
  "지침 맨 앞, 매번": { callModel: (request) => base({ ...request, instructions: `${now()}\n\n${request.instructions}` }) },
  "지침 맨 뒤, 매번": { callModel: (request) => base({ ...request, instructions: `${request.instructions}\n\n${now()}` }) },
  "첫 요청에 한 번": { callModel: base, first: now },
};
const jobs = [...Array(Number(values.repeat)).keys()].flatMap((run) => Object.keys(VARIANTS).map((variant) => ({ run: run + 1, variant }))).sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { callModel, first } = VARIANTS[job.variant]!;
    const cwd = await mkdtemp(join(tmpdir(), "ch14-"));
    // 앞의 파일을 읽어야 다음 파일을 알 수 있어, 모델을 적어도 일곱 번 부른다.
    const names = Array.from({ length: 6 }, () => `${crypto.randomUUID().slice(0, 8)}.txt`);
    for (const [index, name] of names.entries())
      await Bun.write(join(cwd, "notes", name), `${`${index + 1}번째 기록 ${crypto.randomUUID()}\n`.repeat(40)}${names[index + 1] ? `다음 파일: notes/${names[index + 1]}` : `암호: ${names[0]!.slice(0, 4)}`}\n`);
    const tools = toolsFor("replace");
    // 실행마다 다른 글로 시작해, 앞선 실행이 남긴 캐시가 섞이지 않게 한다.
    const instructions = `작업 번호 ${crypto.randomUUID()}\n\n${buildInstructions({ tools: tools.map(({ name }) => name), cwd })}`;
    const agent = new Agent({ instructions, tools: new ToolRuntime(tools.filter(({ tier }) => tier === "read"), { cwd }), callModel });
    const result = await agent.prompt(`${first ? `${first()}\n\n` : ""}notes/${names[0]}부터 읽고, 적힌 다음 파일을 차례로 따라가 마지막에 나오는 암호를 알려 주세요. 파일 이름은 추측하거나 검색하지 마세요.`, AbortSignal.timeout(300_000));
    await rm(cwd, { recursive: true, force: true });
    const row = { model: model.id, ...job, correct: result.answer.includes(names[0]!.slice(0, 4)), stop: result.stop, modelCalls: result.modelCalls, usage: result.usage, cost: costOf(model, result.usage) };
    await appendFile(values.out, JSON.stringify(row) + "\n");
    console.log(`${job.variant}  ${row.correct ? "성공" : "실패"}  호출 ${row.modelCalls}  입력 ${row.usage.input}  캐시 ${row.usage.cachedInput} (${Math.round(row.usage.cachedInput / row.usage.input * 100)}%)`);
  }
}
await Promise.all([worker(), worker()]);
