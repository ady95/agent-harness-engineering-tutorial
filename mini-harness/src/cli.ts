// 사용법: bun src/cli.ts [선택 사항] "요청"
//   --cwd 작업폴더   --models models.json   --model 이름,대체모델   --chat   --json
//   --approval read|write|all (묻지 않고 실행할 범위. 기본값 write)
//   --edit replace|hashline|patch|write|line-hash|line-number (파일을 고치는 방법. 기본값 replace)
//   --code lsp,ast (코드의 의미와 구조를 다루는 도구. lsp는 프로젝트에 설치된 언어 서버를 실행한다)
//   --no-rules (프로젝트의 AGENTS.md와 .agents/rules를 읽지 않는다. 믿을 수 없는 저장소에서 쓴다)
//   --show-prompt (모델을 부르지 않고 시스템 프롬프트만 보여 준다)
//   --pass-env 이름,이름 (비밀로 보이는 환경 변수 가운데 명령에 넘길 것)
//   --context-budget 100000 (한 번에 보낼 입력 토큰. 넘치면 오래된 도구 결과부터 치운다)
//   --no-compact (치워도 모자랄 때 앞의 대화를 요약하지 않고 멈춘다)
//   --max-steps 40   --max-tokens 200000   --max-cost 0.5   --timeout 300
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { Agent, type RunResult } from "./agent.ts";
import { astTools } from "./ast-tools.ts";
import { createCallModel } from "./call-model.ts";
import { CodeIntel } from "./code-intel.ts";
import { createCodeTools, withDiagnostics } from "./code-tools.ts";
import { Compactor } from "./compactor.ts";
import { ContextBuilder, table, totalOf } from "./context-builder.ts";
import { buildInstructions } from "./instructions.ts";
import { costOf, loadModels } from "./models.ts";
import { ProcessTable } from "./process-table.ts";
import { ProjectRules, withFileRules } from "./project-rules.ts";
import { ToolRuntime, withApproval, type ApprovalMode, type Approve } from "./tool-runtime.ts";
import { EDIT_MODES, toolsFor, type EditMode } from "./tools.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    cwd: { type: "string", default: "." },
    models: { type: "string" },
    model: { type: "string" },
    chat: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    approval: { type: "string", default: "write" },
    edit: { type: "string", default: "replace" },
    code: { type: "string", default: "" },
    "no-rules": { type: "boolean", default: false },
    "show-prompt": { type: "boolean", default: false },
    "pass-env": { type: "string", default: "" },
    "context-budget": { type: "string", default: "100000" },
    "no-compact": { type: "boolean", default: false },
    "max-steps": { type: "string", default: "40" },
    "max-tokens": { type: "string" },
    "max-cost": { type: "string" },
    timeout: { type: "string", default: "300" },
  },
});
const request = positionals.join(" ");
if (!request && !values.chat && !values["show-prompt"]) {
  console.error('사용법: bun src/cli.ts [--cwd 작업폴더] [--chat] "요청"');
  process.exit(2);
}

const catalog = await loadModels(values.models);
const models = (values.model?.split(",") ?? Object.keys(catalog).slice(0, 1)).map((name) => {
  const model = catalog[name];
  if (!model) throw new Error(`모르는 모델입니다: ${name} (사용 가능: ${Object.keys(catalog).join(", ")})`);
  return model;
});
if (values["max-cost"] && models.some((model) => !model.price)) throw new Error("--max-cost를 쓰려면 모델 정보에 price가 필요합니다.");

const oneLine = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

if (!["read", "write", "all"].includes(values.approval)) throw new Error("--approval은 read, write, all 가운데 하나입니다.");
if (!Object.hasOwn(EDIT_MODES, values.edit)) throw new Error(`--edit은 ${Object.keys(EDIT_MODES).join(", ")} 가운데 하나입니다.`);

