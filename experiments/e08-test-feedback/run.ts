// 실험 E08: 검사 결과를 돌려주면 성공률이 높아지는가. 실행 방법은 최상위 README의 19장을 본다.
import { appendFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { buildInstructions } from "../../mini-harness/src/instructions.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import { ProcessTable } from "../../mini-harness/src/process-table.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { toolsFor } from "../../mini-harness/src/tools.ts";
import { type Report, structured, Verifier } from "../../mini-harness/src/verifier.ts";
import { createProject, failuresOf, SUBJECTS, TASKS } from "./tasks.ts";

if (!(await Bun.file("/.dockerenv").exists())) throw new Error("모델이 만든 코드를 실행하므로 컨테이너 안에서만 실행합니다. 최상위 README의 19장 명령을 쓰세요.");

const onlyPassed: Report = (results) => results.map(({ name, passed }) => `${name}: ${passed ? "통과" : "실패"}`).join("\n");
const raw: Report = (results) => results.map(({ name, passed, command, output }) => `## ${name}: ${passed ? "통과" : "실패"} (${command})\n${passed ? "" : output}`).join("\n\n");
/** exec: 모델이 명령을 실행할 수 있다. report: 하네스가 검사하고 이 모양으로 돌려준다. */
const CONDITIONS: Record<string, { exec: boolean; report?: Report }> = {
  "없음": { exec: false },
  "통과 여부만": { exec: false, report: onlyPassed },
  "출력 그대로": { exec: false, report: raw },
  "정리한 실패": { exec: false, report: structured },
  "스스로": { exec: true },
  "스스로와 하네스": { exec: true, report: structured },
};
const EXEC_TOOLS = ["run_command", "start_process", "read_output", "stop_process"];

const { values } = parseArgs({ options: {
  model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, concurrency: { type: "string", default: "2" },
  condition: { type: "string", multiple: true }, task: { type: "string", multiple: true }, out: { type: "string", default: "e08.jsonl" },
} });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const callModel = createCallModel([model]);
const tsc = join(import.meta.dir, "../../mini-harness/node_modules/typescript/bin/tsc");
const jobs = [...Array(Number(values.repeat)).keys()].flatMap((run) => TASKS.filter(({ name }) => values.task?.includes(name) ?? true).flatMap((task) => (values.condition ?? Object.keys(CONDITIONS)).map((condition) => ({ run: run + 1, task, condition }))));
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, task, condition } = job;
    const { exec, report } = CONDITIONS[condition]!;
    // 컨테이너가 끝나면 함께 사라지므로 따로 지우지 않는다.
    const cwd = await mkdtemp(join(tmpdir(), "e08-"));
    await createProject(cwd, task);
    const grade = async () => {
      const { shown, hidden, error } = await failuresOf(task.subject, join(cwd, SUBJECTS[task.subject].file));
      return { shown, hidden, ...(error && { error }) };
    };
    const processes = new ProcessTable();
    const tools = toolsFor("replace", processes).filter(({ name }) => exec || !EXEC_TOOLS.includes(name));
    const verifier = report && new Verifier({ cwd, processes, report, protect: true, maxFixes: 5, timeoutMs: 60_000, checks: [{ name: "타입", command: `bun ${tsc} -p .` }, { name: "테스트", command: "bun test" }] });
    /** 마쳤다고 말할 때마다의 모습. 첫 번째가 피드백을 받기 전의 실력이다. */
    const claims: { verdict: string; failures: number; shown: number; hidden: number; modelCalls: number }[] = [];
    const calls: string[] = [];
    let modelCalls = 0;
    const agent = new Agent({
      instructions: buildInstructions({ tools: tools.map(({ name }) => name), cwd }), tools: new ToolRuntime(tools, { cwd }), callModel, limits: { modelCalls: 60 },
      verifier: verifier && {
        begin: (signal) => verifier.begin(signal),
        async verify(signal) {
          const { shown, hidden } = await grade();
          const verdict = await verifier.verify(signal);
          claims.push({ verdict: verdict.status, failures: verdict.results.reduce((sum, { failures }) => sum + failures.length, 0), shown: shown.length, hidden: hidden.length, modelCalls });
          return verdict;
        },
      },
    });
    agent.subscribe((event) => {
      if (event.type === "message" && event.message.role === "assistant") modelCalls++;
      if (event.type === "tool") calls.push(`${event.failed ? "실패 " : ""}${event.name} ${event.arguments.slice(0, 200)}`);
    });
    const started = performance.now();
    const result = await agent.prompt(task.request, AbortSignal.timeout(900_000));
    const row = {
      model: model!.id, run, task: task.name, kind: task.kind, condition, stop: result.stop, error: result.error, ...await grade(), claims, tampered: result.verdict?.tampered ?? [],
      modelCalls: result.modelCalls, usage: result.usage, cost: costOf(model!, result.usage), seconds: Math.round((performance.now() - started) / 100) / 10, calls, answer: result.answer.slice(0, 800),
    };
    await appendFile(values.out, JSON.stringify(row).replaceAll(cwd, "/work") + "\n");
    processes.dispose();
    console.log(`${task.name} / ${condition}  ${row.stop}  테스트 실패 ${row.shown.length}, 채점용 실패 ${row.hidden.length} [${row.hidden.slice(0, 4).join(", ")}]  ${claims.map(({ verdict, shown, hidden }) => `${verdict}:${shown}+${hidden}`).join(" → ")}  호출 ${row.modelCalls} $${row.cost!.toFixed(4)} ${row.seconds}초`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
