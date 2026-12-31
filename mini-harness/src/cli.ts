// 사용법: bun src/cli.ts [선택 사항] "요청"
//   --cwd 작업폴더   --models models.json   --model 이름,대체모델   --chat   --json
//   --approval read|write|all (묻지 않고 실행할 범위. 기본값 write)
//   --edit replace|hashline|patch|write|line-hash|line-number (파일을 고치는 방법. 기본값 replace)
//   --max-steps 40   --max-tokens 200000   --max-cost 0.5   --timeout 300
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { Agent, type RunResult } from "./agent.ts";
import { createCallModel } from "./call-model.ts";
import { costOf, loadModels } from "./models.ts";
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
    "max-steps": { type: "string", default: "40" },
    "max-tokens": { type: "string" },
    "max-cost": { type: "string" },
    timeout: { type: "string", default: "300" },
  },
});
const request = positionals.join(" ");
if (!request && !values.chat) {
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

const INSTRUCTIONS = `당신은 코딩 에이전트입니다. 도구로 작업 폴더의 파일을 확인하고 고쳐 사용자의 요청을 해결하세요.
추측하지 말고 필요한 파일을 읽은 뒤 고치세요. 고친 뒤에는 테스트를 실행해 확인하세요.
일이 끝나면 도구를 부르지 말고 무엇을 했는지 짧게 답하세요.`;

const oneLine = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

if (!["read", "write", "all"].includes(values.approval)) throw new Error("--approval은 read, write, all 가운데 하나입니다.");
if (!Object.hasOwn(EDIT_MODES, values.edit)) throw new Error(`--edit은 ${Object.keys(EDIT_MODES).join(", ")} 가운데 하나입니다.`);

// 터미널에서 한 줄을 기다리는 곳은 한 군데다. 승인을 묻는 동안에는 그 줄이 대답이 된다.
const interactive = values.chat || (process.stdin.isTTY && !values.json);
const lines = interactive ? createInterface({ input: process.stdin, output: process.stdout, prompt: "> " }) : undefined;
let answer: ((approved: boolean) => void) | undefined;
const approve: Approve = ({ tool, args }, signal) => {
  if (!lines) return Promise.reject(new Error("허락을 물어볼 화면이 없어 실행하지 않았습니다. 이 도구 없이 할 수 있는 데까지만 하고, 확인하지 못한 것을 알려 주세요."));
  process.stdout.write(`허락  ${tool.name} ${oneLine(JSON.stringify(args), 100)} 실행할까요? (y/n) `);
  return new Promise((resolve, reject) => {
    answer = resolve;
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }).finally(() => { answer = undefined; }) as Promise<boolean>;
};

const agent = new Agent({
  instructions: INSTRUCTIONS,
  tools: new ToolRuntime(toolsFor(values.edit as EditMode).map((tool) => withApproval(tool, values.approval as ApprovalMode, approve)), { cwd: resolve(values.cwd) }),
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
  console.log(JSON.stringify(result));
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
  if (answer) answer(line.trim().toLowerCase() === "y");
  else if (values.chat) handleLine(line.trim());
});
let handleLine = (_text: string) => {};

if (!values.chat) {
  const result = await agent.prompt(request, timeout());
  lines?.close();
  process.exitCode = result.stop === "done" ? 0 : 1;
} else {
  const prompt = () => lines!.prompt();
  console.log("실행 중에 입력하면 지시를 더하고, Ctrl+C를 누르면 멈춥니다. /continue는 이어서 하기, /exit는 끝내기입니다.");
  const start = async (run: () => Promise<RunResult>) => {
    try { await run(); } catch (error) { console.log(error instanceof Error ? error.message : error); }
    prompt();
  };
  let running = request ? start(() => agent.prompt(request, timeout())) : Promise.resolve(prompt());
  handleLine = (text) => {
    if (text === "/exit") process.exit(0);
    if (!text) return;
    if (agent.state !== "idle") {
      agent.steer(text);
      console.log("대기  다음 판단 전에 전달합니다.");
    } else running = start(() => (text === "/continue" ? agent.resume(timeout()) : agent.prompt(text, timeout())));
  };
  lines!.on("close", async () => { await running; process.exit(0); });
}
