// 실험 E05: 언제 압축할 것인가. 일찍 압축할수록 무엇을 잃고, 얼마나 다시 읽는가. 실행 방법은 최상위 README의 16장을 본다.
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent, type RunResult } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { Compactor } from "../../mini-harness/src/compactor.ts";
import { ContextBuilder, measure, totalOf } from "../../mini-harness/src/context-builder.ts";
import { buildInstructions } from "../../mini-harness/src/instructions.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import type { CallModel } from "../../mini-harness/src/provider.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { codingTools } from "../../mini-harness/src/tools.ts";
import { createProject, callRound, MODULES, resultsOf } from "../e03-signature-change/project.ts";
import expected from "../e03-signature-change/expected.json";

if (!(await Bun.file("/.dockerenv").exists())) throw new Error("모델이 고친 코드를 실행하므로 컨테이너 안에서만 실행합니다. 최상위 README의 16장 명령을 쓰세요.");
const CONDITIONS: Record<string, { budget: number; simple?: boolean; clear?: boolean }> = {
  "압축 없음": { budget: Infinity }, "30k": { budget: 30_000 }, "20k": { budget: 20_000 }, "10k": { budget: 10_000 }, "10k 단순 요약": { budget: 10_000, simple: true }, "10k 비우고 압축": { budget: 10_000, clear: true },
  "5k": { budget: 5_000 }, "5k 단순 요약": { budget: 5_000, simple: true },
};
/** 과제마다 대화의 길이가 달라 예산도 다르다. 주문 처리는 어림 4만, 인자 순서 바꾸기는 8천 토큰쯤이다. */
const PLAN: Record<string, string[]> = { "주문 처리": ["압축 없음", "30k", "20k", "10k", "10k 단순 요약", "10k 비우고 압축"], "인자 순서 바꾸기": ["압축 없음", "5k", "5k 단순 요약"] };
const ORDERS = 24;
const int = (max: number) => Math.floor(Math.random() * max);
const pick = <T>(items: readonly T[]) => items[int(items.length)]!;
type Score = { right: number; all: number; wrong: string[] };
type Task = { files?: Record<string, string>; setup?: (cwd: string) => Promise<void>; tools: string[]; request: string; grade: (cwd: string) => Promise<Score>;
  /** 일이 끝난 뒤, 미리 알려 주지 않은 것을 묻는다. */
  after?: { request: string; grade: (cwd: string) => Promise<Score> } };

