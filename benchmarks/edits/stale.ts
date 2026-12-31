// 모델이 파일을 읽은 뒤에 다른 사람이 그 파일을 고친 상황에서 편집 방식을 비교한다.
// 사용법: bun benchmarks/edits/stale.ts --mode replace --mode hashline --repeat 5 --out stale.jsonl
import { appendFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { loadModels } from "../../mini-harness/src/models.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { EDIT_MODES, type EditMode } from "../../mini-harness/src/tools.ts";

const { values } = parseArgs({
  options: {
    mode: { type: "string", multiple: true, default: ["replace", "patch", "line-number", "line-hash", "hashline"] },
    model: { type: "string" },
    repeat: { type: "string", default: "1" },
    concurrency: { type: "string", default: "2" },
    out: { type: "string", default: "stale.jsonl" },
  },
});
const PATH = "src/client.ts";
const fetcher = (name: string) => `export async function get${name}(id: string) {
  const response = await fetch(\`\${BASE_URL}/${name.toLowerCase()}/\${id}\`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error("요청에 실패했습니다.");
  }
  return response.json();
}
`;
const NAMES = ["User", "Order", "Product", "Review", "Coupon"];
const head = `const BASE_URL = "https://api.example.com";\nconst RETRY = 3;\n\n`;
const file = (names: string[], start = head) => start + names.map(fetcher).join("\n");
const before = file(NAMES);
const swap = (text: string, from: string, to: string) => {
  if (text.split(from).length !== 2) throw new Error(`한 곳이 아닙니다: ${from}`);
  return text.split(from).join(to);
};
const slower = (name: string) => (text: string) => swap(text, fetcher(name), fetcher(name).replace("5000", "10000"));

/** change: 읽은 뒤에 다른 사람이 바꾼 것, fix: 그 위에 요청한 수정까지 더한 올바른 결과 */
const SCENES = [
  {
    name: "위에 줄이 늘어남", request: "RETRY를 3에서 5로 바꿔 주세요.",
    change: (text: string) => `// 외부 API를 부르는 함수 모음\n// 담당: 플랫폼 팀\n${text}`,
    fix: (text: string) => swap(text, "RETRY = 3", "RETRY = 5"),
  },
  {
    // 함수 하나의 길이만큼 밀리면 같은 줄 번호에 똑같이 생긴 다른 함수의 줄이 온다.
    name: "닮은 함수가 끼어듦", request: "getProduct 함수의 제한 시간만 5000에서 10000으로 바꿔 주세요.",
    change: () => file(["Cart", ...NAMES]),
    fix: slower("Product"),
  },
  {
    name: "고칠 줄이 바뀜", request: "getProduct 함수의 제한 시간만 10000으로 바꿔 주세요.",
    change: (text: string) => swap(text, fetcher("Product"), fetcher("Product").replace("5000", "7000")),
    fix: (text: string) => swap(text, "timeout(7000)", "timeout(10000)"),
  },
  {
    name: "상관없는 줄이 바뀜", request: "getProduct 함수의 제한 시간만 5000에서 10000으로 바꿔 주세요.",
    change: (text: string) => swap(text, "RETRY = 3", "RETRY = 4"),
    fix: slower("Product"),
  },
];
// --model을 쓰면 mini-harness/models.json의 이름에서 고른다.
const catalog = await loadModels(values.model && join(import.meta.dir, "../../mini-harness/models.json"));
const model = catalog[values.model ?? Object.keys(catalog)[0]!];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const jobs = Array.from({ length: Number(values.repeat) }, (_, run) => SCENES.flatMap((scene) => values.mode.map((mode) => ({ run: run + 1, scene, mode: mode as EditMode })))).flat();
jobs.sort(() => Math.random() - 0.5);
await mkdir(dirname(values.out), { recursive: true });

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, scene, mode } = job;
    const cwd = await mkdtemp(join(tmpdir(), "stale-"));
    await Bun.write(join(cwd, PATH), before);
    const expected = scene.fix(scene.change(before));
    let changed = false;
    let misplaced = false;
    // 모델의 첫 수정이 실행되기 직전에 파일을 바꾼다.
    const tools = EDIT_MODES[mode]().map((tool) => tool.tier !== "write" ? tool : {
      ...tool,
      async execute(args: unknown, context: { cwd: string; signal: AbortSignal }) {
        if (!changed) await Bun.write(join(cwd, PATH), scene.change(before));
        changed = true;
        const output = await tool.execute(args, context);
        // 도구가 받아들인 수정이 올바른 결과와 다르면 엉뚱한 곳이 바뀐 적이 있는 것이다.
        misplaced ||= (await Bun.file(join(cwd, PATH)).text()) !== expected;
        return output;
      },
    });
    const agent = new Agent({
      instructions: "당신은 코드를 고치는 에이전트입니다. 파일을 읽고 요청한 것만 정확히 고치세요. 끝나면 짧게 답하세요.",
      tools: new ToolRuntime(tools, { cwd }), callModel: createCallModel([model!]), limits: { modelCalls: 15 },
    });
    const steps: { name: string; failed: boolean; arguments: string; output: string }[] = [];
    agent.subscribe((event) => { if (event.type === "tool") steps.push({ name: event.name, failed: event.failed, arguments: event.arguments, output: event.output }); });
    const { stop, usage, modelCalls, answer } = await agent.prompt(`${PATH}를 고쳐 주세요. ${scene.request}`, AbortSignal.timeout(180_000));
    const result = await Bun.file(join(cwd, PATH)).text();
    const exact = result === expected;
    await appendFile(values.out, JSON.stringify({ mode, model: model!.id, scene: scene.name, run, exact, misplaced, stop, modelCalls, usage, steps, answer, result: exact ? undefined : result }) + "\n");
    console.log(`${exact ? "일치" : "다름"}${misplaced ? "(잘못 고친 적 있음)" : ""}  ${mode}  ${scene.name}  ${steps.map(({ name, failed }) => (name === "read_file" ? "읽기" : failed ? "거절" : "수정")).join("→")}`);
    await rm(cwd, { recursive: true, force: true });
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
