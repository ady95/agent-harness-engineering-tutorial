// 편집 방식만 바꾸어 파일을 정확히 고치는지 잰다.
// 사용법: bun benchmarks/edits/run.ts --mode replace --mode patch --mode write --repeat 3 --out edits.jsonl
import { appendFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { EDIT_TOOLS, readFile, type EditMode } from "../../mini-harness/src/tools.ts";
import { CASES } from "./cases.ts";

const { values } = parseArgs({
  options: {
    mode: { type: "string", multiple: true, default: Object.keys(EDIT_TOOLS) },
    model: { type: "string" },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" },
    out: { type: "string", default: "edits.jsonl" },
  },
});
const catalog = await loadModels();
const model = catalog[values.model ?? Object.keys(catalog)[0]!];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const jobs = Array.from({ length: Number(values.repeat) }, (_, run) => CASES.flatMap((item) => values.mode.map((mode) => ({ run: run + 1, item, mode: mode as EditMode })))).flat();
jobs.sort(() => Math.random() - 0.5);
await mkdir(dirname(values.out), { recursive: true });

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, item, mode } = job;
    const cwd = await mkdtemp(join(tmpdir(), "edit-"));
    await Bun.write(join(cwd, item.path), item.before);
    const agent = new Agent({
      instructions: "당신은 코드를 고치는 에이전트입니다. 파일을 읽고 요청한 것만 정확히 고치세요. 끝나면 짧게 답하세요.",
      tools: new ToolRuntime([readFile, ...EDIT_TOOLS[mode]], { cwd }),
      callModel: createCallModel([model!]),
      limits: { modelCalls: 12 },
    });
    const edits: { name: string; failed: boolean; arguments: string; output: string }[] = [];
    agent.subscribe((event) => {
      if (event.type === "tool" && event.name !== "read_file") edits.push({ name: event.name, failed: event.failed, arguments: event.arguments, output: event.output });
    });
    const started = performance.now();
    const { stop, usage, modelCalls } = await agent.prompt(`${item.path}를 고쳐 주세요. ${item.request}`, AbortSignal.timeout(180_000));
    const result = await Bun.file(join(cwd, item.path)).text();
    const exact = result === item.after;
    // 끝의 줄바꿈처럼 눈에 띄지 않는 차이를 따로 볼 수 있도록 결과를 남긴다.
    await appendFile(values.out, JSON.stringify({
      mode, model: model!.id, case: item.name, run, exact, stop, seconds: Math.round((performance.now() - started) / 100) / 10,
      usage, modelCalls, edits, result: exact ? undefined : result,
    }) + "\n");
    console.log(`${exact ? "일치" : "다름"}  ${mode}  ${item.name}  수정 ${edits.length}번(실패 ${edits.filter(({ failed }) => failed).length})  출력 ${usage.output}`);
    await rm(cwd, { recursive: true, force: true });
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