// 터미널에서 한 줄을 기다리는 곳은 한 군데다. 승인을 묻는 동안에는 그 줄이 대답이 된다.
const interactive = values.chat || (process.stdin.isTTY && !values.json);
const lines = interactive ? createInterface({ input: process.stdin, output: process.stdout, prompt: "> " }) : undefined;
let answer: ((line: string) => void) | undefined;
/** 화면을 속일 수 있는 제어 문자를 지운다. 줄바꿈은 남긴다. */
const visible = (text: string) => text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "?");
const always = new Set<string>();
const approve: Approve = async ({ tool, args }, signal) => {
  const { command, directory } = args as { command?: string; directory?: string };
  const what = command === undefined ? oneLine(JSON.stringify(args), 100) : `(폴더 ${directory})\n  ${visible(command)}\n`;
  const key = JSON.stringify([tool.name, command ?? args, directory]);
  if (always.has(key)) return true;
  if (!lines) throw new Error("허락을 물어볼 화면이 없어 실행하지 않았습니다. 이 도구 없이 할 수 있는 데까지만 하고, 확인하지 못한 것을 알려 주세요.");
  process.stdout.write(`허락  ${tool.name} ${what} 실행할까요? (y 예 / a 같은 명령은 계속 허락 / n 아니요) `);
  const line = await new Promise<string>((resolve, reject) => {
    answer = resolve;
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }).finally(() => { answer = undefined; });
  if (line === "a") always.add(key);
  return line === "y" || line === "a";
};

