// 사용법: bun src/long.ts --plan plan.json [선택 사항]
//   계획의 할 일을 하나씩, 저마다 새 세션으로 끝낸다. 멈췄으면 같은 명령을 다시 실행한다.
//   --cwd 저장소   --models models.json   --model 이름,대체모델   --approval write|all (기본값 write. 물어볼 사람이 없으므로 나머지는 거절된다)
//   --status (계획과 쓴 돈만 보여 준다)   --answer 할일id "대답"
//   --attempts 3 (한 가지 일을 몇 번까지)   --max-sessions 20   --max-cost 3 (전체. 이전에 쓴 것도 더한다)
//   --session-steps 60   --session-timeout 900   --max-fixes 3   --context-budget 100000
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "./agent.ts";
import { createCallModel } from "./call-model.ts";
import { Compactor } from "./compactor.ts";
import { ContextBuilder } from "./context-builder.ts";
import { buildInstructions } from "./instructions.ts";
import { LongRun, type SessionEnd, type SessionInput } from "./long-run.ts";
import { costOf, loadModels } from "./models.ts";
import { showTasks } from "./plan.ts";
import { ProcessTable } from "./process-table.ts";
import { ProjectRules, withFileRules } from "./project-rules.ts";
import type { CallModel } from "./provider.ts";
import { Session } from "./session.ts";
import { ToolRuntime, withApproval, type ApprovalMode } from "./tool-runtime.ts";
import { toolsFor } from "./tools.ts";
import { Verifier } from "./verifier.ts";
import { WorkTree } from "./work-tree.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    plan: { type: "string", default: "plan.json" }, cwd: { type: "string", default: "." }, models: { type: "string" }, model: { type: "string" },
    approval: { type: "string", default: "write" }, status: { type: "boolean", default: false }, answer: { type: "string" },
    attempts: { type: "string", default: "3" }, "max-sessions": { type: "string", default: "20" }, "max-cost": { type: "string", default: "3" },
    "session-steps": { type: "string", default: "60" }, "session-timeout": { type: "string", default: "900" }, "max-fixes": { type: "string", default: "3" }, "context-budget": { type: "string", default: "100000" },
  },
});
if (!["write", "all"].includes(values.approval)) throw new Error("--approval은 write, all 가운데 하나입니다.");

const budget = Number(values["context-budget"]);
if (!(budget > 0)) throw new Error("--context-budget은 0보다 큰 수입니다.");

const cwd = resolve(values.cwd);
const run = await LongRun.open(resolve(cwd, values.plan), new WorkTree(cwd));
if (values.answer) {
  run.answer(values.answer, positionals.join(" "));
  console.log("대답을 적었습니다. 다시 실행하면 그 일부터 합니다.");
}
if (values.answer || values.status) {
  console.log(`${showTasks(run.plan)}\n지금까지 $${run.spent.toFixed(4)}`);
  process.exit(0);
}

const catalog = await loadModels(values.models);
const models = (values.model?.split(",") ?? Object.keys(catalog).slice(0, 1)).map((name) => catalog[name] ?? (() => { throw new Error(`모르는 모델입니다: ${name}`); })());
if (models.some(({ price }) => !price)) throw new Error("오래 실행하려면 비용을 셀 수 있어야 합니다. 모델 정보에 price를 적어 주세요.");
const callModel = createCallModel(models);
const processes = new ProcessTable();
process.on("exit", () => processes.dispose());
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop.abort(new Error("사용자가 멈췄습니다.")));

const createVerifier = (checks: string[]) => new Verifier({ cwd, processes, checks: checks.map((command) => ({ name: command, command })), maxFixes: Number(values["max-fixes"]), protect: true });
const oneLine = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

/** 할 일 하나를 새 대화로 한다. */
async function work({ request, checks, tools: handover, signal, spend }: SessionInput): Promise<SessionEnd> {
  const metered: CallModel = async function* (modelRequest) {
    for await (const event of callModel(modelRequest)) {
      if (event.type === "done") spend(costOf(models.find(({ id }) => id === event.message.model)!, event.usage) ?? 0);
      yield event;
    }
  };
  const rules = await ProjectRules.load(cwd);
  const context = new ContextBuilder({ budget, enough: 0.8 });
  const session = Session.create(cwd);
  const tools = [...withFileRules(toolsFor("replace", processes), rules), context.tool, ...handover]
    .map((tool) => withApproval(tool, values.approval as ApprovalMode, async () => { throw new Error("혼자 일하는 중이라 허락을 물을 수 없습니다. 이 도구 없이 하세요."); }));
  const agent = new Agent({
    instructions: buildInstructions({ tools: tools.map(({ name }) => name), cwd, rules: rules.always }),
    tools: new ToolRuntime(tools, { cwd }), callModel: metered, verifier: createVerifier(checks),
    context: new Compactor({ budget, context, onCompact: ({ state }) => session.add({ type: "compaction", state }) }),
    limits: { modelCalls: Number(values["session-steps"]) },
  });
  agent.subscribe((event) => {
    if (event.type === "message") session.add({ type: "message", message: event.message });
    if (event.type === "tool") console.log(`  ${event.failed ? "실패" : "도구"}  ${event.name} ${oneLine(event.arguments, 70)}`);
    if (event.type === "verify") console.log(`  검사  ${event.verdict.results.map(({ name, passed }) => `${passed ? "통과" : "실패"} ${name}`).join(", ") || "바뀐 것 없음"}`);
  });
  const timeout = AbortSignal.timeout(Number(values["session-timeout"]) * 1000);
  const result = await agent.prompt(request, AbortSignal.any([signal, timeout]));
  session.close();
  for (const entry of processes.running()) await processes.stop(entry);
  const failures = (result.verdict?.results ?? []).flatMap(({ name, passed, failures }) => (passed ? [] : failures.length > 0 ? failures.map(({ key }) => key) : [name]));
  const end = result.stop === "done" ? "done" : result.stop === "error" ? "error" : result.stop === "aborted" && !timeout.aborted ? "aborted" : "unfinished";
  const gaveUp = result.stop === "unverified" && result.verdict?.untouched ? result.answer.trim().slice(0, 1000) : "";
  return { stop: end, reason: result.error ?? "", failures: end === "done" ? [] : failures, gaveUp: gaveUp || undefined };
}

const outcome = await run.run({
  work,
  async check(checks) {
    const verifier = createVerifier(checks);
    await verifier.begin(stop.signal);
    return ["pass", "unchanged"].includes((await verifier.verify(stop.signal)).status);
  },
  maxAttempts: Number(values.attempts), maxSessions: Number(values["max-sessions"]), maxCost: Number(values["max-cost"]), signal: stop.signal,
  report(event) {
    if (event.type === "recover") console.log(`복구  ${event.task}: ${event.text}`);
    if (event.type === "start") console.log(`세션 ${event.session}  ${event.task.id} ${event.task.title}${event.task.attempts > 0 ? ` (${event.task.attempts + 1}번째)` : ""}`);
    if (event.type === "finish") console.log(`${{ done: "끝냄", unfinished: "못 끝냄", asked: "질문", error: "오류", aborted: "멈춤" }[event.stop]}  ${event.task.id}  $${event.cost.toFixed(4)}${event.reason ? `  ${event.reason}` : ""}`);
  },
});
console.log(`\n${outcome.reason}\n세션 ${outcome.sessions}번, 지금까지 $${outcome.spent.toFixed(4)}`);
if (outcome.stop !== "done") console.log("같은 명령을 다시 실행하면 이어서 합니다.");
process.exit(outcome.stop === "done" ? 0 : 1);
