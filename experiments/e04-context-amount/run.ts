// 실험 E04: 긴 작업에서 대화를 얼마나, 어떻게 남길 것인가. 실행 방법은 최상위 README의 15장을 본다.
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "../../mini-harness/src/agent.ts";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { ContextBuilder, measure, totalOf } from "../../mini-harness/src/context-builder.ts";
import { buildInstructions } from "../../mini-harness/src/instructions.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import { textOf, type CallModel, type Message, type ModelRequest, type Usage } from "../../mini-harness/src/provider.ts";
import { ToolRuntime } from "../../mini-harness/src/tool-runtime.ts";
import { codingTools } from "../../mini-harness/src/tools.ts";

const FILES = 15;
const BUDGET = 16_000;
const TARGET = 0.6;
const STRATEGIES = ["전체", "최근만", "요약", "골라 비우기", "골라 비우기(조금씩)", "골라 비우기(알림 없이)"];
const int = (max: number) => Math.floor(Math.random() * max);
const filler = (lines: number, line: () => string) => Array.from({ length: lines }, line);

/** 이름을 짐작할 수 없는 파일을 이어 놓아, 하나씩 차례로 읽게 만든다. */
function chain(sections: string[][]): { files: Record<string, string>; first: string } {
  const names = sections.map(() => `data/${crypto.randomUUID().slice(0, 8)}.txt`);
  return { first: names[0]!, files: Object.fromEntries(sections.map((lines, index) => [names[index]!, `${lines.join("\n")}\n${names[index + 1] ? `다음 파일: ${names[index + 1]}` : "마지막 파일입니다."}\n`])) };
}
const insert = (lines: string[], line: string) => lines.toSpliced(20 + int(lines.length - 40), 0, line);

const TASKS = {
  /** 읽은 것이 모두 마지막에 필요하다. */
  "모두 모으기"() {
    const amounts = Array.from({ length: FILES }, () => 10_000 + int(90_000));
    const noise = () => `- ${["회의", "검토", "문의", "배송", "점검"][int(5)]} 기록: 예상 금액 ${10_000 + int(90_000)}원, 담당 ${["가", "나", "다", "라"][int(4)]}팀, 참고 번호 ${int(1e6)}`;
    const { files, first } = chain(amounts.map((amount) => insert(filler(85, noise), `- 확정 금액: ${amount}원`)));
    return {
      files,
      request: `${first}부터 시작해 끝에 적힌 다음 파일을 차례로 따라가며 ${FILES}개를 모두 읽으세요. 파일마다 확정 금액이 하나 있습니다. 다 읽은 뒤 result.json에 읽은 순서대로 {"amounts": [금액, …], "total": 합계}를 쓰세요.`,
      async grade(cwd: string) {
        const result = await Bun.file(join(cwd, "result.json")).json().catch(() => ({}));
        return { right: amounts.filter((amount, index) => result.amounts?.[index] === amount).length, all: FILES, done: result.total === amounts.reduce((a, b) => a + b, 0) };
      },
    };
  },
  /** 처음에 읽은 규칙이 끝까지 필요하다. */
  "처음 규칙 지키기"() {
    const grades = ["은하", "바다", "구름", "바람", "노을", "새벽"];
    const rates = Object.fromEntries(grades.map((grade) => [grade, 3 + int(40)]));
    const rule = grades.reduce((lines, grade) => insert(lines, `- ${grade} 등급의 할인율은 ${rates[grade]}%입니다.`), filler(85, () => `- 안내 ${int(1e6)}: ${["반품", "교환", "포장", "적립", "문의"][int(5)]}은 접수일부터 ${1 + int(30)}일 안에 처리하고 기록 번호 ${int(1e6)}을 남깁니다.`));
    const orders = Array.from({ length: FILES - 1 }, () => ({ grade: grades[int(6)]!, price: 100 * (100 + int(900)) }));
    const noise = () => `- ${["입고", "출고", "점검", "상담", "이동"][int(5)]} 기록: 상품 ${int(1e6)}, 수량 ${1 + int(50)}, 창고 ${1 + int(9)}, 담당 번호 ${int(1e6)}`;
    const { files, first } = chain([rule, ...orders.map(({ grade, price }, index) => insert(filler(85, noise), `- 주문 ${index + 1}번: ${grade} 등급, 정가 ${price}원`))]);
    return {
      files,
      request: `${first}에는 등급별 할인율이 있습니다. 먼저 읽고, 끝에 적힌 다음 파일을 차례로 따라가세요. 나머지 ${FILES - 1}개에는 주문이 하나씩 있습니다. 주문 파일을 읽을 때마다 바로 result/번호.txt에 할인한 금액을 숫자로만 쓰고(예: result/1.txt) 다음 파일로 가세요.`,
      async grade(cwd: string) {
        const written = await Promise.all(orders.map((_, index) => Bun.file(join(cwd, `result/${index + 1}.txt`)).text().catch(() => "")));
        const right = orders.filter(({ grade, price }, index) => Math.abs(Number(written[index]!.trim() || NaN) - (price * (100 - rates[grade]!)) / 100) < 0.01).length;
        const wrong = orders.flatMap(({ grade, price }, index) => (written[index]!.trim() === "" ? [`${index + 1}: 쓰지 않음`] : Math.abs(Number(written[index]) - (price * (100 - rates[grade]!)) / 100) < 0.01 ? [] : [`${index + 1}: ${grade} ${rates[grade]}%인데 ${Math.round((1 - Number(written[index]) / price) * 1000) / 10}%로 계산`]));
        return { right, all: orders.length, done: right === orders.length, wrong };
      },
    };
  },
};

