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
//   --continue (이 폴더에서 마지막에 하던 세션을 잇는다)   --resume 세션번호   --sessions (세션 목록)   --no-session
//   --memory (프로젝트 기억을 읽고 쓴다)   --memories (기억 목록)
//   --verify "bun test" (마쳤다고 하면 실행할 검사. 여러 번 쓸 수 있다)   --max-fixes 3   --protect-tests (검사 파일을 원래대로 되돌리고 판정한다)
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
import { ProjectMemory } from "./memory.ts";
import { ProcessTable } from "./process-table.ts";
import { ProjectRules, withFileRules } from "./project-rules.ts";
import { Session, type Turn } from "./session.ts";
import { ToolRuntime, withApproval, type ApprovalMode, type Approve } from "./tool-runtime.ts";
import { EDIT_MODES, toolsFor, type EditMode } from "./tools.ts";
import { Verifier, type Verdict } from "./verifier.ts";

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
    continue: { type: "boolean", default: false },
    resume: { type: "string" },
    sessions: { type: "boolean", default: false },
    "no-session": { type: "boolean", default: false },
    memory: { type: "boolean", default: false },
    memories: { type: "boolean", default: false },
    verify: { type: "string", multiple: true, default: [] },
    "max-fixes": { type: "string", default: "3" },
    "protect-tests": { type: "boolean", default: false },
    "max-steps": { type: "string", default: "40" },
    "max-tokens": { type: "string" },
    "max-cost": { type: "string" },
    timeout: { type: "string", default: "300" },
  },
});
const request = positionals.join(" ");
if (values.sessions) {
  for (const { id, time, title, turns } of Session.list(values.cwd)) console.log(`${id}  ${new Date(time).toLocaleString("ko-KR")}  요청 ${turns}개  ${title.replace(/\s+/g, " ").slice(0, 60)}`);
  process.exit(0);
}
if (values.memories) {
  const memory = new ProjectMemory({ cwd: values.cwd });
  for (const item of await memory.list()) console.log(memory.show(item));
  for (const { id, text, reason } of await memory.list("invalid")) console.log(`- m${id} [무효] ${text} (이유: ${reason})`);
  process.exit(0);
}
const resuming = values.continue || values.resume !== undefined;
if (!request && !values.chat && !values["show-prompt"] && !resuming) {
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

// 한 번 묻고 결과만 받는 --json에서는 이어 가기를 부탁했을 때만 저장한다.
const session = openSession();
process.on("exit", () => session?.close());
function openSession(): Session | undefined {
  if (!resuming) return values["no-session"] || values.json || values["show-prompt"] ? undefined : Session.create(cwd);
  const found = Session.list(cwd).find(({ id }) => values.resume === undefined || id === values.resume);
  if (!found) throw new Error(values.resume ? `이 폴더에 ${values.resume} 세션이 없습니다. --sessions로 확인하세요.` : "이 폴더에서 이어 갈 세션이 없습니다.");
  return Session.open(found.path);
}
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
  onCompact: ({ before, after, messages, state }) => {
    session?.add({ type: "compaction", state });
    if (!values.json) console.log(`압축  메시지 ${messages}개를 요약했습니다. 약 ${before.toLocaleString()} → ${after.toLocaleString()}토큰`);
  },
});
tools.push(context.tool);
const memory = values.memory ? new ProjectMemory({ cwd, session: session?.id }) : undefined;
if (memory) tools.push(...memory.tools);
const instructions = buildInstructions({ tools: tools.map(({ name }) => name), cwd, rules: rules?.always });
if (values["show-prompt"]) {
  console.log(instructions);
  process.exit(0);
}
if (!values.json) for (const { path, text } of rules?.always ?? []) console.log(`지침  ${visible(path)} (${text.length.toLocaleString()}자)`);

// 검사는 사용자가 직접 적은 명령이므로 허락을 묻지 않는다.
const verifier = values.verify.length > 0
  ? new Verifier({ cwd, processes, checks: values.verify.map((command) => ({ name: command, command })), maxFixes: Number(values["max-fixes"]), protect: values["protect-tests"] })
  : undefined;
const agent = new Agent({
  instructions,
  verifier,
  context: compactor ?? context,
  messages: session?.messages,
  tools: new ToolRuntime(tools.map((tool) => withApproval(tool, values.approval as ApprovalMode, approve)), { cwd }),
  callModel: createCallModel(models),
  limits: {
    modelCalls: Number(values["max-steps"]),
    tokens: values["max-tokens"] ? Number(values["max-tokens"]) : undefined,
    costUsd: values["max-cost"] ? Number(values["max-cost"]) : undefined,
  },
  costOf: (id, usage) => costOf(models.find((model) => model.id === id)!, usage) ?? 0,
});
compactor?.restore(session?.compaction);
// 화면에 보이기 전에 저장한다. 도구를 실행하기 전에 요청이 먼저 남아야, 도중에 꺼져도 무엇을 시켰는지 안다.
agent.subscribe((event) => { if (event.type === "message") session?.add({ type: "message", message: event.message }); });
/** 새 요청이면 시작하고, 요청이 없으면 멈춘 곳에서 잇는다. 기억은 세션의 첫 요청에만 붙인다. */
const begin = async (text: string) => (text ? agent.prompt(text, timeout(), agent.messages.length === 0 ? await memory?.brief(text) : undefined) : agent.resume(timeout()));
const timeout = () => AbortSignal.timeout(Number(values.timeout) * 1000);

