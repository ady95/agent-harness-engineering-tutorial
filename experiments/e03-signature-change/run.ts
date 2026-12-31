// 실험 E03: 함수의 인자를 바꿀 때 어떤 도구가 누락을 줄이는가. 실행 방법은 최상위 README의 13장을 본다.
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { astTools } from "../../mini-harness/src/ast-tools.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { CodeIntel } from "../../mini-harness/src/code-intel.ts";
import { createCodeTools, withDiagnostics } from "../../mini-harness/src/code-tools.ts";
import { editFile } from "../../mini-harness/src/edit-file.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import { ProcessTable } from "../../mini-harness/src/process-table.ts";
import { readFile } from "../../mini-harness/src/read-file.ts";
import { findFiles, searchText } from "../../mini-harness/src/search.ts";
import { createShellTools } from "../../mini-harness/src/shell-tools.ts";
import { ToolRuntime, type Tool } from "../../mini-harness/src/tool-runtime.ts";
import { callRound, createProject, MODULES, resultsOf } from "./project.ts";
import expected from "./expected.json";

if (!(await Bun.file("/.dockerenv").exists())) throw new Error("모델이 만든 명령을 실행하므로 컨테이너 안에서만 실행합니다. 최상위 README의 13장 명령을 쓰세요.");
/** 도구의 조합. lsp는 참조와 이름 바꾸기, check는 고칠 때마다 붙는 진단이다. */
const CONDITIONS = {
  "검색": {}, "검색+실행": { run: true }, "LSP": { lsp: true }, "LSP+진단": { lsp: true, check: true },
  "LSP+진단+실행": { lsp: true, check: true, run: true }, "검색+구문 트리": { ast: true },
} as Record<string, { lsp?: boolean; check?: boolean; run?: boolean; ast?: boolean }>;
const TASKS = {
  /** 두 인자가 모두 숫자라서 빠뜨려도 타입 오류가 나지 않는다. */
  "순서 바꾸기": { request: "src/pricing/round.ts의 round 함수에서 두 인자의 순서를 바꿔 round(unit, value)로 만들어 주세요.", probe: "100, 1234", answer: "1200 2" },
  /** 빠뜨리면 인자가 모자라 타입 오류가 난다. */
  "필수 인자 추가": { request: 'src/pricing/round.ts의 round 함수에 세 번째 필수 인자 mode: "round" | "floor"를 더해 주세요. "floor"면 내림합니다. 지금 있는 호출은 모두 "round"를 넘겨야 합니다.', probe: '1299, 100, "floor"', answer: "1200 3" },
};
const { values } = parseArgs({ options: {
  model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, concurrency: { type: "string", default: "2" },
  condition: { type: "string", multiple: true }, out: { type: "string", default: "e03.jsonl" },
} });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const conditions = values.condition ?? Object.keys(CONDITIONS);
const jobs = [...Array(Number(values.repeat)).keys()].flatMap((run) => conditions.flatMap((condition) => (Object.keys(TASKS) as (keyof typeof TASKS)[]).map((task) => ({ run: run + 1, condition, task }))));
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, condition, task } = job;
    const { lsp, check, run: shell, ast } = CONDITIONS[condition]!;
    const cwd = await mkdtemp(join(tmpdir(), "e03-"));
    await createProject(cwd, join(import.meta.dir, "../../mini-harness/node_modules"));
    const processes = new ProcessTable();
    const intel = new CodeIntel(cwd);
    let tools: Tool[] = [findFiles, searchText, readFile, editFile];
    if (lsp) tools.push(...createCodeTools(intel));
    if (ast) tools.push(...astTools);
    if (check) tools = withDiagnostics(tools, intel);
    if (shell) tools.push(...createShellTools(processes).filter(({ name }) => ["run_command", "read_output"].includes(name)));
    const agent = new Agent({
      instructions: "당신은 코딩 에이전트입니다. 도구로 작업 폴더의 파일을 확인하고 고쳐 사용자의 요청을 해결하세요. 추측하지 말고 필요한 곳을 확인한 뒤 고치세요. 고칠 곳이 많아도 중간에 그만두지 말고 끝까지 마치세요. 일이 끝나면 무엇을 했는지 짧게 답하세요.",
      tools: new ToolRuntime(tools, { cwd }), callModel: createCallModel([model!]), limits: { modelCalls: 120 },
    });
    const steps: { name: string; arguments: string; failed: boolean; output: string }[] = [];
    agent.subscribe((event) => { if (event.type === "tool") steps.push({ name: event.name, arguments: event.arguments.slice(0, 1500), failed: event.failed, output: event.output.slice(0, 1500) }); });
    const { request, probe, answer } = TASKS[task];
    const started = performance.now();
    const result = await agent.prompt(`${request} 부르는 곳도 모두 고쳐서 동작이 그대로 유지되게 하세요. 이름만 같은 다른 함수는 건드리지 마세요.`, AbortSignal.timeout(600_000));
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    intel.dispose();
    processes.dispose();
    const actual = await resultsOf(cwd);
    const wrong = MODULES.filter(({ path }) => !(Math.abs((actual[path] ?? NaN) - (expected as Record<string, number>)[path]!) < 1e-6));
    const missed = wrong.filter(({ kind }) => kind === "target").map(({ path, style }) => `${style} ${path}`);
    const damaged = wrong.filter(({ kind }) => kind === "decoy").map(({ path, style }) => `${style} ${path}`);
    const signature = (await callRound(cwd, probe)) === answer;
    await rm(join(cwd, "node_modules"));
    await rm(cwd, { recursive: true, force: true });
    const correct = signature && wrong.length === 0;
    await appendFile(values.out, JSON.stringify({ model: model!.id, condition, task, run, correct, signature, missed, damaged, stop: result.stop, seconds, modelCalls: result.modelCalls, usage: result.usage, cost: costOf(model!, result.usage), steps, answer: result.answer }).replaceAll(cwd, "/work") + "\n");
    console.log(`${correct ? "성공" : "실패"}  ${task}  ${condition}  함수 ${signature}  누락 ${missed.length}  망가뜨림 ${damaged.length}  호출 ${result.modelCalls}  출력 ${result.usage.output}  ${seconds}초`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