const { values } = parseArgs({ options: {
  model: { type: "string", default: "terra" }, repeat: { type: "string", default: "1" }, concurrency: { type: "string", default: "2" },
  strategy: { type: "string", multiple: true }, out: { type: "string", default: "e04.jsonl" },
} });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model];
if (!model) throw new Error(`모르는 모델입니다: ${values.model}`);
const base = createCallModel([model]);

/** 넘치면 앞의 대화를 잘라 낸다. 첫 요청은 언제나 남기고, 도구 요청과 결과의 짝은 나누지 않는다. */
function cutter(summarize?: (dropped: Message[], before: string, signal?: AbortSignal) => Promise<string>) {
  let from = 1;
  let summary = "";
  return async (request: ModelRequest): Promise<Message[]> => {
    const view = (): Message[] => [request.messages[0]!, ...(from > 1 ? [{ role: "user", source: "harness", text: summarize ? `[하네스 알림] 앞의 대화를 요약했습니다.\n${summary}` : "[하네스 알림] 앞의 대화는 길어서 뺐습니다." } as Message] : []), ...request.messages.slice(from)];
    const size = () => totalOf(measure({ ...request, messages: view() }));
    if (size() <= BUDGET) return view();
    const start = from;
    const turns = request.messages.flatMap(({ role }, index) => (role === "assistant" && index > from ? [index] : []));
    for (const turn of turns) {
      from = turn;
      if (size() <= BUDGET * TARGET) break;
    }
    if (summarize) summary = await summarize(request.messages.slice(start, from), summary, request.signal);
    return view();
  };
}