if (values.json) {
  const result = await begin(request);
  console.log(JSON.stringify({ ...result, context: { spent: context.spent, last: context.last, trims: context.trims, removed: context.removed, compactions: compactor?.history.map(({ state: _, ...rest }) => rest) ?? [] } }));
  process.exit(result.stop === "done" ? 0 : 1);
}

agent.subscribe((event) => {
  if (event.type === "text") process.stdout.write(event.delta);
  if (event.type === "message" && event.message.role === "assistant" && event.message.content.some((part) => part.type === "text")) process.stdout.write("\n");
  if (event.type === "message" && event.message.role === "user") console.log(`${event.message.source === "harness" ? "알림" : "요청"}  ${oneLine(event.message.text, 80)}`);
  if (event.type === "retry") console.log(`\n다시 시도  ${event.model}, ${event.waitMs / 1000}초 뒤 (${oneLine(event.reason, 60)})`);
  if (event.type === "tool")
    console.log(`${event.failed ? "실패" : "도구"}  ${event.name} ${oneLine(event.arguments, 60)}  →  ${oneLine(event.output, 50)}`);
  if (event.type === "state" && event.state === "verifying") console.log("검사  실행 중…");
  if (event.type === "verify") printVerdict(event.verdict);
  if (event.type === "end") printResult(event.result);
});

function printVerdict({ status, results, tampered }: Verdict) {
  if (status === "unchanged") return console.log("검사  바뀐 파일이 없고 시작할 때 통과했으므로 다시 실행하지 않았습니다.");
  for (const { name, passed, failures, reason, seconds } of results) console.log(`검사  ${passed ? "통과" : "실패"}  ${name} (${passed ? "" : `${failures.length > 0 ? `실패 ${failures.length}개` : reason}, `}${seconds.toFixed(1)}초)`);
  if (tampered.length > 0) console.log(`주의  일하는 동안 검사의 기준이 바뀌었습니다${values["protect-tests"] ? ". 원래대로 되돌리고 검사했습니다" : ". 직접 확인하세요"}: ${tampered.join(", ")}`);
}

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
  const result = await begin(request);
  if (result.stop !== "done" && session) console.log(`이어서 하려면 --resume ${session.id}`);
  lines?.close();
  process.exitCode = result.stop === "done" ? 0 : 1;
} else {
  const prompt = () => lines!.prompt();
  console.log("실행 중에 입력하면 지시를 더하고, Ctrl+C를 누르면 멈춥니다. /continue는 이어서 하기, /back은 예전 요청 앞으로 돌아가기, /context는 토큰이 쓰인 곳 보기, /compact는 앞의 대화 요약하기, /exit는 끝내기입니다.");
  const start = async (run: () => Promise<RunResult>) => {
    try { await run(); } catch (error) { console.log(error instanceof Error ? error.message : error); }
    prompt();
  };
  if (resuming) console.log(`세션 ${session!.id}을(를) 잇습니다. 메시지 ${agent.messages.length}개${agent.unfinished ? ". 끝내지 못한 일이 있습니다. /continue로 잇습니다" : ""}`);
  let running = request ? start(() => begin(request)) : Promise.resolve(prompt());
  handleLine = (text) => {
    if (text === "/exit") process.exit(0);
    if (!text) return;
    const back = /^\/back(?: (\d+))?$/.exec(text);
    if (back) {
      const turns = session?.turns ?? [];
      const turn: Turn | undefined = turns[Number(back[1]) - 1];
      if (agent.state !== "idle") return console.log("일하는 중에는 돌아갈 수 없습니다. Ctrl+C로 멈추고 다시 하세요.");
      if (!turn) console.log(turns.length > 0 ? `돌아갈 요청의 번호를 고르세요. 그 요청을 하기 전이 됩니다. 예: /back 2\n${turns.map(({ text }, index) => `${index + 1}. ${oneLine(text, 70)}`).join("\n")}` : "돌아갈 요청이 없습니다.");
      else {
        session!.rewind(turn);
        agent.replace(session!.messages);
        compactor?.restore(session!.compaction);
        console.log(`${back[1]}번 요청을 하기 전으로 돌아왔습니다. 메시지 ${agent.messages.length}개. 그 뒤에 바꾼 파일은 그대로입니다.`);
      }
      return prompt();
    }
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
    } else running = start(() => (text === "/continue" ? agent.resume(timeout()) : begin(text)));
  };
  lines!.on("close", async () => { await running; process.exit(0); });
}