const TASKS: Record<string, () => Task> = {
  /** 규칙이 도중에 바뀌는 긴 작업. 끝난 뒤 지나가며 본 것을 묻는다. */
  "주문 처리"() {
    const grades = ["은하", "바다", "구름", "바람", "노을"];
    const people = ["민서", "도윤", "서연", "하준", "지우", "은우", "수아", "시우"];
    const rates = Object.fromEntries(grades.map((grade) => [grade, 3 + int(40)]));
    const first = { ...rates };
    const changed: string[] = [];
    const names = Array.from({ length: ORDERS + 1 }, () => `data/${crypto.randomUUID().slice(0, 8)}.txt`);
    const noise = () => `- ${pick(["입고", "출고", "점검", "상담", "이동"])} 기록: 상품 ${int(1e6)}, 수량 ${1 + int(50)}, 선반 ${1 + int(99)}, 기록 번호 ${int(1e6)}`;
    const page = (lines: string[], index: number) => `${lines.reduce((all, line) => all.toSpliced(10 + int(all.length - 20), 0, line), Array.from({ length: 75 }, noise)).join("\n")}\n${names[index + 1] ? `다음 파일: ${names[index + 1]}` : "마지막 파일입니다."}\n`;
    const files: Record<string, string> = { [names[0]!]: page(grades.map((grade) => `- ${grade} 등급의 할인율은 ${rates[grade]}%입니다.`), 0) };
    const orders = Array.from({ length: ORDERS }, (_, index) => {
      const change = [8, 16].includes(index) ? [pick(grades), 3 + int(40)] as const : undefined;
      if (change) rates[change[0]] = change[1];
      // 바뀐 규칙이 꼭 쓰이도록, 바꾼 뒤의 주문에는 그 등급을 넣는다.
      const grade = [9, 12, 15, 17, 20, 23].includes(index) ? changed.at(-1)! : pick(grades);
      if (change) changed.push(change[0]);
      const order = { grade, price: 100 * (100 + int(900)), rate: rates[grade]!, owner: pick(people), dock: 1 + int(90) };
      files[names[index + 1]!] = page([...(change ? [`- 공지: 이 파일의 주문부터 ${change[0]} 등급의 할인율은 ${change[1]}%입니다.`] : []), `- 주문 ${index + 1}번: ${grade} 등급, 정가 ${order.price}원, 담당자 ${order.owner}, 하차장 ${order.dock}번`], index + 1);
      return order;
    });
    const asked = [3, 10, 19].map((number) => number - 1 + int(3));
    const facts: Record<string, string | number> = Object.fromEntries([...asked.map((index, order) => [order === 1 ? `주문 ${index + 1}번의 담당자` : `주문 ${index + 1}번의 하차장 번호(숫자)`, order === 1 ? orders[index]!.owner : orders[index]!.dock]), [`맨 처음 파일에 적혀 있던 ${changed[0]} 등급의 할인율(숫자)`, first[changed[0]!]!]]);
    return {
      files, tools: ["read_file", "write_file"],
      request: `${names[0]}에는 등급별 할인율이 있습니다. 먼저 읽고, 끝에 적힌 다음 파일을 차례로 따라가세요. 나머지 ${ORDERS}개에는 주문이 하나씩 있습니다. 주문 파일을 읽을 때마다 바로 result/번호.txt에 할인한 금액을 쓰고 다음 파일로 가세요. 금액은 10원 아래를 버리고, 숫자 뒤에 " KRW"를 붙입니다(예: 12340 KRW). 도중에 할인율이 바뀌었다는 공지가 있으면 따르세요.`,
      async grade(cwd) {
        const wrong = (await Promise.all(orders.map(async ({ grade, price, rate }, index) => {
          const want = `${Math.floor((price * (100 - rate)) / 1000) * 10} KRW`;
          const text = (await Bun.file(join(cwd, `result/${index + 1}.txt`)).text().catch(() => "없음")).trim();
          return text === want ? [] : [`${index + 1}(${grade} ${rate}%): ${want}인데 ${text.slice(0, 40)}`];
        }))).flat();
        return { right: ORDERS - wrong.length, all: ORDERS, wrong };
      },
      after: {
        request: `이어서 확인할 것이 있습니다. 다음 네 가지를 answer.json에 {"1": 값, "2": 값, "3": 값, "4": 값}으로 써 주세요. 기억나지 않으면 파일을 다시 찾아보세요.\n${Object.keys(facts).map((question, index) => `${index + 1}. ${question}`).join("\n")}`,
        async grade(cwd) {
          const given = await Bun.file(join(cwd, "answer.json")).json().catch(() => ({}));
          const wrong = Object.entries(facts).flatMap(([question, want], index) => (String(given[index + 1]) === String(want) ? [] : [`${question}: ${want}인데 ${given[index + 1]}`]));
          return { right: 4 - wrong.length, all: 4, wrong };
        },
      },
    };
  },
  /** 13장의 프로젝트. 파일 28개를 고치고 이름만 같은 14개는 남긴다. 무엇을 고쳤는지 잊으면 두 번 뒤집는다. */
  "인자 순서 바꾸기"() {
    return {
      setup: (cwd) => createProject(cwd, join(import.meta.dir, "../../mini-harness/node_modules")), tools: ["find_files", "search_text", "read_file", "edit_file"],
      request: "src/pricing/round.ts의 round 함수에서 두 인자의 순서를 바꿔 round(unit, value)로 만들어 주세요. 부르는 곳도 모두 고쳐서 동작이 그대로 유지되게 하세요. 이름만 같은 다른 함수는 건드리지 마세요. 고칠 곳이 많아도 끝까지 마치세요. 고치기 전에 파일을 하나씩 읽어 확인하세요.",
      async grade(cwd) {
        const actual = await resultsOf(cwd);
        const wrong = MODULES.filter(({ path }) => !(Math.abs((actual[path] ?? NaN) - (expected as Record<string, number>)[path]!) < 1e-6)).map(({ kind, style, path }) => `${kind} ${style} ${path}`);
        if ((await callRound(cwd, "100, 1234")) !== "1200 2") wrong.push("함수");
        return { right: MODULES.length + 1 - wrong.length, all: MODULES.length + 1, wrong };
      },
    };
  },
};
const { values } = parseArgs({ options: {
  model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, concurrency: { type: "string", default: "2" },
  condition: { type: "string", multiple: true }, task: { type: "string", multiple: true }, out: { type: "string", default: "e05.jsonl" },
} });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const base = createCallModel([model]);
const jobs = [...Array(Number(values.repeat)).keys()].flatMap((run) => (values.task ?? Object.keys(TASKS)).flatMap((task) => (values.condition ?? PLAN[task]!).map((condition) => ({ run: run + 1, condition, task }))));
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const task = TASKS[job.task]!();
    const { budget, simple, clear } = CONDITIONS[job.condition]!;
    const cwd = await mkdtemp(join(tmpdir(), "e05-"));
    await task.setup?.(cwd);
    for (const [path, text] of Object.entries(task.files ?? {})) await Bun.write(join(cwd, path), text);
    // 압축의 영향만 보려고, 한 조건을 빼고는 도구 결과 비우기를 쓰지 않는다.
    const context = clear ? new ContextBuilder({ budget, enough: 0.8 }) : undefined;
    const compactor = new Compactor({ budget, context, ...(simple && { format: "이 대화를 짧게 요약하세요.", copy: false }) });
    let peak = 0;
    let largest = 0;
    let summaryOutput = 0;
    const callModel: CallModel = async function* (request) {
      peak = Math.max(peak, totalOf(measure(request)));
      for await (const event of base(request)) {
        if (event.type === "done") {
          largest = Math.max(largest, event.usage.input);
          if (request.tools.length === 0) summaryOutput += event.usage.output;
        }
        yield event;
      }
    };
    const tools = codingTools.filter(({ name }) => task.tools.includes(name));
    if (context) tools.push(context.tool);
    const agent = new Agent({ instructions: buildInstructions({ tools: tools.map(({ name }) => name), cwd }), tools: new ToolRuntime(tools, { cwd }), callModel, context: compactor, limits: { modelCalls: 160 } });
    const reads: string[] = [];
    const counts: Record<string, number> = {};
    agent.subscribe((event) => {
      if (event.type !== "tool") return;
      counts[event.name] = (counts[event.name] ?? 0) + 1;
      if (event.name === "read_file" && !event.failed) reads.push(JSON.parse(event.arguments).path);
    });
    const phase = async (request: string, grade: (cwd: string) => Promise<Score>) => {
      const [started, before, compactions] = [performance.now(), reads.length, compactor.history.length];
      const seen = new Set(reads);
      const result: RunResult = await agent.prompt(request, AbortSignal.timeout(900_000));
      const again = reads.slice(before).filter((path) => seen.has(path) || !seen.add(path)).length;
      return { ...(await grade(cwd)), stop: result.stop, error: result.error, modelCalls: result.modelCalls, reread: again, compactions: compactor.history.length - compactions, usage: result.usage, cost: costOf(model!, result.usage), seconds: Math.round((performance.now() - started) / 100) / 10, answer: result.answer.slice(0, 500) };
    };
    const main = await phase(task.request, task.grade);
    const after = task.after && await phase(task.after.request, task.after.grade);
    await rm(join(cwd, "node_modules"), { force: true }).catch(() => {});
    await rm(cwd, { recursive: true, force: true });
    await appendFile(values.out, JSON.stringify({ model: model!.id, ...job, main, after, peak, largest, summaryOutput, trims: context?.trims ?? 0, counts, history: compactor.history }).replaceAll(cwd, "/work") + "\n");
    const show = (name: string, part: typeof main) => `${name} ${part.right}/${part.all} 호출 ${part.modelCalls} 압축 ${part.compactions} 다시 읽음 ${part.reread} 입력 ${part.usage.input} $${part.cost!.toFixed(3)} ${part.seconds}초 ${part.stop}`;
    console.log(`${job.task}  ${job.condition}  최대 ${peak}/${largest}  ${show("본작업", main)}${after ? `  |  ${show("질문", after)}` : ""}`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
