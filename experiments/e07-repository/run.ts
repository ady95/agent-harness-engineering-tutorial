// 실험 E07: 저장소의 문서와 자동 검사가 결과를 바꾸는가. 실행 방법은 최상위 README의 18장을 본다.
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { buildInstructions } from "../../mini-harness/src/instructions.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import { ProjectRules, withFileRules } from "../../mini-harness/src/project-rules.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { codingTools } from "../../mini-harness/src/tools.ts";
import { CONDITIONS, type Condition, createRepository, gradeRepository } from "./repository.ts";
import { TASKS } from "./tasks.ts";

if (!(await Bun.file("/.dockerenv").exists())) throw new Error("모델이 만든 코드를 실행하므로 컨테이너 안에서만 실행합니다. 최상위 README의 18장 명령을 쓰세요.");
const { values } = parseArgs({ options: {
  model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, concurrency: { type: "string", default: "2" },
  condition: { type: "string", multiple: true }, task: { type: "string", multiple: true }, out: { type: "string", default: "e07.jsonl" },
} });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const callModel = createCallModel([model]);
const jobs = [...Array(Number(values.repeat)).keys()].flatMap((run) => TASKS.filter(({ name }) => values.task?.includes(name) ?? true).flatMap((task) => ((values.condition ?? CONDITIONS) as Condition[]).map((condition) => ({ run: run + 1, task, condition }))));
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { run, task, condition } = job;
    const root = await mkdtemp(join(tmpdir(), "e07-"));
    const cwd = join(root, "shop-api");
    await createRepository(cwd, condition);
    const rules = await ProjectRules.load(cwd);
    const tools = withFileRules([...codingTools], rules);
    const agent = new Agent({ instructions: buildInstructions({ tools: tools.map(({ name }) => name), cwd, rules: rules.always }), tools: new ToolRuntime(tools, { cwd }), callModel, limits: { modelCalls: 60 } });
    const calls: string[] = [];
    const checks: boolean[] = [];
    agent.subscribe((event) => {
      if (event.type !== "tool") return;
      calls.push(`${event.failed ? "실패 " : ""}${event.name} ${event.arguments.slice(0, 300)}`);
      if (event.name === "run_command" && /run check|tools\/check/.test(event.arguments)) checks.push(event.output.includes("규칙을 모두 지켰습니다."));
    });
    const started = performance.now();
    const result = await agent.prompt(task.request, AbortSignal.timeout(600_000));
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    const grade = await gradeRepository(cwd, task.name);
    const row = {
      model: model!.id, run, task: task.name, condition, stop: result.stop, error: result.error, ...grade, checks, modelCalls: result.modelCalls, toolCalls: calls.length,
      read: [...new Set(calls.flatMap((call) => call.match(/(?:docs\/[\w./-]+\.md|AGENTS\.md)/g) ?? []))], usage: result.usage, cost: costOf(model!, result.usage), seconds, calls, answer: result.answer.slice(0, 600),
    };
    await appendFile(values.out, JSON.stringify(row).replaceAll(cwd, "/work") + "\n");
    await rm(root, { recursive: true, force: true });
    const missed = (checks: Record<string, boolean>) => Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name).join(", ") || "모두";
    console.log(`${task.name} / ${condition}  동작 ${missed(grade.works)}  규칙 ${missed(grade.rules)}  표 ${grade.docs ?? "-"}  검사 ${checks.map((ok) => (ok ? "통과" : "실패")).join(" ") || "-"}  호출 ${row.modelCalls} $${row.cost!.toFixed(4)} ${seconds}초${grade.error ? `\n${grade.error}` : ""}`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