// 어떻게 끝나든 시작한 프로세스를 남기지 않는다.
const processes = new ProcessTable({ passEnv: values["pass-env"].split(",") });
process.on("exit", () => processes.dispose());
for (const signal of ["SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1));

const cwd = resolve(values.cwd);
const code = values.code.split(",").filter(Boolean);
if (code.some((name) => !["lsp", "ast"].includes(name))) throw new Error("--code는 lsp, ast 가운데에서 고릅니다.");
const intel = code.includes("lsp") ? new CodeIntel(cwd) : undefined;
process.on("exit", () => intel?.dispose());
let tools = [...toolsFor(values.edit as EditMode, processes), ...(code.includes("ast") ? astTools : [])];
if (intel) tools = withDiagnostics([...tools, ...createCodeTools(intel)], intel);

const rules = values["no-rules"] ? undefined : await ProjectRules.load(cwd);
if (rules) tools = withFileRules(tools, rules);
const budget = Number(values["context-budget"]);
if (!(budget > 0)) throw new Error("--context-budget은 0보다 큰 수입니다.");
const context = new ContextBuilder({ budget, enough: values["no-compact"] ? 1 : 0.8 });
const compactor = values["no-compact"] ? undefined : new Compactor({
  budget, context,
  onCompact: ({ before, after, messages }) => { if (!values.json) console.log(`압축  메시지 ${messages}개를 요약했습니다. 약 ${before.toLocaleString()} → ${after.toLocaleString()}토큰`); },
});
tools.push(context.tool);
const instructions = buildInstructions({ tools: tools.map(({ name }) => name), cwd, rules: rules?.always });
if (values["show-prompt"]) {
  console.log(instructions);
  process.exit(0);
}
if (!values.json) for (const { path, text } of rules?.always ?? []) console.log(`지침  ${visible(path)} (${text.length.toLocaleString()}자)`);

const agent = new Agent({
  instructions,
  context: compactor ?? context,
  tools: new ToolRuntime(tools.map((tool) => withApproval(tool, values.approval as ApprovalMode, approve)), { cwd }),
  callModel: createCallModel(models),
  limits: {
    modelCalls: Number(values["max-steps"]),
    tokens: values["max-tokens"] ? Number(values["max-tokens"]) : undefined,
    costUsd: values["max-cost"] ? Number(values["max-cost"]) : undefined,
  },
  costOf: (id, usage) => costOf(models.find((model) => model.id === id)!, usage) ?? 0,
});
const timeout = () => AbortSignal.timeout(Number(values.timeout) * 1000);

if (values.json) {
  const result = await agent.prompt(request, timeout());
  console.log(JSON.stringify({ ...result, context: { spent: context.spent, last: context.last, trims: context.trims, removed: context.removed, compactions: compactor?.history ?? [] } }));
  process.exit(result.stop === "done" ? 0 : 1);
}

agent.subscribe((event) => {
  if (event.type === "text") process.stdout.write(event.delta);
  if (event.type === "message" && event.message.role === "assistant" && event.message.content.some((part) => part.type === "text")) process.stdout.write("\n");
  if (event.type === "message" && event.message.role === "user") console.log(`${event.message.source === "harness" ? "알림" : "요청"}  ${oneLine(event.message.text, 80)}`);
  if (event.type === "retry") console.log(`\n다시 시도  ${event.model}, ${event.waitMs / 1000}초 뒤 (${oneLine(event.reason, 60)})`);
  if (event.type === "tool")
    console.log(`${event.failed ? "실패" : "도구"}  ${event.name} ${oneLine(event.arguments, 60)}  →  ${oneLine(event.output, 50)}`);
  if (event.type === "end") printResult(event.result);
});

function printResult(result: RunResult) {
  if (result.stop !== "done") console.log(`\n끝내지 못했습니다: ${result.error}`);
  console.log(`\n모델 호출 ${result.modelCalls}번, 다시 시도 ${result.retries}번`);
  for (const [id, usage] of Object.entries(result.usageByModel)) {
    const cost = costOf(models.find((model) => model.id === id)!, usage);
    console.log(`${id}  입력 ${usage.input.toLocaleString()}토큰(캐시 ${usage.cachedInput.toLocaleString()}), 출력 ${usage.output.toLocaleString()}토큰${cost === undefined ? "" : `, 약 $${cost.toFixed(4)}`}`);
  }
}

// Ctrl+C: 실행 중이면 작업만 멈추고, 쉬고 있으면 프로그램을 끝낸다.
const interrupt = () => (agent.state === "idle" ? process.exit(0) : agent.abort());

lines?.on("SIGINT", interrupt);
process.on("SIGINT", interrupt);
lines?.on("line", (line) => {
  if (answer) answer(line.trim().toLowerCase());
  else if (values.chat) handleLine(line.trim());
});
let handleLine = (_text: string) => {};

if (!values.chat) {
  const result = await agent.prompt(request, timeout());
  lines?.close();
  process.exitCode = result.stop === "done" ? 0 : 1;
} else {
  const prompt = () => lines!.prompt();
  console.log("실행 중에 입력하면 지시를 더하고, Ctrl+C를 누르면 멈춥니다. /continue는 이어서 하기, /context는 토큰이 쓰인 곳 보기, /compact는 앞의 대화 요약하기, /exit는 끝내기입니다.");
  const start = async (run: () => Promise<RunResult>) => {
    try { await run(); } catch (error) { console.log(error instanceof Error ? error.message : error); }
    prompt();
  };
  let running = request ? start(() => agent.prompt(request, timeout())) : Promise.resolve(prompt());
  handleLine = (text) => {
    if (text === "/exit") process.exit(0);
    if (!text) return;
    if (text === "/compact") {
      compactor?.ask();
      console.log(compactor ? "대기  다음에 모델을 부르기 전에 요약합니다." : "--no-compact로 시작해 요약할 수 없습니다.");
      if (agent.state === "idle") prompt();
      return;
    }
    if (text === "/context") {
      if (!context.last) console.log("아직 모델을 부르지 않았습니다.");
      else console.log(`마지막 요청 약 ${totalOf(context.last).toLocaleString()}토큰 (예산 ${budget.toLocaleString()}), 치운 결과 ${context.removed}개\n${table(context.last)}`);
      if (agent.state === "idle") prompt();
      return;
    }
    if (agent.state !== "idle") {
      agent.steer(text);
      console.log("대기  다음 판단 전에 전달합니다.");
    } else running = start(() => (text === "/continue" ? agent.resume(timeout()) : agent.prompt(text, timeout())));
  };
  lines!.on("close", async () => { await running; process.exit(0); });
}