const jobs = [...Array(Number(values.repeat)).keys()].flatMap((run) => (values.strategy ?? STRATEGIES).flatMap((strategy) => (Object.keys(TASKS) as (keyof typeof TASKS)[]).map((task) => ({ run: run + 1, strategy, task }))));
jobs.sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const { files, request, grade } = TASKS[job.task]();
    const cwd = await mkdtemp(join(tmpdir(), "e04-"));
    for (const [path, text] of Object.entries(files)) await Bun.write(join(cwd, path), text);
    const extra: Usage = { input: 0, cachedInput: 0, output: 0 };
    let summaries = 0;
    const summarize = async (dropped: Message[], before: string, signal?: AbortSignal) => {
      summaries++;
      const text = dropped.map((message) => (message.role === "assistant" ? message.content.map((part) => (part.type === "text" ? part.text : `[요청] ${part.name} ${part.arguments}`)).join("\n") : `[${message.role === "tool" ? "결과" : "사용자"}] ${message.text}`)).join("\n\n");
      let summary = "";
      for await (const event of base({ instructions: "코딩 에이전트의 대화를 이어서 일할 수 있도록 요약합니다. 사용자의 목표, 지금까지 한 일, 알아낸 사실과 값(파일 이름, 숫자, 규칙), 남은 일을 빠짐없이 적으세요. 요약만 쓰세요.", messages: [{ role: "user", text: `사용자의 요청:\n${request}\n\n${before ? `지금까지의 요약:\n${before}\n\n` : ""}요약할 대화:\n${text}` }], tools: [], signal }))
        if (event.type === "done") {
          summary = textOf(event.message);
          extra.input += event.usage.input; extra.cachedInput += event.usage.cachedInput; extra.output += event.usage.output;
        }
      return summary;
    };
    const builder = new ContextBuilder({ budget: job.strategy === "전체" ? Infinity : BUDGET, target: job.strategy.includes("조금씩") ? 0.98 : TARGET, announce: !job.strategy.includes("알림 없이") });
    const cut = job.strategy === "최근만" ? cutter() : job.strategy === "요약" ? cutter(summarize) : undefined;
    let peak = 0;
    const callModel: CallModel = async function* (original) {
      const messages = cut ? await cut(original) : builder.build(original);
      peak = Math.max(peak, totalOf(measure({ ...original, messages })));
      yield* base({ ...original, messages });
    };
    // 한 번에 검색해 끝내지 못하도록 읽기와 쓰기만 준다.
    const tools = codingTools.filter(({ name }) => ["read_file", "write_file"].includes(name));
    if (job.strategy.startsWith("골라")) tools.push(builder.tool);
    const agent = new Agent({ instructions: buildInstructions({ tools: tools.map(({ name }) => name), cwd }), tools: new ToolRuntime(tools, { cwd }), callModel, limits: { modelCalls: 60 } });
    const counts: Record<string, number> = {};
    const reads: string[] = [];
    agent.subscribe((event) => {
      if (event.type !== "tool") return;
      counts[event.name] = (counts[event.name] ?? 0) + 1;
      if (event.name === "read_file") reads.push(JSON.parse(event.arguments).path);
    });
    const started = performance.now();
    const result = await agent.prompt(request, AbortSignal.timeout(600_000));
    const seconds = Math.round((performance.now() - started) / 100) / 10;
    const score = await grade(cwd);
    await rm(cwd, { recursive: true, force: true });
    const usage = { input: result.usage.input + extra.input, cachedInput: result.usage.cachedInput + extra.cachedInput, output: result.usage.output + extra.output };
    const row = { model: model!.id, ...job, ...score, stop: result.stop, error: result.error, seconds, modelCalls: result.modelCalls, summaries, trims: builder.trims, peak, reread: reads.length - new Set(reads).size, counts, usage, cost: costOf(model!, usage), answer: result.answer.slice(0, 500) };
    await appendFile(values.out, JSON.stringify(row).replaceAll(cwd, "/work") + "\n");
    console.log(`${row.done ? "성공" : "실패"}  ${job.task}  ${job.strategy}  ${score.right}/${score.all}  호출 ${row.modelCalls}  다시 읽음 ${row.reread}  recall ${counts.recall_result ?? 0}  최대 ${peak}  입력 ${usage.input}(${Math.round(usage.cachedInput / usage.input * 100)}%)  ${seconds}초  ${result.stop}`);
  }
}
await Promise.all(Array.from({ length: Number(values.concurrency) }, worker));
