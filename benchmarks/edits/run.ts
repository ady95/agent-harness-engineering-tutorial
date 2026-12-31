// 편집 방식만 바꾸어 파일을 정확히 고치는지 잰다.
// 사용법: bun benchmarks/edits/run.ts --mode replace --mode patch --mode write --repeat 3 --out edits.jsonl
//   --cases basic|long|all (basic은 10장의 12개, long은 11장에서 더한 4개)
//   --mode omp-sloppy, omp-hashline, omp-replace (Oh My Pi. Docker가 필요하다)
import { appendFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { EDIT_MODES, type EditMode } from "../../mini-harness/src/tools.ts";
import { runOmp } from "../harnesses/omp.ts";
import { CASES, LONG_CASES } from "./cases.ts";

const { values } = parseArgs({
  options: {
    mode: { type: "string", multiple: true, default: ["write", "replace", "patch"] },
    cases: { type: "string", default: "basic" },
    model: { type: "string" },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" },
    out: { type: "string", default: "edits.jsonl" },
  },
});
// --model을 쓰면 mini-harness/models.json의 이름에서 고른다.
const catalog = await loadModels(values.model && join(import.meta.dir, "../../mini-harness/models.json"));
const model = catalog[values.model ?? Object.keys(catalog)[0]!];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const cases = { basic: CASES, long: LONG_CASES, all: [...CASES, ...LONG_CASES] }[values.cases];
if (!cases) throw new Error("--cases는 basic, long, all 가운데 하나입니다.");
for (const mode of values.mode) if (!mode.startsWith("omp-") && !Object.hasOwn(EDIT_MODES, mode)) throw new Error(`모르는 방식입니다: ${mode}`);
const jobs = Array.from({ length: Number(values.repeat) }, (_, run) => cases.flatMap((item) => values.mode.map((mode) => ({ run: run + 1, item, mode })))).flat();
jobs.sort(() => Math.random() - 0.5);
await mkdir(dirname(values.out), { recursive: true });

type Edit = { name: string; failed: boolean; arguments: string; output: string };

async function editWithMini(mode: string, cwd: string, prompt: string) {
  const agent = new Agent({
    instructions: "당신은 코드를 고치는 에이전트입니다. 파일을 읽고 요청한 것만 정확히 고치세요. 끝나면 짧게 답하세요.",
    tools: new ToolRuntime(EDIT_MODES[mode as EditMode](), { cwd }),
    callModel: createCallModel([model!]),
    limits: { modelCalls: 12 },
  });
  const edits: Edit[] = [];
  agent.subscribe((event) => {
    if (event.type === "tool" && event.name !== "read_file") edits.push({ name: event.name, failed: event.failed, arguments: event.arguments, output: event.output });
  });
  return { ...(await agent.prompt(prompt, AbortSignal.timeout(180_000))), edits };
}

/** OMP는 자기 시스템 프롬프트와 도구를 모두 쓴다. 편집 방식만 고정한다. */
async function editWithOmp(mode: string, cwd: string, prompt: string) {
  const { result, tools } = await runOmp({ prompt: `${prompt} 끝나면 짧게 답하세요.`, dir: cwd, timeoutSec: 180, model: model!.id, env: { PI_EDIT_VARIANT: mode.slice(4) } });
  return { stop: result.error ?? "done", usage: result.usage, modelCalls: result.modelCalls, edits: tools.filter(({ name }) => name !== "read" && name !== "grep" && name !== "glob") };
}

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, item, mode } = job;
    const cwd = await mkdtemp(join(tmpdir(), "edit-"));
    await Bun.write(join(cwd, item.path), item.before);
    const started = performance.now();
    const { stop, usage, modelCalls, edits } = await (mode.startsWith("omp-") ? editWithOmp : editWithMini)(mode, cwd, `${item.path}를 고쳐 주세요. ${item.request}`);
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
