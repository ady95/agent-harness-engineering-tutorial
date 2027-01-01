// 실험 E04의 둘째: 필요 없는 글을 더 넣으면 답이 나빠지는가. 도구 없이 한 번만 묻는다.
// 사용법: bun experiments/e04-context-amount/noise.ts --model terra --questions 10 --out noise.jsonl
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createCallModel } from "../../mini-harness/src/call-model.ts";
import { costOf, loadModels } from "../../mini-harness/src/models.ts";
import { textOf } from "../../mini-harness/src/provider.ts";

const { values } = parseArgs({ options: { model: { type: "string", default: "terra" }, questions: { type: "string", default: "10" }, out: { type: "string", default: "noise.jsonl" } } });
const model = (await loadModels(join(import.meta.dir, "../../mini-harness/models.json")))[values.model]!;
const callModel = createCallModel([model]);
const SIZES = [3, 15, 75];
const int = (max: number) => Math.floor(Math.random() * max);
const KEYS = ["timeout_ms", "max_retry", "pool_size", "queue_limit", "batch_size", "cache_ttl", "rate_limit", "worker_count"];
const ENVS = ["dev", "stage", "prod"];
type Service = { name: string; parent?: string; values: Record<string, number> };

/** 서비스마다 환경별 설정이 있고, 적지 않은 값은 부모 서비스의 것을 물려받는다. */
function makeServices(count: number): Service[] {
  const names = [...new Set(Array.from({ length: count * 3 }, () => `${["order", "pay", "user", "stock", "ship", "mail", "search", "point"][int(8)]}-${["api", "worker", "sync", "gate", "batch", "admin"][int(6)]}-${10 + int(90)}`))].slice(0, count);
  return names.map((name, index) => ({
    name, parent: index === 0 ? undefined : names[int(index)],
    values: Object.fromEntries(ENVS.flatMap((env) => KEYS.filter(() => index === 0 || Math.random() < 0.6).map((key) => [`${env}.${key}`, 100 + int(9900)]))),
  }));
}
const render = ({ name, parent, values }: Service) => `## services/${name}.conf\n${parent ? `inherit = ${parent}\n` : ""}${Array.from({ length: 12 }, () => `# ${name} 변경 기록 ${int(1e6)}: ${ENVS[int(3)]}.${KEYS[int(8)]} 값을 ${100 + int(9900)}에서 바꿈`).join("\n")}\n${Object.entries(values).map(([key, value]) => `${key} = ${value}`).join("\n")}\n`;

const jobs = Array.from({ length: Number(values.questions) }, (_, question) => {
  // 질문에 필요한 서비스는 세 개. 물려받기를 두 번 따라가야 답이 나온다.
  const services = makeServices(SIZES.at(-1)!);
  const [root, middle, leaf] = services as [Service, Service, Service];
  middle.parent = root.name;
  leaf.parent = middle.name;
  const key = `prod.${KEYS[int(8)]}`;
  delete leaf.values[key];
  delete middle.values[key];
  return SIZES.map((size) => ({ question, size, services: [root, middle, leaf, ...services.slice(3, size)].sort(() => Math.random() - 0.5), leaf: leaf.name, key, answer: root.values[key]! }));
}).flat().sort(() => Math.random() - 0.5);

async function worker() {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const text = `${job.services.map(render).join("\n")}\n\n설정에 없는 값은 inherit에 적힌 서비스의 값을 물려받습니다. #으로 시작하는 줄은 기록일 뿐 설정이 아닙니다. ${job.leaf} 서비스의 ${job.key}는 얼마인가요? 숫자만 답하세요.`;
    const started = performance.now();
    for await (const event of callModel({ instructions: "질문에 정확히 답합니다.", messages: [{ role: "user", text }], tools: [] })) {
      if (event.type !== "done") continue;
      const given = textOf(event.message).trim();
      const row = { model: model.id, question: job.question, size: job.size, correct: given.replace(/\D/g, "") === String(job.answer), given: given.slice(0, 200), answer: job.answer, seconds: Math.round((performance.now() - started) / 100) / 10, usage: event.usage, cost: costOf(model, event.usage) };
      await appendFile(values.out, JSON.stringify(row) + "\n");
      console.log(`${row.correct ? "맞음" : "틀림"}  파일 ${job.size}개  입력 ${event.usage.input}  출력 ${event.usage.output}  ${row.seconds}초`);
    }
  }
}
await Promise.all([worker(), worker()]);
