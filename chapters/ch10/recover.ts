// 모델이 읽은 뒤에 다른 사람이 파일을 바꾼 상황을 만들고, 오류 안내에 따라 어떻게 회복하는지 비교한다.
// 사용법: bun chapters/ch10/recover.ts [--repeat 5] [--out recover.jsonl]
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { editFile } from "../../mini-harness/src/edit-file.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime, type Tool } from "../../mini-harness/src/tool-runtime.ts";
import { readFile } from "../../mini-harness/src/read-file.ts";

const { values } = parseArgs({ options: { style: { type: "string", multiple: true }, repeat: { type: "string", default: "1" }, concurrency: { type: "string", default: "2" }, out: { type: "string", default: "recover.jsonl" } } });
const PATH = "src/steps.ts";
const step = (index: number) => `/** ${index}단계의 요금을 구한다. */
export function step${index}(amount: number): number {
  const rate = 0.${10 + index};
  if (amount > ${index}000) {
    return Math.round(amount * rate);
  }
  return ${index}00;
}
`;
const before = Array.from({ length: 30 }, (_, index) => step(index + 1)).join("\n");
const swap = (text: string, from: string, to: string) => {
  if (text.split(from).length !== 2) throw new Error(`한 곳이 아닙니다: ${from}`);
  return text.split(from).join(to);
};

/** change: 읽은 뒤에 다른 사람이 바꾼 것, fix: 그 위에 요청한 수정까지 더한 올바른 결과 */
const SCENES = [
  {
    name: "들여쓰기가 바뀜", request: "step17에서 amount가 17000보다 클 때 Math.round 대신 Math.floor를 쓰도록 고쳐 주세요.",
    change: (text: string) => text.replace(/^( +)/gm, "$1$1"),
    fix: (text: string) => swap(text, step(17).replace(/^( +)/gm, "$1$1"), step(17).replace(/^( +)/gm, "$1$1").replace("Math.round", "Math.floor")),
  },
  {
    name: "변수 이름이 바뀜", request: "step17에서 amount가 17000보다 클 때 Math.round 대신 Math.floor를 쓰도록 고쳐 주세요.",
    change: (text: string) => swap(text, step(17), step(17).replaceAll("rate", "feeRate")),
    fix: (text: string) => swap(text, "return Math.round(amount * feeRate);", "return Math.floor(amount * feeRate);"),
  },
  {
    name: "값이 바뀜", request: "step17의 rate를 0.5로 바꿔 주세요.",
    change: (text: string) => swap(text, "const rate = 0.27;", "const rate = 0.29; // 12월 인상"),
    fix: (text: string) => swap(text, "const rate = 0.29; // 12월 인상", "const rate = 0.5; // 12월 인상"),
  },
];
const STYLES = { "자세한 안내": undefined, "이유만 알림": "old_text를 찾을 수 없습니다.", "실패만 알림": "수정하지 못했습니다." } as const;
type Style = keyof typeof STYLES;
const [model] = Object.values(await loadModels());
const styles = (values.style ?? Object.keys(STYLES)) as Style[];
const jobs = Array.from({ length: Number(values.repeat) }, (_, run) => SCENES.flatMap((scene) => styles.map((style) => ({ run: run + 1, scene, style })))).flat();
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, scene, style } = job;
    const cwd = await mkdtemp(join(tmpdir(), "recover-"));
    await Bun.write(join(cwd, PATH), before);
    let changed = false;
    const edit: Tool = {
      ...editFile,
      async execute(args, context) {
        if (!changed) await Bun.write(join(cwd, PATH), scene.change(before));
        changed = true;
        try {
          return await editFile.execute(args, context);
        } catch (error) {
          throw STYLES[style] ? new Error(STYLES[style]) : error;
        }
      },
    };
    const agent = new Agent({
      instructions: "당신은 코드를 고치는 에이전트입니다. 파일을 읽고 요청한 것만 정확히 고치세요. 끝나면 짧게 답하세요.",
      tools: new ToolRuntime([readFile, edit], { cwd }), callModel: createCallModel([model!]), limits: { modelCalls: 15 },
    });
    const steps: { name: string; failed: boolean; arguments: string; output: string }[] = [];
    agent.subscribe((event) => { if (event.type === "tool") steps.push({ name: event.name, failed: event.failed, arguments: event.arguments, output: event.name === "read_file" ? "" : event.output }); });
    const { stop, usage, modelCalls, answer } = await agent.prompt(`${PATH}를 고쳐 주세요. ${scene.request}`, AbortSignal.timeout(180_000));
    const result = await Bun.file(join(cwd, PATH)).text();
    const exact = result === scene.fix(scene.change(before));
    await appendFile(values.out, JSON.stringify({ style, scene: scene.name, run, exact, stop, modelCalls, usage, steps, answer }) + "\n");
    console.log(`${exact ? "일치" : "다름"}  ${style}  ${scene.name}  ${steps.map(({ name, failed }) => (name === "read_file" ? "읽기" : failed ? "실패" : "수정")).join("→")}  입력 ${usage.input}`);
    await rm(cwd, { recursive: true, force: true });
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
